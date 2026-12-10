import type { AccountKind } from './types';

export type ParsedAccount =
  | { ok: true; account: string }
  | { ok: false; message: string };

const MAX_U32_ACCOUNT = 0xffffffff;
const MAX_ACCOUNT_NAME = 32;

/**
 * Validate what the user typed into the account field for a protocol whose
 * accounts are `kind`. Returns the canonical account string to hand to
 * LoginProtocol (digits only for 'number').
 *
 * 'number' accounts are serialised as a U32 by 7.6-era protocols. Anything
 * that's not a positive integer in [1, 2^32-1] silently truncates (fractions,
 * values > 2^32) or wraps when serialised, landing the user on a different
 * account than they typed with no obvious error, so validate at the form
 * boundary.
 */
export function parseAccount(kind: AccountKind, raw: string): ParsedAccount {
  if (kind === 'name') {
    const name = raw.trim();
    if (!/^[\p{L}\p{N} _.-]+$/u.test(name) || name.length > MAX_ACCOUNT_NAME) {
      return {
        ok: false,
        message: `Account name must be 1-${MAX_ACCOUNT_NAME} letters, digits, spaces, '_', '.' or '-'.`,
      };
    }
    return { ok: true, account: name };
  }
  const account = Number(raw);
  if (!Number.isInteger(account) || account <= 0 || account > MAX_U32_ACCOUNT) {
    return {
      ok: false,
      message: `Account must be a positive integer between 1 and ${MAX_U32_ACCOUNT}.`,
    };
  }
  return { ok: true, account: String(account) };
}
