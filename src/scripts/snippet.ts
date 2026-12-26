/** Answering a snippet: right or wrong, with both explanations side by side. The explanation isn't scored. */
import { $, must } from './dom.ts';
import { recall, updateProgress } from './storage.ts';

export function startSnippet(root: HTMLElement) {
  const form = must<HTMLFormElement>('form', root), submit = must<HTMLButtonElement>('[type=submit]', root), why = must<HTMLTextAreaElement>('textarea', root);
  const result = must('.result', root), tags = $('.tags', root), showTags = $('.show-tags', root);
  const setTags = (on: boolean) => { if (tags && showTags) { tags.hidden = !on; showTags.hidden = on; } };
  const answer = () => new FormData(form).get('answer');

  const reset = () => {
    [...form.elements].forEach((e) => { (e as HTMLInputElement).disabled = false; });
    form.reset();
    submit.disabled = true;
    result.hidden = true;
    setTags(recall('show-tags') === 'true');
  };
  showTags?.addEventListener('click', () => setTags(true));
  form.addEventListener('change', () => { submit.disabled = answer() === null; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const right = answer() === root.dataset['answer'], text = why.value.trim();
    updateProgress((p) => { p.snippets[root.dataset['key']!] = right ? 'right' : 'wrong'; });
    must('.verdict', result).className = `verdict ${right ? 'right' : 'wrong'}`;
    must('.verdict b', result).textContent = right ? 'Correct' : 'Wrong';
    const mine = must('.mine', result);
    mine.textContent = text || "You didn't write one.";
    mine.classList.toggle('empty', !text);
    [...form.elements].forEach((x) => { (x as HTMLInputElement).disabled = true; });
    setTags(true);
    result.hidden = false;
    result.scrollIntoView({ block: 'nearest' });
  });
  must('.retry', root).addEventListener('click', () => { reset(); root.scrollIntoView({ block: 'start' }); });
  reset();
}
