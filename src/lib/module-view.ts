import { colourSpans, paintLines, parse, syntaxErrorLine } from './highlight.ts';
import { indexJava } from './java-symbols.ts';
import { LANGUAGES, type Language } from './languages.ts';
import { resolveMarks, type Mark, type MarkSource } from './marks.ts';
import { indexPython } from './python-symbols.ts';
import type { Definition } from './symbols.ts';
import { indexTypeScript } from './typescript-symbols.ts';

/** What the code panel needs to show one language version of a module. */
export interface CodeView {
  label: string;
  /** Lines of ready-made HTML. Clickable names carry data-d, the index of their definition. */
  files: { name: string; lines: string[] }[];
  definitions: { name: string; file: string; line: number; /** What to say when no use is listed. */ note: string; uses: { file: string; line: number; text: string }[] }[];
  marks: Record<string, Mark>;
}
export type ModuleCode = Partial<Record<Language, CodeView>>;

/** Finds the definitions and uses of names in each language. */
const INDEXERS: Record<Language, typeof indexPython> = { python: indexPython, java: indexJava, typescript: indexTypeScript };

/** Why a definition has no uses to show. A field that is only filled in or saved whole still matters, so it isn't "unused". */
const noUses = (d: Definition, note = '') => d.ambiguous ? `Several types here have a field called ${d.name}, so its uses aren't listed.`
  : d.kind === 'value' ? `Nothing in this module reads it by name. ${note}`.trim() : `Nothing in this module uses it. ${note}`.trim();

/** `notes` explains definitions that nothing in the module calls, such as a route the web framework calls. */
export function buildCodeView(language: Language, sources: Record<string, string>, markSource: MarkSource, notes: Record<string, string>): CodeView {
  const files: Record<string, { source: string; tree: ReturnType<typeof parse> }> = {};
  for (const [name, source] of Object.entries(sources)) {
    const tree = parse(source, language);
    const bad = syntaxErrorLine(tree, source);
    if (bad) throw new Error(`${name}:${bad} is not valid ${LANGUAGES[language].label}`);
    files[name] = { source, tree };
  }

  const { definitions, references } = INDEXERS[language](files);
  const lineAt = (file: string, position: number) => files[file]!.source.slice(0, position).split('\n').length;
  const lineText = (file: string, line: number) => files[file]!.source.split('\n')[line - 1]!.trim();
  const ids = new Map(definitions.map((d, i) => [d, i]));
  const unknown = Object.keys(notes).filter((n) => !definitions.some((d) => d.name === n));
  if (unknown.length) throw new Error(`The module has notes about names it doesn't define: ${unknown.join(', ')}`);

  return {
    label: LANGUAGES[language].label,
    files: Object.entries(files).map(([name, { source, tree }]) => {
      const spans = colourSpans(tree, source, language);
      const colourAt = (from: number) => spans.find((s) => s.from <= from && from < s.to)?.cls ?? 'v';
      const link = (from: number, length: number, id: number, isDefinition: boolean) => ({
        from, to: from + length, cls: 'y',
        open: `<span class="y ${colourAt(from)}${isDefinition ? ' def' : ''}" role="button" tabindex="0" data-d="${id}">`,
      });
      const links = [
        ...definitions.filter((d) => d.file === name).map((d) => link(d.from, d.name.length, ids.get(d)!, true)),
        ...references.filter((r) => r.file === name).map((r) => link(r.from, r.to - r.from, ids.get(r.definition)!, false)),
      ];
      const taken = (from: number, to: number) => links.some((l) => l.from < to && from < l.to);
      const colours = spans.filter((s) => !taken(s.from, s.to));
      return { name, lines: paintLines(source, [...links, ...colours].sort((a, b) => a.from - b.from)) };
    }),
    definitions: definitions.map((d) => {
      const uses = new Map<string, { file: string; line: number; text: string }>();
      for (const u of d.uses) {
        const line = lineAt(u.file, u.from);
        uses.set(`${u.file}:${line}`, { file: u.file, line, text: lineText(u.file, line) });
      }
      return { name: d.name, file: d.file, line: lineAt(d.file, d.from), note: noUses(d, notes[d.name]), uses: [...uses.values()] };
    }),
    marks: resolveMarks(markSource, sources),
  };
}

/** Text is shared between languages, so every version of a module must define the same marks. */
export function checkSameMarks(module: string, code: ModuleCode) {
  const versions = Object.values(code);
  const all = new Set(versions.flatMap((v) => Object.keys(v.marks)));
  for (const v of versions) {
    const missing = [...all].filter((m) => !(m in v.marks));
    if (missing.length) throw new Error(`${module}: the ${v.label} version is missing the marks ${missing.join(', ')}`);
  }
}

