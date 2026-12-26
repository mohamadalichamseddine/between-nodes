/** The list of problems: status, tags on or off, and a filter by any number of tags. */
import { $, $$, must } from './dom.ts';
import { getProgress, onProgress, recall, remember } from './storage.ts';

export function startProblemList(root: HTMLElement) {
  const button = must<HTMLButtonElement>('.filter-button', root), menu = must('.menu', root), chips = must('.chips', root);
  const tagSwitch = must<HTMLInputElement>('.switch input', root), nothing = must('.nothing', root);
  const boxes = $$<HTMLInputElement>('.menu input', root), rows = $$('tbody tr', root);

  // The whole row opens the exercise, with the same keys as a real link (Ctrl for a new tab).
  rows.forEach((row) => row.addEventListener('click', (e) => {
    const link = must<HTMLAnchorElement>('a', row);
    if (link.contains(e.target as Node)) return;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }));
  }));

  const toggle = (on: boolean) => { menu.hidden = !on; button.setAttribute('aria-expanded', String(on)); };
  button.addEventListener('click', () => toggle(menu.hidden === true));
  document.addEventListener('pointerdown', (e) => { if (!must('.filter', root).contains(e.target as Node)) toggle(false); });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { toggle(false); button.focus(); } });

  const draw = () => {
    const picked = boxes.filter((b) => b.checked).map((b) => b.value);
    let shown = 0;
    rows.forEach((row) => {
      const tags = JSON.parse(row.dataset['tags']!) as string[];
      row.hidden = picked.length > 0 && !tags.some((t) => picked.includes(t));
      if (!row.hidden) shown++;
    });
    nothing.hidden = shown > 0;
    button.textContent = picked.length ? `Filter by tag (${picked.length})` : 'Filter by tag';
    chips.replaceChildren(...picked.map((tag) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = `${tag} ✕`;
      chip.setAttribute('aria-label', `Remove ${tag}`);
      chip.addEventListener('click', () => { boxes.find((b) => b.value === tag)!.checked = false; draw(); });
      return chip;
    }));
    if (picked.length) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'link';
      clear.textContent = 'Clear';
      clear.addEventListener('click', () => { boxes.forEach((b) => { b.checked = false; }); draw(); });
      chips.append(clear);
    }
  };
  menu.addEventListener('change', draw);
  boxes.forEach((b) => { b.checked = false; }); // browsers restore ticked boxes after a reload
  draw();

  const showTags = (on: boolean) => { tagSwitch.checked = on; $$('.tags', root).forEach((t) => { t.hidden = !on; }); };
  tagSwitch.addEventListener('change', () => { remember('show-tags', String(tagSwitch.checked)); showTags(tagSwitch.checked); });
  showTags(recall('show-tags') === 'true');

  const note = $('.visit-note', root);
  const drawStatus = () => {
    const progress = getProgress();
    let started = false;
    rows.forEach((row) => {
      const key = row.dataset['key']!, mark = must('.dot', row), text = must('.status-text', row);
      const result = progress.snippets[key], review = progress.modules[key];
      const [look, sign, words] = result === 'right' ? ['right', '✓', 'Correct'] : result === 'wrong' ? ['wrong', '✕', 'Wrong']
        : review?.submitted ? ['score', `${review.right}/${review.answers.length}`, 'right'] : review ? ['started', '', 'Started'] : ['', '', 'Not started'];
      mark.className = `dot ${look}`.trim();
      mark.textContent = sign!;
      text.textContent = words!;
      if (look) started = true;
    });
    if (note) note.hidden = !started;
  };
  onProgress(drawStatus);
  drawStatus();
}
