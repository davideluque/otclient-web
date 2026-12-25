/** An answer later than this is not counted: the server's own ping may be mixed up with it. */
export const ANSWER_MAX_MS = 3000;

/**
 * Times one question to the game server. The stream may be encrypted, so the
 * proxy cannot see which bytes are the answer. It remembers when each byte
 * arrived, and the client says at which byte the answer ended. Both times are
 * taken here, so a slow client does not count.
 */
export class AnswerClock {
  private received = 0;
  private question: { id: number; at: number | null; from: number } | null = null;
  private arrivals: { end: number; at: number }[] = [];

  /** The client's next game message is the question. */
  arm(id: number): void {
    this.question = { id, at: null, from: 0 };
    this.arrivals = [];
  }

  /** A client message is being written to the game server. */
  sent(now: number): void {
    if (!this.question || this.question.at !== null) return;
    this.question.at = now;
    this.question.from = this.received;
  }

  /** Bytes of the game server arrived. */
  arrived(bytes: number, now: number): void {
    this.received += bytes;
    const askedAt = this.question?.at ?? null;
    // Later bytes cannot hold an answer that counts, so the list stays short.
    if (askedAt !== null && now - askedAt <= ANSWER_MAX_MS) this.arrivals.push({ end: this.received, at: now });
  }

  /** The answer's last byte was number `end` of the stream. Null when it cannot be timed. */
  answered(id: number, end: number): number | null {
    const question = this.question;
    if (question?.id !== id || question.at === null) return null;
    this.question = null;
    const arrival = end > question.from ? this.arrivals.find((a) => a.end >= end) : undefined;
    this.arrivals = [];
    return arrival ? arrival.at - question.at : null;
  }
}
