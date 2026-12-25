import { BufferImageSource, Rectangle, Texture } from 'pixi.js';

/** As large as a sprite sheet, which every TV samples and uploads well. */
const PAGE_SIZE = 512;
const PAGE_BYTES = PAGE_SIZE * PAGE_SIZE * 4;
/** Pictures up to these sizes share pages. A larger one gets a texture of its own. */
const CELLS = [32, 64, 128];
/** A picture's own edge is repeated around it: a sample that rounds outwards must not show its neighbour. */
const EDGE = 1;
/** Pictures let go at once, because finding out what is on screen looks at every sprite. */
const EVICT_AT_ONCE = 32;
/** The last ones made are about to be drawn, though nothing shows them yet. */
const KEEP_NEWEST = 16;

const sourceOf = (resource: Uint8Array, width: number, height: number) => new BufferImageSource({
  resource, width, height, format: 'rgba8unorm', alphaMode: 'premultiply-alpha-on-upload', scaleMode: 'nearest',
});

class Page {
  readonly source: BufferImageSource;
  private readonly data = new Uint8Array(PAGE_BYTES);
  cell = 0;
  free: number[] = [];
  private columns = 0;
  /** Rows written since the last upload. */
  private dirtyFrom = PAGE_SIZE;
  private dirtyTo = 0;

  constructor(cell: number) {
    this.source = sourceOf(this.data, PAGE_SIZE, PAGE_SIZE);
    this.divide(cell);
  }

  /** Only for a page without pictures. */
  divide(cell: number): void {
    this.cell = cell;
    this.columns = Math.floor(PAGE_SIZE / (cell + 2 * EDGE));
    const slots = this.columns ** 2;
    this.free = Array.from({ length: slots }, (_, i) => slots - 1 - i);
  }

  get empty(): boolean {
    return this.free.length === this.columns ** 2;
  }

  write(slot: number, pixels: Uint8Array, width: number, height: number): Texture {
    const pitch = this.cell + 2 * EDGE;
    const left = slot % this.columns * pitch + EDGE, top = Math.floor(slot / this.columns) * pitch + EDGE;
    for (let y = -EDGE; y < height + EDGE; y++) {
      const from = Math.min(Math.max(y, 0), height - 1) * width * 4;
      const row = pixels.subarray(from, from + width * 4), at = ((top + y) * PAGE_SIZE + left) * 4;
      this.data.set(row.subarray(0, 4), at - 4);
      this.data.set(row, at);
      this.data.set(row.subarray(-4), at + width * 4);
    }
    this.dirtyFrom = Math.min(this.dirtyFrom, top - EDGE);
    this.dirtyTo = Math.max(this.dirtyTo, top + height + EDGE);
    return new Texture({ source: this.source, frame: new Rectangle(left, top, width, height) });
  }

  /** A page the GPU does not have yet goes there whole when it is first drawn. */
  upload(): void {
    if (this.dirtyTo > this.dirtyFrom) this.source.update(this.dirtyFrom * PAGE_SIZE, this.dirtyTo * PAGE_SIZE);
    this.dirtyFrom = PAGE_SIZE;
    this.dirtyTo = 0;
  }
}

interface Picture { texture: Texture; page: Page | null; slot: number; bytes: number }

/**
 * Pictures drawn at run time (creatures in their colours), many to a texture.
 * When a sprite shows a texture its batch does not know, Pixi builds the list
 * of everything on screen again. With a texture for each pose that was ten
 * times a second for every walk; poses on one page only change coordinates.
 */
export class PicturePages {
  private readonly limitBytes: number;
  private readonly inUse: () => ReadonlySet<Texture>;
  private readonly onEvict: (key: string) => void;
  private readonly onSourceGone: () => void;
  /** Oldest use first; re-inserted when used. */
  private readonly pictures = new Map<string, Picture>();
  private readonly pages: Page[] = [];
  /** GPU memory, free cells included. */
  bytes = 0;
  private addedOverLimit = 0;

  /**
   * `inUse` tells which pictures must stay. Only while those need more are there more than `limitBytes`.
   * `onSourceGone`: the next frame needs a new draw list, or Pixi puts the texture back on the GPU for the old one.
   */
  constructor(
    limitBytes = Infinity, inUse: () => ReadonlySet<Texture> = () => new Set(), onEvict: (key: string) => void = () => {},
    onSourceGone: () => void = () => {},
  ) {
    this.limitBytes = limitBytes;
    this.inUse = inUse;
    this.onEvict = onEvict;
    this.onSourceGone = onSourceGone;
  }

  get(key: string): Texture | undefined {
    const known = this.pictures.get(key);
    if (!known) return undefined;
    this.pictures.delete(key);
    this.pictures.set(key, known);
    return known.texture;
  }

