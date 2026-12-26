/** Signing up from any page, and keeping a signed-in visitor's progress saved. */
import { $, $$, must } from './dom.ts';
import { getAccount, onProgress } from './storage.ts';

const cloud = () => import('./cloud.ts');

/* ---- keep the saved copy up to date ---- */
let timer: ReturnType<typeof setTimeout> | undefined, running: Promise<void> | undefined;
const soon = (wait: number) => { clearTimeout(timer); timer = setTimeout(run, wait); };
function run() {
  clearTimeout(timer);
  if (running) return soon(1500);
  // When it fails, for example offline, the changes stay marked as unsaved and the next change or page tries again.
  running = cloud().then((c) => c.sync()).catch(() => {}).finally(() => { running = undefined; });
}
/** Waits for saving to finish and starts no new one: for leaving or deleting the account. */
export async function pauseSaving() { clearTimeout(timer); await running; clearTimeout(timer); }

/** What to tell the visitor, or nothing when they closed Google's window themselves. */
export function explain(error: unknown): string {
  const code = (error as { code?: string }).code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return '';
  if (code === 'auth/popup-blocked') return "Your browser blocked Google's window. Allow pop-ups for this site, then try again.";
  if (code === 'auth/user-mismatch') return "That's another Google account. Choose the one you signed up with.";
  return "That didn't work. Check your connection, then try again.";
}

export function startAccount() {
  const draw = () => { document.documentElement.dataset['account'] = getAccount() ? 'in' : 'out'; };
  onProgress(draw);
  draw();

  const account = getAccount();
  if (account && (account.unsaved.length || Date.now() - account.checked > 60_000)) soon(0);
  addEventListener('unsaved', () => soon(1500));
  document.addEventListener('visibilitychange', () => { if (document.hidden && getAccount()?.unsaved.length) run(); });

  const dialog = $<HTMLDialogElement>('#sign-up');
  if (!dialog) return;
  const go = must<HTMLButtonElement>('.google', dialog), problem = must('.problem', dialog);
  const say = (text: string) => { problem.textContent = text; };
  document.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-sign-up]')) return;
    say('');
    dialog.showModal();
    // Loaded before the click on the button, so the browser sees Google's window as an answer to that click.
    go.disabled = true;
    cloud().then((c) => c.ready()).then(() => { go.disabled = false; go.focus(); }, (error: unknown) => say(explain(error)));
  });
  $$('[data-close]', dialog).forEach((b) => b.addEventListener('click', () => dialog.close()));
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  go.addEventListener('click', async () => {
    say('');
    go.disabled = true;
    try {
      await (await cloud()).signIn();
      dialog.close();
      soon(0);
    } catch (error) { say(explain(error)); }
    go.disabled = false;
  });
}
