import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';
import type { Tree } from '@lezer/common';
import { LANGUAGES, type Language } from './languages.ts';

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A coloured stretch of source. `open` replaces the default opening tag, for clickable names. */
export interface Span { from: number; to: number; cls: string; open?: string }

/**
 * One class per colour of VS Code's default themes (Light+ and Dark+): c comment, s string, e escape, n number,
 * k keyword, r keyword that steers the program (if, return, await), t type, a annotation, f function, v variable,
 * o constant. The colours are in base.css.
 */
const highlighter = tagHighlighter([
  { tag: t.comment, class: 'c' },
  { tag: [t.string, t.special(t.string), t.character, t.regexp], class: 's' },
  { tag: t.escape, class: 'e' },
  { tag: t.number, class: 'n' },
  { tag: [t.keyword, t.modifier, t.bool, t.null, t.self, t.atom, t.operatorKeyword], class: 'k' },
  { tag: [t.typeName, t.className], class: 't' },
  { tag: [t.annotation, t.meta], class: 'a' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'f' },
  { tag: [t.variableName, t.propertyName], class: 'v' },
]);

/** Where VS Code's grammars differ from our parsers. First keywords, then names that are plain variables to the parser. */
const words = (list: string, cls: string) => list.split(' ').map((w) => [w, cls] as const);
const STEERING = 'if else for while break continue return try finally throw case default do switch catch yield';
const KEYWORDS: Record<Language, Map<string, string>> = {
  python: new Map([...words(`${STEERING} elif except raise with pass assert await match from import as del`, 'r')]),
  java: new Map([...words(`${STEERING} new assert`, 'r'), ...words('void', 't')]),
  typescript: new Map([...words(`${STEERING} await import export from as satisfies`, 'r'), ...words('void', 't')]),
};
const NAMES: Record<Language, Map<string, string>> = {
  python: new Map([...words('self cls', 'k'), ...words('int str bool float bytes dict list set tuple', 't')]),
  java: new Map(),
  typescript: new Map(words('undefined constructor', 'k')),
};

export const parse = (source: string, language: Language): Tree => LANGUAGES[language].parser.parse(source);

/** The first place the parser could not make sense of, as a line number, or 0 when the source is well formed. */
export function syntaxErrorLine(tree: Tree, source: string): number {
  let at = -1;
  tree.iterate({ enter: (node) => { if (node.type.isError && at < 0) at = node.from; } });
  return at < 0 ? 0 : source.slice(0, at).split('\n').length;
}

export function colourSpans(tree: Tree, source: string, language: Language): Span[] {
  const spans: Span[] = [];
  let last = 0;
  // Names like SeatUnavailable and MAX_SEATS are plain variables to the parser. Readers expect the colour of a type or a constant.
  const colour = (word: string, cls: string, next: string) => {
    if (cls === 'k') return KEYWORDS[language].get(word) ?? cls;
    if (cls !== 'v' && cls !== 'f') return cls;
    return NAMES[language].get(word) ?? (/^[A-Z]\w*[a-z]/.test(word) ? 't' : next === '(' ? 'f' : /^[A-Z][A-Z\d_]+$/.test(word) ? 'o' : cls);
  };
  // What the parser leaves without a colour: a few type names, and Java's "record".
  const missed = language === 'java' ? /\b(?:[A-Z]\w*[a-z]\w*|record(?=\s*$))\b/g : /\b[A-Z]\w*[a-z]\w*\b/g;
  const rest = (from: number, to: number) => {
    for (const m of source.slice(from, to).matchAll(missed)) {
      spans.push({ from: from + m.index, to: from + m.index + m[0].length, cls: m[0] === 'record' ? 'k' : 't' });
    }
  };
  highlightTree(tree, highlighter, (from, to, cls) => {
    rest(last, from);
    spans.push({ from, to, cls: colour(source.slice(from, to), cls.split(' ')[0]!, source[to] ?? '') });
    last = to;
  });
  rest(last, source.length);
  return spans;
}

/** Paints sorted, non-overlapping spans and returns one HTML string per line. Spans never cross a line in the output. */
export function paintLines(source: string, spans: Span[]): string[] {
  const lines: string[] = [];
  let line = '';
  const put = (text: string, span?: Span) => {
    text.split('\n').forEach((part, i) => {
      if (i) { lines.push(line); line = ''; }
      if (!part) return;
      line += span ? `${span.open ?? `<i class="${span.cls}">`}${escapeHtml(part)}</${span.open ? 'span' : 'i'}>` : escapeHtml(part);
    });
  };
  let at = 0;
  for (const span of spans) {
    if (span.from < at) continue;
    put(source.slice(at, span.from));
    put(source.slice(span.from, span.to), span);
    at = span.to;
  }
  put(source.slice(at));
  return [...lines, line];
}

/** Colours a piece of code for display, without links. */
export function highlight(source: string, language: Language): string[] {
  return paintLines(source, colourSpans(parse(source, language), source, language));
}
