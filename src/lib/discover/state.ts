import type { OutputPacket } from '../net/common/OutputPacket';

export interface Point {
  id: string; town: string; kind: string; x: number; y: number; z: number; level: 1 | 2 | 3; been: boolean;
  /** 1 for the places most worth a walk, then 2 and 3. */
  weight?: number;
  /** A name that hints, for before the visit; the real one comes after it. */
  teaser?: string;
  /** Where in or near the town. */
  place?: string;
  when?: string;
  /** A trail and the place's position on it always come together. */
  trail?: string; step?: number; steps?: number;
  /** It may be hard to get in. */
  locked?: true;
  /** One step of a longer quest. */
  mission?: true;
  /** So near one must come, where that is not 1. */
  tiles?: number;
  nudge?: string; title?: string; warnings?: string[]; alone?: 'yes' | 'maybe' | 'no'; played?: true;
  /** What each warning is about. */
  marks?: string[];
  /** Only where the main text is not English. */
  lang?: string;
}

export function groupPlaces(points: Iterable<Point>) {
  const towns = new Map<string, Point[]>(), trails = new Map<string, Point[]>();
  for (const point of points) {
    if (!towns.has(point.town)) towns.set(point.town, []);
    towns.get(point.town)!.push(point);
    if (!point.trail) continue;
    if (!trails.has(point.trail)) trails.set(point.trail, []);
    trails.get(point.trail)!.push(point);
  }
  for (const trail of trails.values()) trail.sort((a, b) => a.step! - b.step!);

  /** Keep each trail at its first place in town, even when that step is filtered out. */
  function inTown(town: string, discovered: boolean) {
    const groups: Point[][] = [], seen = new Set<string>();
    for (const point of towns.get(town)!) {
      if (!point.trail) {
        if (point.been === discovered) groups.push([point]);
      } else if (!seen.has(point.trail)) {
        seen.add(point.trail);
        const group = trails.get(point.trail)!.filter(p => p.town === town && p.been === discovered);
        if (group.length) groups.push(group);
      }
    }
    return groups;
  }
  return { towns, trails, inTown };
}

export interface Town { name: string; x: number; y: number }
type Page = { rev: string; next: string | null; total: number; langs: string[]; points: Point[]; towns?: Town[] } | { no: 'later' };
export type Reveal =
  | { id: string; level: 2; been: boolean; nudge: string; warnings?: string[]; marks?: string[]; lang?: string }
  | { id: string; level: 3; been: true; title: string; story: string; part: number; parts: number; lang?: string;
    /** The step of the trail that this visit opened, and one line that makes you want to go there. */
    opened?: string; call?: string }
  | { id: string; no: 'go-there' | 'unknown' | 'later' };
type Request = { cursor: string | null } | { id: string; level: 2 | 3 };
export interface DiscoverProtocol {
  parse(text: string): 'offer' | { page: Page } | { reveal: Reveal } | undefined;
  build(request: Request, spanish: boolean): OutputPacket;
}

/** One character on one connection. Only the current request can consume a reply. */
export class Discover {
  offered = false;
  spanish = false;
  langs: string[] = [];
  points = new Map<string, Point>();
  /** The middle of each town, where the server says it. */
  towns: Town[] = [];
  /** The place found last, until its story was offered. */
  latest?: string;
  status: 'ready' | 'loading' | 'later' | 'retry' | 'go-there' | 'unknown' = 'ready';
  active?: string;
  story?: string;
  /** Stands under the story while the trail's next step waits for a visit. */
  call?: string;
  changed?: () => void;
  /** The character stands at a place for the first time. */
  found?: (point: Point, call?: string) => void;
  /** The visit the server could not look at yet. */
  postponed?: string;

  private wire: DiscoverProtocol;
  private send: (packet: OutputPacket) => void;
  private request?: Request;
  private timer?: ReturnType<typeof setTimeout>;
  private revision?: string;
  private restarts = 0;
  private parts = new Map<number, string>();
  private count?: number;
  private lang?: string;
  /** The list as it comes again, behind a page that stays as it is: a step has opened that was not in it. */
  private fresh?: { points: Map<string, Point>; rev?: string };
  private freshTimer?: ReturnType<typeof setTimeout>;
  private freshTries = 0;

  constructor(wire: DiscoverProtocol, send: (packet: OutputPacket) => void) {
    this.wire = wire;
    this.send = send;
  }

  private update(status: Discover['status']) {
    clearTimeout(this.timer);
    this.parts.clear();
    this.count = undefined;
    this.status = status;
    this.changed?.();
  }

  private ask(request: Request) {
    if (this.fresh) this.refreshSoon(1000); // One question at a time, and the player's goes first.
    this.request = request;
    this.update('loading');
    this.timer = setTimeout(() => this.update('retry'), 8000);
    this.send(this.wire.build(request, this.spanish));
  }

  private refreshSoon(ms = 10000) {
    this.forgetFresh();
    if (this.freshTries < 5) this.freshTimer = setTimeout(() => this.refresh(), ms);
  }

  private refresh() {
    if (this.busy) return this.refreshSoon(1000);
    this.freshTries++;
    this.fresh = { points: new Map() };
    this.askFresh(null);
  }

  private askFresh(cursor: string | null) {
    clearTimeout(this.freshTimer);
    this.freshTimer = setTimeout(() => this.refreshSoon(), 8000);
    this.send(this.wire.build({ cursor }, this.spanish));
  }

