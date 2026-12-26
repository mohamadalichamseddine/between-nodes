/** The account page: what is saved, signing out and deleting the account. */
import { explain, pauseSaving } from './account.ts';
import { $$, must } from './dom.ts';
import { getAccount, getProgress, onProgress } from './storage.ts';

const cloud = () => import('./cloud.ts');

export function startAccountPage() {
  const dialog = must<HTMLDialogElement>('#delete-account');
  const signOut = must<HTMLButtonElement>('.sign-out'), confirm = must<HTMLButtonElement>('.confirm-delete');
  const problem = must('.account .problem'), dialogProblem = must('.problem', dialog);

  const draw = () => {
    const account = getAccount(), { lessons, snippets, modules } = getProgress();
    must('.account .name').textContent = account?.name ?? '';
    must('.account .email').textContent = account?.email ?? '';
    const totals: Record<string, number> = { lessons: Object.keys(lessons).length, snippets: Object.keys(snippets).length, modules: Object.values(modules).filter((m) => m.submitted).length };
    $$('[data-total]').forEach((e) => { e.textContent = String(totals[e.dataset['total']!]); });
    must('.account .saved').textContent = account?.unsaved.length ? "Your latest progress isn't saved yet. That happens as soon as you're online." : 'All your progress is saved.';
  };
  onProgress(draw);
  draw();

  signOut.addEventListener('click', async () => {
    problem.textContent = '';
    signOut.disabled = true;
    try {
      await pauseSaving();
      const c = await cloud();
      if (getAccount()?.unsaved.length) await c.sync(); // signing out removes this browser's copy
      await c.leave();
    } catch (error) { problem.textContent = explain(error); }
    signOut.disabled = false;
  });

  must('.ask-delete').addEventListener('click', () => {
    dialogProblem.textContent = '';
    dialog.showModal();
    // Loaded before the click that confirms, so the browser sees Google's window as an answer to that click.
    confirm.disabled = true;
    cloud().then((c) => c.ready()).then(() => { confirm.disabled = false; }, (error: unknown) => { dialogProblem.textContent = explain(error); });
  });
  must('[data-close]', dialog).addEventListener('click', () => dialog.close());
  confirm.addEventListener('click', async () => {
    dialogProblem.textContent = '';
    confirm.disabled = true;
    try {
      await pauseSaving();
      await (await cloud()).deleteAccount();
      dialog.close();
    } catch (error) { dialogProblem.textContent = explain(error); }
    confirm.disabled = false;
  });
}
