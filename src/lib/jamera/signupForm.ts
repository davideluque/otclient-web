import { signUp, type NewAccount, type SignupField, type SignupRules } from './signup';

/** The form for a new account. `made`: it is there, and its player can log in. */
export function createSignupForm(url: string, rules: SignupRules, made: (made: { account: string; character: string }, password: string) => void) {
  const form = document.createElement('form');
  form.className = 'login-signup';
  form.dataset.padTogether = '';
  form.noValidate = true; // The page says it itself, next to the field, also for the controller.
  const title = form.appendChild(document.createElement('h2'));
  title.className = 'gp-title';
  title.textContent = 'Make an account';
  const error = document.createElement('p');
  error.className = 'error';
  error.setAttribute('role', 'alert');
  function field(name: string, label: string, type: 'text' | 'password', autocomplete: AutoFill, next: string): HTMLInputElement {
    const box = form.appendChild(document.createElement('div'));
    box.className = 'login-field ' + name;
    const caption = box.appendChild(document.createElement('label')), input = box.appendChild(document.createElement('input'));
    caption.className = 'login-label';
    caption.textContent = label;
    caption.htmlFor = input.id = 'signup-' + name;
    input.className = 'gp-field';
    input.name = name;
    input.type = type;
    input.autocomplete = autocomplete;
    input.spellcheck = false;
    input.autocapitalize = name === 'character' ? 'words' : 'none';
    input.setAttribute('autocorrect', 'off');
    input.dataset.padNext = next;
    return input;
  }
  const account = field('account', 'Account name', 'text', 'username', 'Next');
  const password = field('password', 'Password', 'password', 'new-password', 'Next');
  const note = form.appendChild(document.createElement('p'));
  note.className = 'login-note';
  note.textContent = `At least ${rules.passwordMin} characters. Use one that you use nowhere else, and keep it: nobody can look it up for you.`;
  const again = field('again', 'Password again', 'password', 'new-password', 'Next');
  const character = field('character', 'Name of your character', 'text', 'off', 'Done');
  const inputs = [account, password, again, character];

  const sexes = form.appendChild(document.createElement('div'));
  sexes.className = 'login-sex';
  sexes.setAttribute('role', 'group');
  sexes.setAttribute('aria-label', 'Your character');
  let sex: NewAccount['sex'] = 'male';
  const choices = (['male', 'female'] as const).map(value => {
    const choice = sexes.appendChild(document.createElement('button'));
    choice.type = 'button';
    choice.className = 'gp-button';
    choice.textContent = value === 'male' ? 'Male' : 'Female';
    choice.addEventListener('click', () => {
      if (sex === value) return;
      sex = value;
      drawSex();
      sexes.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return { value, choice };
  });
  function drawSex(): void { for (const { value, choice } of choices) choice.setAttribute('aria-pressed', String(value === sex)); }
  drawSex();
  const send = form.appendChild(document.createElement('button'));
  send.type = 'submit';
  send.className = 'gp-button';
  send.textContent = 'Make account and play';

  function refuse(at: HTMLElement | null, message: string): void {
    error.textContent = message;
    note.hidden = at === password; // The red line says it, in the same place.
    (at ?? send).after(error);
    at?.setAttribute('aria-invalid', 'true');
    (at === sexes ? choices.find(one => one.value === sex)!.choice : at ?? send).focus();
    error.scrollIntoView?.({ block: 'nearest' });
  }
  function clearError(): void {
    error.remove();
    note.hidden = false;
    for (const place of [...inputs, sexes]) place.removeAttribute('aria-invalid');
  }
  /** What the page can see itself, in the order of the form. */
  const checks: [at: HTMLElement, message: string, wrong: () => boolean][] = [
    [account, 'Choose an account name. You log in with it.', () => !account.value.trim()],
    [password, `The password needs at least ${rules.passwordMin} characters.`, () => password.value.length < rules.passwordMin],
    [password, `The password can have ${rules.passwordMax} characters at most.`, () => password.value.length > rules.passwordMax],
    [again, 'The two passwords are not the same.', () => again.value !== password.value],
    [character, 'Choose a name for your character. Other players see it.', () => !character.value.trim()],
  ];
  let busy = false, gone = false;
  function setBusy(now: boolean): void {
    busy = now;
    for (const control of [...inputs, ...choices.map(one => one.choice), send]) control.disabled = now;
    send.textContent = now ? 'Making your account…' : 'Make account and play';
  }
  const places: Record<SignupField, HTMLElement> = { account, password, character, sex: sexes };
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    clearError();
    const found = checks.find(([, , wrong]) => wrong());
    if (found) { refuse(found[0], found[1]); return; }
    const wanted = { account: account.value.trim(), password: password.value, character: character.value.trim(), sex };
    setBusy(true);
    void signUp(url, wanted).then(result => {
      if (gone) return;
      setBusy(false);
      if (result.ok) made(result, wanted.password);
      else refuse(result.field ? places[result.field] : null, result.message);
    });
  });
  // It is no longer said once it is right. A refusal of the server stays until the next try.
  form.addEventListener('input', () => { if (checks.some(([, message, wrong]) => message === error.textContent && !wrong())) clearError(); });
  // The controller's keyboard goes from field to field.
  inputs.forEach((input, i) => input.addEventListener('pad-next', () => {
    if (inputs[i + 1]) inputs[i + 1].dispatchEvent(new CustomEvent('pad-write', { bubbles: true }));
    else choices.find(one => one.value === sex)?.choice.focus();
  }));
  return { el: form, first: account, get busy() { return busy; }, 
    clear() { form.reset(); clearError(); }, forgetPasswords() { password.value = again.value = ''; }, destroy() { gone = true; form.remove(); } };
}
