/** Search in every file of the code panel, like "Search" in VS Code: plain text, upper and lower case are the same. */
import type { CodeView } from '../lib/module-view.ts';
import { $$, must } from './dom.ts';

const MOST = 300;

/** The files hold ready-made HTML, so their text is read back once per language version. */
const texts = new WeakMap<CodeView, { name: string; lines: string[] }[]>();
function textOf(view: CodeView) {
  let files = texts.get(view);
  if (!files) {
    const reader = document.createElement('template');
    const text = (html: string) => { reader.innerHTML = html; return reader.content.textContent ?? ''; };
    files = view.files.map((f) => ({ name: f.name, lines: f.lines.map(text) }));
    texts.set(view, files);
  }
  return files;
}

interface Search { view: () => CodeView; go: (file: string, line: number) => void }

export function startSearch(panel: HTMLElement, { view, go }: Search) {
  const box = must<HTMLInputElement>('.search', panel), found = must('.found', panel), files = must('.files', panel), body = must('.code', panel);
  const wanted = () => box.value.trim().toLowerCase();

  /** Marks every match in the open file. The browser paints them, so the page itself doesn't change. */
  function paint() {
    if (!('highlights' in CSS)) return;
    const query = wanted(), ranges: Range[] = [];
    for (const line of query ? $$('.line > span', body) : []) {
      const text = line.textContent.toLowerCase();
      for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) ranges.push(rangeIn(line, at, at + query.length));
    }
    CSS.highlights.set('found', new Highlight(...ranges));
  }

  function draw() {
    const query = wanted();
    found.hidden = !query;
    files.hidden = !!query;
    found.replaceChildren();
    paint();
    if (!query) return;
    let total = 0;
    const rows: HTMLElement[] = [];
    for (const { name, lines } of textOf(view())) {
      const hits = lines.flatMap((text, i) => (text.toLowerCase().includes(query) ? [{ text, line: i + 1 }] : []));
      if (!hits.length) continue;
      if (total < MOST) {
        const title = document.createElement('p');
        title.textContent = name;
        rows.push(title, ...hits.slice(0, MOST - total).map((h) => row(name, h.line, h.text, query)));
      }
      total += hits.length;
    }
    const count = document.createElement('p');
    count.className = 'count';
    count.textContent = total ? `${total} ${total === 1 ? 'line' : 'lines'} found` : 'Nothing found';
    found.append(count, ...rows);
  }

  function row(file: string, line: number, text: string, query: string) {
    const button = document.createElement('button'), number = document.createElement('b'), code = document.createElement('span'), mark = document.createElement('mark');
    const at = text.toLowerCase().indexOf(query), before = text.slice(0, at).trimStart();
    button.type = 'button';
    button.title = text.trim();
    number.textContent = String(line);
    mark.textContent = text.slice(at, at + query.length);
    // Keep the match visible in a narrow column when it comes late in a long line.
    code.append(before.length > 14 ? `…${before.slice(-12)}` : before, mark, text.slice(at + query.length));
    button.append(number, code);
    button.addEventListener('click', () => go(file, line));
    return button;
  }

  box.addEventListener('input', draw);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && box.value) { e.stopPropagation(); box.value = ''; draw(); }
    if (e.key === 'Enter') { e.preventDefault(); found.querySelector('button')?.click(); }
  });
  // Up and down move through the results.
  panel.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step || found.hidden || !(e.target === box || found.contains(e.target as Node))) return;
    const rows = $$('button', found), next = rows.indexOf(e.target as HTMLElement) + step;
    e.preventDefault();
    if (next < 0) box.focus(); else rows[next]?.focus();
  });
  return { draw, paint, focus: () => { box.focus(); box.select(); } };
}

/** A range over characters `from` to `to` of a line, which is split over several coloured elements. */
function rangeIn(line: HTMLElement, from: number, to: number): Range {
  const range = document.createRange(), walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let start = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const end = start + node.length;
    if (from >= start && from < end) range.setStart(node, from - start);
    if (to > start && to <= end) { range.setEnd(node, to - start); break; }
    start = end;
  }
  return range;
}
