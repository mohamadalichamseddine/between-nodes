import { $$ } from './dom.ts';
import { recall, remember } from './storage.ts';

let chosen = ''; // empty until the visitor's choice differs from what the page already shows
const listeners: ((language: string) => void)[] = [];
export const onLanguage = (listener: (language: string) => void) => { listeners.push(listener); };

/** Shows the parts written for the chosen language. Call it on anything added to the page later. */
export function showChosen(root: ParentNode = document) {
  if (chosen) $$('[data-only]', root).forEach((e) => { e.hidden = !e.dataset['only']!.split(' ').includes(chosen); });
}

/** Shows the chosen language in every picker, code block and reference on the page. */
function apply(language: string) {
  chosen = language;
  $$<HTMLSelectElement>('select[data-language]').forEach((s) => { s.value = language; });
  showChosen();
  listeners.forEach((l) => l(language));
}

/** Call once, after every onLanguage. Pages offer different languages, so the remembered one is used only where it exists. */
export function startLanguage() {
  const pickers = $$<HTMLSelectElement>('select[data-language]');
  pickers.forEach((s) => s.addEventListener('change', () => { remember('language', s.value); apply(s.value); }));
  const saved = recall('language');
  if (saved && pickers[0] && [...pickers[0].options].some((o) => o.value === saved)) apply(saved);
}
