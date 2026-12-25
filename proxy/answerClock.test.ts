import { describe, expect, it } from 'vitest';
import { ANSWER_MAX_MS, AnswerClock } from './answerClock';

function asked(): AnswerClock {
  const clock = new AnswerClock();
  clock.arrived(100, 0);
  clock.arm(1);
  clock.sent(10);
  return clock;
}

describe('AnswerClock', () => {
  it('finds the piece of the stream that held the end of the answer', () => {
    const clock = asked();
    clock.sent(11); // A later game message is not the question.
    clock.arrived(50, 20);
    clock.arrived(50, 45);
    clock.arrived(50, 90);
    expect(clock.answered(1, 151)).toBe(35);
    expect(clock.answered(1, 151)).toBeNull(); // Once only.
  });

  it('does not time what it cannot know', () => {
    expect(asked().answered(2, 101)).toBeNull(); // Another question.
    expect(asked().answered(1, 100)).toBeNull(); // Arrived before the question.
    expect(asked().answered(1, 101)).toBeNull(); // Never arrived.
    const late = asked();
    late.arrived(5, 11 + ANSWER_MAX_MS);
    expect(late.answered(1, 105)).toBeNull();
    const unsent = new AnswerClock();
    unsent.arm(1);
    unsent.arrived(5, 5);
    expect(unsent.answered(1, 5)).toBeNull();
  });
});
