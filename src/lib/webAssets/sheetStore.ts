// Which sprite sheets are being fetched, decoded in memory, and on the GPU.
//
// A sheet is wanted for one of two things. As a *texture* it is uploaded once
// and its decoded copy is closed. As an *image* (outfits are recoloured and
// icons are drawn on the CPU) it stays decoded for a while. Nothing here ever
// waits: callers say what they want and hear about it later.

import { spanBegin, spanEnd } from '../frameSpans';

/** Lower loads first. */
export const SheetPriority = {
  /** On screen, on the player's floor. */
  Visible: 0,
  /** On screen, on another floor. */
  OtherFloor: 1,
  /** Just outside the view where the player is heading, and icons in open windows. */
  Ahead: 2,
  /** Outside the view elsewhere, and things likely to appear soon. */
  Likely: 3,
} as const;
export type SheetPriority = (typeof SheetPriority)[keyof typeof SheetPriority];

const UNWANTED = 9;

export interface SheetLimits {
  /** Sheets kept on the GPU, 1 MB each. More only while more are on screen. */
  textures: number;
  /**
   * Decoded sheets kept in memory, 1 MB each. While this many wait for their
   * upload, no more are fetched as textures.
   */
  images: number;
  /** Bytes of coloured creature pictures kept on the GPU. */
  poseBytes: number;
}

/** A webOS browser tab gets a few hundred MB for everything. */
export const TV_SHEET_LIMITS: SheetLimits = { textures: 96, images: 32, poseBytes: 16 << 20 };
export const DESKTOP_SHEET_LIMITS: SheetLimits = { textures: 384, images: 96, poseBytes: 64 << 20 };

export type SheetImage = ImageBitmap | HTMLImageElement;
export interface LoadedSheet { image: SheetImage; bytes: number }

export interface SheetStoreDeps {
  count: number;
  limits: SheetLimits;
  /** Fetch and decode one sheet, off the main thread where the browser can. */
  load: (sheet: number) => Promise<LoadedSheet>;
  /** Put a decoded sheet on the GPU. Its image may be closed afterwards. */
  upload: (sheet: number, image: SheetImage) => void;
  /** Free the GPU copy. Never called for a sheet `inUse` reports. */
  release: (sheet: number) => void;
  /** Sheets whose textures something on screen refers to right now. */
  inUse: () => ReadonlySet<number>;
  /** After a frame that uploaded something. */
  onTextures?: (sheets: readonly number[]) => void;
  /** True until the first picture is complete: frames may then do more. */
  starting?: () => boolean;
  /** After a frame that ran jobs. */
  onJobs?: () => void;
  /** A sheet keeps failing. Called once per sheet; it is still retried. */
  onStuck?: (sheet: number, error: unknown) => void;
  now?: () => number;
  /** Runs its callback once before the next paint. */
  nextFrame?: (callback: () => void) => void;
}

/** One connection stays free of a browser's six per host over HTTP/1.1. */
const MAX_PARALLEL = 5;
/** Work nobody is looking at leaves connections free for what comes into view. */
const MAX_PARALLEL_BACKGROUND = 2;
const RETRY_FIRST_MS = 1000;
const RETRY_MAX_MS = 30_000;
const STUCK_AFTER_ATTEMPTS = 3;
const MAX_UPLOADS_PER_FRAME = 2;
/** No further upload or creature picture starts in a frame after this long. */
const FRAME_BUDGET_MS = 3;
/** While the first picture is incomplete there is no motion to disturb. */
const STARTING_UPLOADS_PER_FRAME = 8;
const STARTING_BUDGET_MS = 12;

interface Sheet {
  readonly index: number;
  image: SheetImage | null;
  onGpu: boolean;
  loading: boolean;
  attempts: number;
  retryAt: number;
  texturePriority: number;
  imagePriority: number;
  /** Order in which it was first wanted. */
  wantedAt: number;
  textureUsed: number;
  imageUsed: number;
  /** Callbacks that still need the image. */
  holds: number;
}

