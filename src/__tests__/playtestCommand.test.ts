import { describe, expect, it } from 'vitest';
import { NOTE_MAX, parsePlaytestCommand } from '../lib/playtest/command';
import { PLAYTEST_CHECKS, checkLine, checklistLines, checksFor, findCheck } from '../lib/playtest/checks';

describe('/pt parser', () => {
  it('leaves ordinary chat and other slash commands alone', () => {
    expect(parsePlaytestCommand('hello')).toBeNull();
    expect(parsePlaytestCommand('/w Bob hi')).toBeNull();
    expect(parsePlaytestCommand('/ptx tap ok')).toBeNull();
    expect(parsePlaytestCommand('tap ok')).toBeNull();
  });

  it('lists the checks for a bare /pt', () => {
    expect(parsePlaytestCommand('/pt')).toEqual({ kind: 'list' });
    expect(parsePlaytestCommand('  /PT  ')).toEqual({ kind: 'list' });
  });

  it('reads ok and bad verdicts with an optional note', () => {
    expect(parsePlaytestCommand('/pt tap ok')).toEqual({ kind: 'verdict', check: 'tap', ok: true, note: '' });
    expect(parsePlaytestCommand('/pt Battle BAD  shows a rat two floors up ')).toEqual({
      kind: 'verdict', check: 'battle', ok: false, note: 'shows a rat two floors up',
    });
  });

  it('caps the note and strips control characters', () => {
    const cmd = parsePlaytestCommand(`/pt blood bad ${'x'.repeat(500)}`);
    expect(cmd).toMatchObject({ kind: 'verdict' });
    expect(cmd?.kind === 'verdict' && cmd.note.length).toBe(NOTE_MAX);
    const tabbed = parsePlaytestCommand('/pt blood bad a\u0007b');
    expect(tabbed?.kind === 'verdict' && tabbed.note).toBe('a b');
  });

  it('accepts the owner’s hyphenated Settings check', () => {
    expect(parsePlaytestCommand('/pt settings-look ok')).toEqual({kind:'verdict',check:'settings-look',ok:true,note:''});
  });

  it('flags unknown checks and malformed verdicts', () => {
    expect(parsePlaytestCommand('/pt nope ok')).toEqual({ kind: 'unknown-check', id: 'nope' });
    expect(parsePlaytestCommand('/pt tap')).toEqual({ kind: 'usage' });
    expect(parsePlaytestCommand('/pt tap maybe')).toEqual({ kind: 'usage' });
  });

  it('accepts commands without the prefix inside the Playtest tab', () => {
    expect(parsePlaytestCommand('tap ok', true)).toEqual({ kind: 'verdict', check: 'tap', ok: true, note: '' });
    expect(parsePlaytestCommand('hi there', true)).toBeNull();
    expect(parsePlaytestCommand('/pt hi there', true)).toEqual({ kind: 'unknown-check', id: 'hi' });
  });
});

describe('playtest checks registry', () => {
  it('has unique, typeable ids with complete text', () => {
    const ids = PLAYTEST_CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const check of PLAYTEST_CHECKS) {
      expect(check.id).toMatch(/^(?:[a-z]{2,12}|settings-look)$/);
      for (const step of check.steps) expect(step).not.toMatch(/\.$/); // checkLine adds the full stops
      expect(check.issue).toMatch(/^#\d+( #\d+)*$/);
      expect(check.title.length).toBeGreaterThan(3);
      expect(check.steps.length).toBeGreaterThan(0);
      expect(check.verdictHint.length).toBeGreaterThan(3);
      expect(findCheck(check.id)).toBe(check);
    }
    expect(ids).toEqual(expect.arrayContaining(['tap', 'turn', 'idle', 'battle', 'blood', 'night', 'black', 'metrics', 'items', 'hud', 'padaction']));
  });

  it('shows the TV-only check only on the TV', () => {
    const desktop = checksFor(false).map((c) => c.id);
    const tv = checksFor(true).map((c) => c.id);
    for (const id of ['metrics', 'hud', 'padaction']) {
      expect(desktop).not.toContain(id);
      expect(tv).toContain(id);
    }
    expect(desktop).toContain('items');
  });

  it('ends each line with the reply to type', () => {
    const line = checkLine(findCheck('tap')!);
    expect(line).toMatch(/^\[tap\] /);
    expect(line).toContain('When done type: /pt tap ok  (or /pt tap bad <what you saw>)');
    const lines = checklistLines(false);
    expect(lines[1]).toContain('.local/playtest/results.jsonl');
    expect(lines).toHaveLength(2 + checksFor(false).length);
  });
});
