/** What NPCs understand as the start and the end of a talk. */
const GREETING = /^(hi|hello|hail king|hail queen)[.!]*$/i;
const FAREWELL = /^(bye|farewell)[.!]*$/i;
/** The first answer comes about a second after the greeting. */
export const ANSWER_MS = 2500;

export const isGreeting = (text: string): boolean => GREETING.test(text.trim());
/** The words an NPC must hear wherever they are written: they begin and end the talk. */
export const opensOrEnds = (text: string): boolean => isGreeting(text) || FAREWELL.test(text.trim());

export interface NpcTalkHost {
  /** The names of the NPCs that hear the player from here. */
  near(): readonly string[];
  /** Is any NPC in view, near enough or not? */
  inView(): boolean;
  /** Says a short sentence to the player. */
  tell(text: string): void;
}

/**
 * Who the player talks with (#1093). No server says so: an answer to the player alone opens the talk, and it is over
 * after a goodbye, or when the NPC is too far away. Should this be wrong, a greeting still goes out and says it.
 */
export class NpcTalk {
  private readonly open = new Set<string>();
  /** The answer to "bye" opens nothing. */
  private ended = false;
  private answer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();
  private seen = '';

  private readonly host: NpcTalkHost;

  constructor(host: NpcTalkHost = { near: () => [], inView: () => false, tell: () => {} }) { this.host = host; }

  get near(): readonly string[] { return this.host.near(); }

  /** The NPCs the player talks with now: one greeting can open more than one talk. */
  get partners(): string[] {
    const near = this.host.near();
    for (const name of this.open) if (!near.includes(name)) this.open.delete(name);
    return [...this.open];
  }

  /** A greeting waits for its answer. */
  get waiting(): boolean { return this.answer !== undefined; }

  /** After every line that NPCs could hear. */
  said(text: string): void {
    if (isGreeting(text)) this.greeted(); else if (FAREWELL.test(text.trim())) this.end();
  }

  /** This NPC spoke to the player. True when that belongs to a talk, and not to its end. */
  answered(name: string): boolean {
    this.stopWaiting();
    if (this.ended) return false;
    this.open.add(name);
    this.follow();
    return true;
  }

  end(): void {
    this.stopWaiting();
    this.ended = true;
    this.open.clear();
    this.follow();
  }

  tooFar(): void { this.host.tell('No NPC is close enough.'); }

  /** Calls the listeners when somebody came near, left, or began to talk. */
  follow(): void {
    const now = JSON.stringify([this.partners, this.host.near()]);
    if (now === this.seen) return;
    this.seen = now;
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  destroy(): void {
    this.stopWaiting();
    this.listeners.clear();
  }

  private greeted(): void {
    this.stopWaiting();
    this.ended = false;
    if (!this.host.near().length) {
      if (this.host.inView()) this.host.tell('No one is close enough to hear you.');
      return;
    }
    this.answer = setTimeout(() => {
      this.answer = undefined;
      const [partner] = this.partners;
      this.host.tell(partner ? `You are already talking with ${partner}.` : 'Nobody heard you. Go closer to the NPC.');
    }, ANSWER_MS);
  }

  private stopWaiting(): void {
    clearTimeout(this.answer);
    this.answer = undefined;
  }
}