interface ImageWaiter { sheets: readonly Sheet[]; run: () => void }
interface FrameJob { priority: number; run: () => void }

export class SheetStore {
  readonly stats = { loaded: 0, bytes: 0, failures: 0, evictions: 0, textures: 0, peakTextures: 0, images: 0 };
  private readonly sheets = new Map<number, Sheet>();
  private readonly deps: SheetStoreDeps;
  private readonly now: () => number;
  private readonly nextFrame: (callback: () => void) => void;
  private readonly queued = new Set<Sheet>();
  private readonly toUpload = new Set<Sheet>();
  private readonly waiters = new Map<object, ImageWaiter>();
  private jobs: FrameJob[] = [];
  private loading = 0;
  private clock = 0;
  private uploadsAllowed = false;
  private pumpQueued = false;
  private frameQueued = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(deps: SheetStoreDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
    this.nextFrame = deps.nextFrame ?? ((callback) => { requestAnimationFrame(callback); });
  }

  /** Until the renderer exists, sheets are fetched and decoded but not uploaded. */
  allowUploads(): void {
    this.uploadsAllowed = true;
    this.requestFrame();
  }

  wantTexture(index: number, priority: number): void {
    const sheet = this.sheet(index);
    if (!sheet) return;
    sheet.textureUsed = ++this.clock;
    if (sheet.onGpu || priority >= sheet.texturePriority) return;
    sheet.texturePriority = priority;
    if (sheet.image) this.queueUpload(sheet);
    else this.enqueue(sheet);
  }

  cancelImages(destination: object): void {
    const previous = this.waiters.get(destination);
    if (!previous) return;
    this.waiters.delete(destination);
    for (const sheet of previous.sheets) {
      if (--sheet.holds || sheet.image) continue;
      sheet.imagePriority = UNWANTED;
      if (sheet.texturePriority === UNWANTED) this.queued.delete(sheet);
    }
  }

  /**
   * Call `run` once every sheet in `indexes` is decoded: now if they all are,
   * else later. `image()` serves all of them while it runs.
   */
  withImages(indexes: Iterable<number>, priority: number, run: () => void, destination?: object): void {
    if (destination) this.cancelImages(destination);
    const sheets: Sheet[] = [];
    let ready = true;
    for (const index of indexes) {
      const sheet = this.sheet(index);
      if (!sheet) continue;
      sheets.push(sheet);
      sheet.imageUsed = ++this.clock;
      if (sheet.image) continue;
      ready = false;
      if (priority < sheet.imagePriority) {
        sheet.imagePriority = priority;
        this.enqueue(sheet);
      }
    }
    if (ready) return run();
    for (const sheet of sheets) sheet.holds++;
    this.waiters.set(destination ?? {}, { sheets, run });
  }

  image(index: number): SheetImage | null {
    return this.sheets.get(index)?.image ?? null;
  }

  isOnGpu(index: number): boolean {
    return this.sheets.get(index)?.onGpu ?? false;
  }

  /** Run `run` before a coming paint, sharing the frame's time budget with uploads. */
  addJob(priority: number, run: () => void): void {
    this.jobs.push({ priority, run });
    this.requestFrame();
  }

  /**
   * The view moved: forget texture requests that have not started, then let
   * `ask` request again what is wanted now. Requests for `Likely` things stay.
   */
  refresh(ask: () => void): void {
    const waiting = [...this.queued, ...this.toUpload].filter((s) => s.texturePriority < SheetPriority.Likely);
    if (waiting.length === 0) return;
    for (const sheet of waiting) {
      sheet.texturePriority = UNWANTED;
      this.toUpload.delete(sheet);
    }
    ask();
    for (const sheet of waiting) {
      if (sheet.texturePriority === UNWANTED && sheet.imagePriority === UNWANTED) this.queued.delete(sheet);
    }
    this.trimImages();
    this.pump();
  }

