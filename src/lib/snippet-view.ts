import { colourSpans, paintLines, parse, syntaxErrorLine } from './highlight.ts';
import { LANGUAGES, type Language } from './languages.ts';

/** Snippets must be readable without scrolling sideways, on a phone too. */
export const MAX_LINE = 56;

export interface SnippetLine { sign: '' | ' ' | '+' | '-'; html: string }

/** Java has no code outside a class, so snippets are parsed inside one that readers never see. */
const WRAP: Partial<Record<Language, [string, string]>> = { java: ['class Snippet {\n', '\n}'] };

function paint(title: string, source: string, language: Language): string[] {
  const [before, after] = WRAP[language] ?? ['', ''];
  const whole = before + source + after;
  const tree = parse(whole, language);
  const bad = syntaxErrorLine(tree, whole);
  if (bad) throw new Error(`${title}: line ${bad - (before ? 1 : 0)} is not valid ${LANGUAGES[language].label}`);
  const lines = paintLines(whole, colourSpans(tree, whole, language));
  return before ? lines.slice(1, -1) : lines;
}

/** In a change, every line starts with + (added), - (removed) or a space (unchanged), like a diff. */
export function buildSnippet(title: string, source: string, language: Language, isChange: boolean): SnippetLine[] {
  const raw = source.replace(/\n+$/, '').split('\n');
  raw.forEach((line, i) => {
    const length = line.length - (isChange ? 1 : 0);
    if (length > MAX_LINE) throw new Error(`${title} (${language}), line ${i + 1}: ${length} characters, the limit is ${MAX_LINE}`);
    if (isChange && line && !/^[ +-]/.test(line)) throw new Error(`${title} (${language}), line ${i + 1}: start the line with +, - or a space`);
  });
  if (!isChange) return paint(title, raw.join('\n'), language).map((html) => ({ sign: '', html }));

  // Both versions must be valid code, so each is parsed on its own and the lines are put back in order.
  const lines = raw.map((line) => ({ sign: (line[0] ?? ' ') as ' ' | '+' | '-', text: line.slice(1) }));
  const version = (skip: '+' | '-') => paint(title, lines.filter((l) => l.sign !== skip).map((l) => l.text).join('\n'), language);
  const [before, after] = [version('+'), version('-')];
  return lines.map(({ sign }) => {
    const removed = sign !== '+' ? before.shift()! : '';
    const kept = sign !== '-' ? after.shift()! : '';
    return { sign, html: sign === '-' ? removed : kept };
  });
}