  /** Straight (not premultiplied) RGBA. Call `upload` before the picture is drawn. */
  add(key: string, pixels: Uint8Array, width: number, height: number): Texture {
    const cell = CELLS.find((size) => size >= Math.max(width, height));
    if (!cell) {
      this.evictLarge(pixels.length);
      while (this.bytes + pixels.length > this.limitBytes && this.removePage(this.emptyPage()));
      const texture = new Texture({ source: sourceOf(pixels, width, height) });
      this.pictures.set(key, { texture, page: null, slot: 0, bytes: pixels.length });
      this.bytes += pixels.length;
      return texture;
    }
    const page = this.pageWithRoom(cell), slot = page.free.pop()!;
    const texture = page.write(slot, pixels, width, height);
    this.pictures.set(key, { texture, page, slot, bytes: 0 });
    return texture;
  }

  upload(): void {
    for (const page of this.pages) page.upload();
  }

  /** Only when nothing draws these pictures any more. */
  destroy(): void {
    for (const key of [...this.pictures.keys()]) this.drop(key);
    for (const page of this.pages.splice(0)) page.source.destroy();
    this.bytes = 0;
  }

  private pageWithRoom(cell: number): Page {
    // What a crowd needed on top is given back once it has left.
    if (this.bytes > this.limitBytes && ++this.addedOverLimit % EVICT_AT_ONCE === 0) this.removePage(this.emptyPage());
    let page = this.findPage(cell);
    if (!page) {
      this.evict((count) => count >= EVICT_AT_ONCE, (picture) => picture.page?.cell === cell);
      page = this.findPage(cell);
    }
    if (!page) {
      page = this.emptyPage();
      page?.divide(cell);
    }
    if (!page) this.evictLarge(PAGE_BYTES);
    return page ?? this.addPage(cell);
  }

  /** Lets go of pictures with a texture of their own until `bytes` more fit. */
  private evictLarge(bytes: number): void {
    if (this.bytes + bytes <= this.limitBytes) return; // Finding out what is on screen is not cheap.
    this.evict(() => this.bytes + bytes <= this.limitBytes, (picture) => !picture.page);
  }

  /** A page with a free cell, without letting go of anything. */
  private findPage(cell: number): Page | null {
    const page = this.pages.find((p) => p.cell === cell && p.free.length > 0);
    if (page) return page;
    const empty = this.pages.find((p) => p.empty);
    if (empty) {
      empty.divide(cell);
      return empty;
    }
    return this.bytes + PAGE_BYTES <= this.limitBytes ? this.addPage(cell) : null;
  }

  private addPage(cell: number): Page {
    const page = new Page(cell);
    this.pages.push(page);
    this.bytes += PAGE_BYTES;
    return page;
  }

  /** The page used longest ago of those with nothing on screen, after letting its pictures go. */
  private emptyPage(): Page | null {
    const unused = this.pages.find((page) => page.empty);
    if (unused) return unused;
    const inUse = this.inUse(), keys = new Map<Page, string[]>(), busy = new Set<Page>();
    let newer = this.pictures.size;
    for (const [key, { page, texture }] of this.pictures) {
      const fresh = newer-- <= KEEP_NEWEST;
      if (!page) continue;
      if (fresh || inUse.has(texture)) busy.add(page);
      // Deleted and set again, a page moves behind those used before it.
      const its = keys.get(page) ?? [];
      its.push(key);
      keys.delete(page);
      keys.set(page, its);
    }
    for (const [page, its] of keys) {
      if (busy.has(page)) continue;
      for (const key of its) this.letGo(key);
      return page;
    }
    return null;
  }

  private removePage(page: Page | null): boolean {
    if (!page) return false;
    this.pages.splice(this.pages.indexOf(page), 1);
    this.bytes -= PAGE_BYTES;
    // Not destroyed: the batches of the last frame may still list it.
    page.source.unload();
    this.onSourceGone();
    return true;
  }

  /** Lets go of pictures that nothing shows, oldest use first. */
  private evict(enough: (count: number) => boolean, which: (picture: Picture) => boolean): void {
    const inUse = this.inUse();
    let count = 0, newer = this.pictures.size;
    for (const [key, picture] of this.pictures) {
      if (enough(count) || newer-- <= KEEP_NEWEST) return;
      if (!which(picture) || inUse.has(picture.texture)) continue;
      this.letGo(key);
      count++;
    }
  }

  private letGo(key: string): void {
    this.drop(key);
    this.onEvict(key);
  }

  private drop(key: string): void {
    const { texture, page, slot, bytes } = this.pictures.get(key)!;
    this.pictures.delete(key);
    page?.free.push(slot);
    this.bytes -= bytes;
    if (!page) {
      texture.source.unload(); // Not destroyed, for the same reason as a page.
      this.onSourceGone();
    }
    texture.destroy();
  }
}