  /** The GPU lost its textures. Whatever is used next loads again. */
  dropTextures(): void {
    for (const sheet of this.sheets.values()) if (sheet.onGpu) this.releaseTexture(sheet);
  }

  destroy(): void {
    clearTimeout(this.retryTimer);
    this.dropTextures();
    for (const sheet of this.sheets.values()) this.closeImage(sheet);
    this.queued.clear();
    this.toUpload.clear();
    this.waiters.clear();
    this.jobs = [];
    this.sheets.clear();
  }

  private sheet(index: number): Sheet | null {
    let sheet = this.sheets.get(index);
    if (!sheet) {
      if (index < 0 || index >= this.deps.count) return null;
      sheet = {
        index, image: null, onGpu: false, loading: false, attempts: 0, retryAt: 0,
        texturePriority: UNWANTED, imagePriority: UNWANTED, wantedAt: 0, textureUsed: 0, imageUsed: 0, holds: 0,
      };
      this.sheets.set(index, sheet);
    }
    return sheet;
  }

  private enqueue(sheet: Sheet): void {
    if (sheet.loading) return;
    if (!this.queued.has(sheet)) {
      sheet.wantedAt = ++this.clock;
      this.queued.add(sheet);
    }
    if (this.pumpQueued) return;
    // After the caller's whole batch of requests, so the order follows priority.
    this.pumpQueued = true;
    void Promise.resolve().then(() => {
      this.pumpQueued = false;
      this.pump();
    });
  }

  private pump(): void {
    clearTimeout(this.retryTimer);
    const now = this.now();
    // Uploads can stand still for long (a hidden tab draws no frames) while
    // downloads go on. frame() calls again once it has made room.
    const canStart = (sheet: Sheet) => sheet.imagePriority < UNWANTED
      || this.toUpload.size + this.loading < this.deps.limits.images;
    while (this.loading < MAX_PARALLEL) {
      let best: Sheet | null = null;
      let bestPriority = UNWANTED;
      for (const sheet of this.queued) {
        const priority = Math.min(sheet.texturePriority, sheet.imagePriority);
        if (sheet.retryAt > now || !canStart(sheet)) continue;
        if (!best || priority < bestPriority || (priority === bestPriority && sheet.wantedAt < best.wantedAt)) {
          best = sheet;
          bestPriority = priority;
        }
      }
      if (!best) break;
      if (bestPriority >= SheetPriority.Ahead && this.loading >= MAX_PARALLEL_BACKGROUND) return;
      this.queued.delete(best);
      void this.load(best);
    }
    if (this.loading >= MAX_PARALLEL) return;
    const retries = Array.from(this.queued, (sheet) => sheet.retryAt).filter((at) => at > now);
    if (retries.length > 0) this.retryTimer = setTimeout(() => this.pump(), Math.max(1, Math.min(...retries) - now));
  }