  private refreshed(page: Page, { points, rev }: NonNullable<Discover['fresh']>) {
    if ('no' in page) return this.refreshSoon();
    if (!this.spanish && page.points.some(point => point.lang)) return;
    const known = points.size;
    for (const point of page.points) points.set(point.id, point);
    if (rev !== undefined && rev !== page.rev || (page.next === null ? points.size !== page.total : points.size === known)) return this.refreshSoon();
    if (page.next !== null) {
      this.fresh!.rev = page.rev;
      return this.askFresh(page.next);
    }
    this.forgetFresh();
    for (const [id, point] of points) {
      const old = this.points.get(id);
      if (old && old.level > point.level) points.set(id, old);
    }
    this.points = points;
    this.revision = page.rev;
    if (page.towns) this.towns = page.towns;
    this.changed?.();
  }

  private forgetFresh() {
    clearTimeout(this.freshTimer);
    this.fresh = undefined;
  }

  retry() {
    if (this.status === 'retry' && this.request) this.ask(this.request);
  }

  get busy() { return !this.offered || this.status === 'loading' || this.status === 'later'; }

  load(spanish = this.spanish) {
    if (this.busy) return;
    this.spanish = spanish;
    this.restarts = 0;
    this.start();
  }

  private start() {
    this.forgetFresh();
    this.points.clear();
    this.active = this.story = this.call = this.revision = undefined;
    this.ask({ cursor: null });
  }

  hint(id: string, level: 2 | 3) {
    const point = this.points.get(id);
    if (!point || this.busy) return;
    this.story = this.call = undefined;
    if (this.active === id && level === 3) {
      this.active = undefined;
      return this.update('ready');
    }
    this.active = id;
    if (level === 3 && !point.been) return this.update('go-there');
    this.ask({ id, level });
  }

  /** The character has come to a place. Only the server knows whether it counts. */
  visit(id: string) {
    this.postponed = undefined;
    if (!this.busy) this.ask({ id, level: 3 });
  }

  receive = (text: string) => {
    const reply = this.wire.parse(text), request = this.request;
    if (reply === 'offer') { this.offered = true; return; }
    if (reply && 'page' in reply && this.fresh) return this.refreshed(reply.page, this.fresh);
    if (!reply || !request || this.status !== 'loading') return;
    if ('cursor' in request) {
      if (!('page' in reply)) return;
      const page = reply.page;
      if ('no' in page) return this.later();
      // An answer to an earlier request, in the other language: the right one is still on its way.
      if (!this.spanish && page.points.some(point => point.lang)) return;
      const known = this.points.size;
      for (const point of page.points) {
        const old = this.points.get(point.id);
        if (!old || point.level >= old.level) this.points.set(point.id, point);
      }
      if ((this.revision !== undefined && page.rev !== this.revision)
        || (page.next === null ? this.points.size !== page.total : this.points.size === known)) {
        if (this.restarts++ < 2) return this.start();
        this.points.clear();
        this.revision = undefined;
        this.request = { cursor: null };
        return this.update('retry');
      }
      this.revision = page.rev;
      if (page.towns) this.towns = page.towns;
      if (page.next !== null) return this.ask({ cursor: page.next });
      this.langs = page.langs;
      if (!page.langs.includes('es')) this.spanish = false;
    } else {
      if (!('reveal' in reply)) return;
      const r = reply.reveal;
      if (r.id !== request.id && !(r.id === '' && 'no' in r && r.no === 'unknown')) return;
      if ('no' in r) {
        if (r.no !== 'later') return this.update(r.no);
        this.postponed = request.id;
        return this.later();
      }
      if (r.level !== request.level || !this.spanish && r.lang) return;
      const point = this.points.get(r.id)!;
      if (r.level === 2) {
        if (r.been && !point.been) { this.latest = r.id; return this.start(); } // Found meanwhile: the page goes on there.
        if (point.level < 3) this.points.set(r.id, { ...point, level: 2, nudge: r.nudge, warnings: r.warnings, marks: r.marks });
        this.active = undefined;
      } else {
        if (this.count !== undefined && (this.count !== r.parts || this.lang !== r.lang)) return;
        this.count = r.parts;
        this.lang = r.lang;
        this.parts.set(r.part, r.story);
        if (this.parts.size !== r.parts) return;
        if (!point.been) {
          const visited = { ...point, been: true, level: 3 as const, title: r.title };
          this.points.set(r.id, visited);
          this.latest = r.id;
          this.found?.(visited, r.call);
        }
        this.story = Array.from({ length: r.parts }, (_, i) => this.parts.get(i + 1)).join('');
        this.call = r.call;
        if (r.opened !== undefined && !this.points.has(r.opened)) {
          this.update('ready');
          this.freshTries = 0;
          return this.refresh();
        }
      }
    }
    this.update('ready');
  };

  private later() {
    this.update('later');
    this.timer = setTimeout(() => this.update('retry'), 10000);
  }

  destroy() {
    this.receive = () => {};
    this.offered = this.spanish = false;
    this.forgetFresh();
    this.active = this.story = this.call = this.revision = this.latest = undefined;
    this.towns = [];
    this.request = undefined;
    this.restarts = 0;
    this.langs = [];
    this.points.clear();
    this.update('ready');
    this.changed = this.found = undefined;
  }
}
