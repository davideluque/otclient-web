// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { keptPhrases, savedPhrases, savePhrases, usePhrasesOf } from '../lib/gamepad/quickWords';

afterEach(() => { localStorage.clear(); usePhrasesOf(undefined); });

it('gives each character its own phrases, starting with what the device had', () => {
  savePhrases(['follow me']);
  usePhrasesOf('one');
  expect(savedPhrases()).toEqual(['follow me']);
  savePhrases([]);
  expect(savedPhrases()).toEqual([]);
  usePhrasesOf('two');
  expect(savedPhrases()).toEqual(['follow me']);
});

it('brings them to another device in ASCII, and also that there are none left (#965)', () => {
  usePhrasesOf('one');
  const kept = keptPhrases('one');
  expect(kept.read()).toEqual({ phrases: '' });
  savePhrases(['Grüße', 'hi']);
  const texts = kept.read();
  expect(texts.phrases).toMatch(/^[ -~]+$/);
  localStorage.clear();
  kept.write(texts);
  expect(savedPhrases()).toEqual(['Grüße', 'hi']);
  savePhrases([]);
  expect(kept.read()).toEqual({ phrases: '[]' });
  savePhrases(['hi']);
  for (const bad of ['{', '{}', '7']) kept.write({ phrases: bad });
  expect(savedPhrases()).toEqual(['hi']);
});
