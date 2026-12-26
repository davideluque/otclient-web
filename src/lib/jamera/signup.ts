/**
 * Makes an account and its first character on the login page (#972). A small service beside the game server does it,
 * and only where its owner switched it on: anything but its own answer means that there is no such button.
 */
export interface SignupRules { passwordMin: number; passwordMax: number }
export type SignupField = 'account' | 'password' | 'character' | 'sex';
export interface NewAccount { account: string; password: string; character: string; sex: 'male' | 'female' }
export type SignupResult = { ok: true; account: string; character: string } | { ok: false; message: string; field?: SignupField };

const FIELDS: readonly SignupField[] = ['account', 'password', 'character', 'sex'];
const ANSWER_MS = 15_000;
/** The request may have arrived all the same, so the login comes first. */
const NO_ANSWER = 'No answer came. Your account may be there already: try to log in, and if that does not work, try again here.';

async function ask(url: string, body?: NewAccount): Promise<{ status: number; answer: Record<string, unknown> } | null> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), ANSWER_MS);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: stop.signal,
      mode: 'same-origin', redirect: 'error', // A password goes nowhere else.
      ...body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } });
    const answer: unknown = await response.json();
    return typeof answer === 'object' && answer !== null ? { status: response.status, answer: answer as Record<string, unknown> } : null;
  } catch {
    return null; // No network, or a page instead of an answer.
  } finally {
    clearTimeout(timer);
  }
}

/** The rules of the service, or null where nobody can make an account. */
export async function loadSignup(url: string): Promise<SignupRules | null> {
  const got = await ask(url);
  const { open, password_min: min, password_max: max } = got?.answer ?? {};
  return got?.status === 200 && open === true && typeof min === 'number' && typeof max === 'number' ? { passwordMin: min, passwordMax: max } : null;
}

export async function signUp(url: string, wanted: NewAccount): Promise<SignupResult> {
  const got = await ask(url, wanted);
  if (!got) return { ok: false, message: NO_ANSWER };
  const { answer, status } = got;
  if (status === 201 && answer.ok === true) {
    return { ok: true, account: typeof answer.account === 'string' ? answer.account : wanted.account,
      character: typeof answer.character === 'string' ? answer.character : wanted.character };
  }
  if (status === 429) {
    const minutes = Math.ceil(Number(answer.retry_after) / 60);
    return { ok: false, message: 'Too many tries from your connection. Try again ' + (minutes > 1 ? `in ${minutes} minutes.` : minutes === 1 ? 'in a minute.' : 'later.') };
  }
  return { ok: false, field: FIELDS.find(field => field === answer.field),
    message: typeof answer.message === 'string' && answer.message ? answer.message : 'This did not work. Try again later.' };
}
