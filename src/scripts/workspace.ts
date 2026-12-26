/** The code panel beside a text: files, clickable names, and references from the text to lines of code. */
import type { ModuleCode, CodeView } from '../lib/module-view.ts';
import { referenceText, type ReferenceKind } from '../lib/marks.ts';
import { startSearch } from './code-search.ts';
import { $, $$, must } from './dom.ts';
import { onLanguage, showChosen } from './language.ts';
import { recall, remember } from './storage.ts';

interface Place { file: string; from: number; to: number }

const README = 'README';
const MIN_PANEL = 380, MIN_TEXT = 340, MIN_CODE = 480, CONTENTS = 260;

export function startWorkspace() {
  const root = $('.workspace');
  const data = $('#module-code');
  if (!root || !data) return;
  const review = root.classList.contains('review');

  const code = JSON.parse(data.textContent) as ModuleCode;
  let view = Object.values(code)[0]!;
  let place: Place | null = null;
  let activeRef = '';
  const back: Place[] = [], forward: Place[] = [];

  const panel = must('.panel'), files = must('.files'), body = must('.code'), status = must('.status');
  const opener = must('.opener'), backButton = must<HTMLButtonElement>('.go-back'), forwardButton = must<HTMLButtonElement>('.go-forward');
  const contents = $('.contents');
  const readme = must<HTMLTemplateElement>('#module-readme').innerHTML;
  const search = startSearch(panel, { view: () => view, go: (file, line) => go({ file, from: line, to: line }) });

  /** References show the line numbers of the chosen language. */
  const showLines = (root?: ParentNode) => $$('.ref', root).forEach((b) => { b.textContent = referenceText(b.dataset['kind'] as ReferenceKind, view.marks[b.dataset['ref']!]!); });

  /* ---- show a file, scrolled to the lines the text talks about ---- */
  function show(next: Place, message = '') {
    place = next;
    files.innerHTML = [README, ...view.files.map((f) => f.name)]
      .map((f) => `<button type="button" data-file="${f}" aria-current="${f === next.file}">${f}</button>`).join('');
    const file = view.files.find((f) => f.name === next.file);
    body.classList.toggle('document', !file);
    body.innerHTML = file
      ? `<div class="lines">${file.lines.map((html, i) => {
        const n = i + 1, hit = next.from > 0 && n >= next.from && n <= next.to;
        return `<div class="line${hit ? ' hit' : ''}" data-n="${n}"><u>${n}</u><span>${html || ' '}</span></div>`;
      }).join('')}</div>`
      : readme;
    if (!file) { showLines(body); showChosen(body); }
    search.paint();
    if (review) must('.panel header strong').textContent = next.file;
    status.textContent = message || (file ? 'Click a name to go to its definition. Click a definition to see where it is used.' : 'What this module does. Pick a file to read its code.');
    const first = next.from ? $(`[data-n="${next.from}"]`, body) : null;
    body.scrollLeft = 0;
    body.scrollTop = first ? Math.max(0, first.offsetTop - body.clientHeight / 3) : 0;
    $$('.ref').forEach((b) => b.classList.toggle('on', next.from > 0 && b.dataset['ref'] === activeRef));
    backButton.disabled = !back.length;
    forwardButton.disabled = !forward.length;
  }
  function go(next: Place, message = '') {
    if (place) { back.push(place); forward.length = 0; }
    show(next, message);
  }
  const wholeFile = (file: string): Place => ({ file, from: 0, to: 0 });
  const markPlace = (name: string): Place => { const [file, from, to] = view.marks[name]!; return { file, from, to }; };

  /* ---- open and close; the text reflows, so keep the paragraph being read where it was ---- */
  const article = must('.text');
  function keepReadingPlace(change: () => void) {
    const reading = $$('.text > *, .text > .prose > *').find((e) => !e.classList.contains('prose') && e.getBoundingClientRect().bottom > 80);
    const top = reading?.getBoundingClientRect().top ?? 0;
    change();
    if (reading && top < 80) scrollBy({ top: reading.getBoundingClientRect().top - top, behavior: 'instant' });
  }
  let contentsMadeRoom = false;
  const setContents = (on: boolean) => { if (contents) { root.classList.toggle('no-contents', !on); contentsMadeRoom = false; } };
  const contentsOpen = () => !!contents && contents.offsetParent !== null;
  function open() {
    if (root!.classList.contains('open') || (review && panel.offsetParent)) return; // a review shows the code all the time
    keepReadingPlace(() => {
      root!.classList.add('open');
      if (contentsOpen() && article.clientWidth < 520) { setContents(false); contentsMadeRoom = true; }
    });
  }
  function close() {
    keepReadingPlace(() => {
      root!.classList.remove('open');
      if (contentsMadeRoom) setContents(true);
    });
    $$('.ref.on').forEach((b) => b.classList.remove('on'));
    opener.focus({ preventScroll: true });
  }
  opener.addEventListener('click', () => { open(); show(place ?? wholeFile(README)); });
  must('.close-panel').addEventListener('click', close);
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape' && must('.close-panel').offsetParent) close(); });
  backButton.addEventListener('click', () => { const to = back.pop(); if (to) { forward.push(place!); show(to); } });
  forwardButton.addEventListener('click', () => { const to = forward.pop(); if (to) { back.push(place!); show(to); } });
  files.addEventListener('click', (e) => {
    const file = (e.target as HTMLElement).dataset['file'];
    if (file && file !== place?.file) go(wholeFile(file));
  });

  /* ---- references in the text. They can appear later, for example in an answer, so listen on the page ---- */
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const ref = target.closest<HTMLElement>('.ref');
    if (ref) { activeRef = ref.dataset['ref']!; open(); go(markPlace(activeRef)); return; }
    const link = target.closest<HTMLAnchorElement>('a[href$="#readme"]');
    if (link && link.pathname === root.dataset['module']) { e.preventDefault(); open(); go(wholeFile(README)); }
  });

  /* ---- a call leads to its definition; a definition lists where it is used ---- */
  function follow(name: HTMLElement) {
    const definition = view.definitions[Number(name.dataset['d'])]!;
    if (!name.classList.contains('def')) {
      go({ file: definition.file, from: definition.line, to: definition.line }, `${definition.name} is defined here, in ${definition.file} line ${definition.line}.`);
      return;
    }
    const line = name.closest('.line')!;
    const wasOpen = line.nextElementSibling?.classList.contains('uses');
    $$('.uses', body).forEach((u) => u.remove());
    if (wasOpen) return;
    const box = document.createElement('div');
    box.className = 'uses';
    const title = document.createElement('p'), count = definition.uses.length;
    title.textContent = count ? `Used in ${count} ${count === 1 ? 'place' : 'places'}` : definition.note;
    box.append(title);
    for (const use of definition.uses) {
      const button = document.createElement('button'), where = document.createElement('b'), text = document.createElement('span');
      button.type = 'button';
      where.textContent = `${use.file}:${use.line}`;
      text.textContent = use.text;
      button.append(where, text);
      button.addEventListener('click', () => go({ file: use.file, from: use.line, to: use.line }, `${definition.name} is used here, in ${use.file} line ${use.line}.`));
      box.append(button);
    }
    line.after(box);
  }
  body.addEventListener('click', (e) => { const name = (e.target as HTMLElement).closest<HTMLElement>('.y'); if (name) follow(name); });
  body.addEventListener('keydown', (e) => {
    const name = e.target as HTMLElement;
    if ((e.key === 'Enter' || e.key === ' ') && name.classList.contains('y')) { e.preventDefault(); follow(name); }
  });

  /* ---- drag the edge between the text and the code. Arrow keys work too, and a double-click resets it ---- */
  // What is on the right gets the width: the code, or the claims of a review.
  const grip = must('.grip');
  const right = review ? article : panel, property = review ? '--claims' : '--panel', key = review ? 'claims-width' : 'panel-width';
  const least = review ? MIN_TEXT : MIN_PANEL, other = review ? MIN_CODE : MIN_TEXT;
  const setWidth = (px: number) => {
    const room = root.clientWidth - other - (contentsOpen() ? CONTENTS : 0);
    const width = Math.round(Math.max(least, Math.min(room, px)));
    const apply = () => root.style.setProperty(property, `${width}px`);
    if (review) apply(); else keepReadingPlace(apply);
    remember(key, String(width));
  };
  grip.addEventListener('pointerdown', (e) => { grip.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); e.preventDefault(); });
  grip.addEventListener('pointermove', (e) => { if (grip.hasPointerCapture(e.pointerId)) setWidth(root.getBoundingClientRect().right - e.clientX); });
  const stop = () => document.body.classList.remove('resizing');
  grip.addEventListener('pointerup', stop);
  grip.addEventListener('pointercancel', stop);
  grip.addEventListener('dblclick', () => { root.style.removeProperty(property); remember(key, ''); });
  grip.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: 40, ArrowRight: -40 }[e.key];
    if (step) { e.preventDefault(); setWidth(right.offsetWidth + step); }
  });
  const savedWidth = Number(recall(key));
  if (savedWidth) root.style.setProperty(property, `min(${savedWidth}px, calc(100% - ${other}px))`);

  /* ---- the chosen language changes the files, and every reference in the text ---- */
  onLanguage((language) => {
    const next: CodeView | undefined = code[language as keyof ModuleCode];
    if (!next || next === view) return;
    view = next;
    back.length = forward.length = 0;
    showLines();
    search.draw();
    if (place) show(place.from && activeRef ? markPlace(activeRef) : place.file === README ? place : wholeFile(view.files[0]!.name));
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); opener.offsetParent && opener.click(); search.focus(); }
  });

  if (review) show(wholeFile(README));
  if (location.hash === '#readme') { open(); show(wholeFile(README)); }
  root.classList.add('ready');
}
