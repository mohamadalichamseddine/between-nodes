/**
 * What the site remembers. Preferences stay in this browser.
 *
 * Progress depends on the visitor:
 * - without an account it lasts for this visit: until the tab is closed, reloads included;
 * - with one, this browser keeps a copy so pages show it at once, and cloud.ts keeps it equal to the database.
 *
 * Everything still works when storage is blocked: it just isn't remembered.
 */
import { ACCOUNTS } from '../lib/accounts.ts';
import { changedEntries, toProgress, type Progress } from '../lib/progress.ts';

const read = (store: () => Storage, key: string) => { try { return store().getItem(`bn-${key}`); } catch { return null; } };
const write = (store: () => Storage, key: string, value: string | null) => {
  try { if (value === null) store().removeItem(`bn-${key}`); else store().setItem(`bn-${key}`, value); } catch { /* not remembered */ }
};
const parse = (text: string | null): unknown => { try { return JSON.parse(text ?? 'null'); } catch { return null; } };

const browser = () => localStorage;
const visit = () => (ACCOUNTS ? sessionStorage : localStorage);

export const recall = (key: string) => read(browser, key);
export const remember = (key: string, value: string) => write(browser, key, value);

/** Before accounts existed, progress was kept in the browser for good. It becomes part of this visit, so signing up saves it. */
if (ACCOUNTS) {
  const old = read(browser, 'progress');
  if (old) { if (!read(visit, 'progress')) write(visit, 'progress', old); write(browser, 'progress', null); }
}

export interface Account {
  uid: string;
  name: string;
  email: string;
  progress: Progress;
  /** Entries that aren't in the database yet. */
  unsaved: string[];
  /** When this copy was last compared with the database. */
  checked: number;
}
export const getAccount = () => (ACCOUNTS ? parse(read(browser, 'account')) as Account | null : null);
export function setAccount(account: Account | null) {
  write(browser, 'account', account && JSON.stringify(account));
  announce();
}

/** Pages draw again when progress arrives from somewhere else: the database, another tab, or signing in or out. */
const announce = () => dispatchEvent(new Event('progress'));
export const onProgress = (listener: () => void) => addEventListener('progress', listener);
addEventListener('storage', (e) => { if (e.key === 'bn-account') announce(); });

export const getProgress = (): Progress => toProgress(getAccount()?.progress ?? parse(read(visit, 'progress')));
export const clearVisit = () => write(visit, 'progress', null);

/** Reads the latest version before changing it, so a second tab's progress isn't overwritten. */
export function updateProgress(change: (progress: Progress) => void) {
  const before = getProgress(), after = structuredClone(before), account = getAccount();
  change(after);
  if (!account) return write(visit, 'progress', JSON.stringify(after));
  const unsaved = [...new Set([...account.unsaved, ...changedEntries(before, after)])];
  write(browser, 'account', JSON.stringify({ ...account, progress: after, unsaved }));
  dispatchEvent(new Event('unsaved'));
}