  private async load(sheet: Sheet): Promise<void> {
    sheet.loading = true;
    this.loading++;
    try {
      const { image, bytes } = await this.deps.load(sheet.index);
      sheet.image = image;
      sheet.attempts = 0;
      this.stats.loaded++;
      this.stats.images++;
      this.stats.bytes += bytes;
    } catch (error) {
      this.stats.failures++;
      sheet.attempts++;
      sheet.retryAt = this.now() + Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (sheet.attempts - 1));
      if (sheet.attempts === STUCK_AFTER_ATTEMPTS) this.deps.onStuck?.(sheet.index, error);
    }
    sheet.loading = false;
    this.loading--;
    if (sheet.image) this.imageArrived(sheet);
    else if (Math.min(sheet.texturePriority, sheet.imagePriority) < UNWANTED) this.queued.add(sheet);
    this.pump();
  }

  private imageArrived(sheet: Sheet): void {
    sheet.imagePriority = UNWANTED;
    if (sheet.texturePriority < UNWANTED) this.queueUpload(sheet);
    for (const [destination, waiter] of this.waiters) {
      if (!waiter.sheets.every((s) => s.image)) continue;
      this.waiters.delete(destination);
      waiter.run();
      for (const s of waiter.sheets) s.holds--;
    }
    this.trimImages();
  }

  private queueUpload(sheet: Sheet): void {
    this.toUpload.add(sheet);
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.frameQueued) return;
    if (this.jobs.length === 0 && !(this.uploadsAllowed && this.toUpload.size > 0)) return;
    this.frameQueued = true;
    this.nextFrame(() => {
      this.frameQueued = false;
      this.frame();
      this.requestFrame();
    });
  }

  private frame(): void {
    const starting = this.deps.starting?.() ?? false;
    const deadline = this.now() + (starting ? STARTING_BUDGET_MS : FRAME_BUDGET_MS);
    if (this.uploadsAllowed && this.toUpload.size > 0) {
      const order = [...this.toUpload].sort((a, b) => a.texturePriority - b.texturePriority || a.wantedAt - b.wantedAt);
      const uploaded: number[] = [];
      const span = spanBegin('upload');
      try {
        for (const sheet of order.slice(0, starting ? STARTING_UPLOADS_PER_FRAME : MAX_UPLOADS_PER_FRAME)) {
          if (uploaded.length > 0 && this.now() >= deadline) break;
          this.uploadSheet(sheet);
          uploaded.push(sheet.index);
        }
      } finally {
        spanEnd(span);
      }
      this.deps.onTextures?.(uploaded);
      this.evictTextures(uploaded);
      this.trimImages();
      this.pump();
    }
    if (this.jobs.length === 0) return;
    this.jobs.sort((a, b) => a.priority - b.priority);
    // At least one, so a slow device still gets there.
    do this.jobs.shift()?.run(); while (this.jobs.length > 0 && this.now() < deadline);
    this.deps.onJobs?.();
  }

  private uploadSheet(sheet: Sheet): void {
    this.toUpload.delete(sheet);
    if (!sheet.image) return;
    this.deps.upload(sheet.index, sheet.image);
    sheet.onGpu = true;
    sheet.texturePriority = UNWANTED;
    this.stats.textures++;
    this.stats.peakTextures = Math.max(this.stats.peakTextures, this.stats.textures);
    if (sheet.imageUsed === 0) this.closeImage(sheet);
  }

  private evictTextures(justUploaded: readonly number[]): void {
    const { textures: cap } = this.deps.limits;
    if (this.stats.textures <= cap) return;
    const inUse = this.deps.inUse();
    // A little extra room, so the next uploads need not look again.
    const target = cap - Math.min(8, cap >> 3);
    const candidates = Array.from(this.sheets.values())
      .filter((s) => s.onGpu && !inUse.has(s.index) && !justUploaded.includes(s.index))
      .sort((a, b) => a.textureUsed - b.textureUsed);
    for (const sheet of candidates) {
      if (this.stats.textures <= target) return;
      this.releaseTexture(sheet);
      this.stats.evictions++;
    }
  }

  private releaseTexture(sheet: Sheet): void {
    this.deps.release(sheet.index);
    sheet.onGpu = false;
    this.stats.textures--;
  }

  private trimImages(): void {
    if (this.stats.images <= this.deps.limits.images) return;
    const candidates = Array.from(this.sheets.values())
      .filter((s) => s.image && s.holds === 0 && !this.toUpload.has(s))
      .sort((a, b) => a.imageUsed - b.imageUsed);
    for (const sheet of candidates) {
      if (this.stats.images <= this.deps.limits.images) return;
      this.closeImage(sheet);
    }
  }

  private closeImage(sheet: Sheet): void {
    if (!sheet.image) return;
    if ('close' in sheet.image) sheet.image.close();
    sheet.image = null;
    this.stats.images--;
  }
}
