/**
 * Marks name the places in a module's code that lessons, claims and deep dives talk about.
 * Text says {ref:read-hold}; the page shows confirm.py:18, or ConfirmService.java:11 in Java.
 *
 * marks.json, one per language, maps each name to [file, first line, last line?]. Lines are given
 * by how they start, never by number, so editing the code moves every reference with it:
 *
 *   "read-hold":    ["confirm.py", "hold = holds.find_one("]
 *   "check-active": ["confirm.py", "if hold is None", "raise HoldNotActive"]
 *
 * - The first line must match exactly one line of the file. When it can't be unique, say what comes
 *   before it: "if hold is None >> raise HoldNotActive" is the first such line after that one.
 * - The last line is the first match at or after the first line. "@other-mark" means where that mark ends.
 */
export type MarkSource = Record<string, [file: string, first: string, last?: string]>;
export type Mark = [file: string, from: number, to: number];

export function resolveMarks(source: MarkSource, files: Record<string, string>): Record<string, Mark> {
  const done: Record<string, Mark> = {};

  const resolve = (name: string, trail: string[]): Mark => {
    if (done[name]) return done[name];
    const fail = (why: string): never => { throw new Error(`Mark "${name}": ${why}`); };
    if (trail.includes(name)) fail(`it refers to itself through ${trail.join(', ')}`);
    const entry = source[name] ?? fail('it does not exist');
    const [file, first, last] = entry;
    const lines = (files[file] ?? fail(`there is no file ${file}`)).split('\n').map((l) => l.trim());
    const next = (text: string, start: number) => {
      const i = lines.findIndex((l, n) => n >= start && l.startsWith(text));
      return i < 0 ? fail(`no line of ${file} starts with ${text}`) : i;
    };

    const steps = first.split(' >> ');
    const count = lines.filter((l) => l.startsWith(steps[0]!)).length;
    if (count !== 1) fail(`${count} lines of ${file} start with ${steps[0]}, expected exactly one`);
    const from = steps.slice(1).reduce((at, step) => next(step, at + 1), next(steps[0]!, 0));

    let to = from;
    if (last?.startsWith('@')) {
      const other = resolve(last.slice(1), [...trail, name]);
      if (other[0] !== file || other[2] - 1 < from) fail(`it can't end where ${last} ends`);
      to = other[2] - 1;
    } else if (last) to = next(last, from);
    return (done[name] = [file, from + 1, to + 1]);
  };

  for (const name of Object.keys(source)) resolve(name, []);
  return done;
}

export const lineRange = ([, from, to]: Mark) => (to > from ? `${from}–${to}` : `${from}`);

/** How a reference reads in the text: {ref:x} is confirm.py:18, {line:x} is "line 18", {n:x} is just 18. */
export const REFERENCE = /\{(ref|line|n):([\w-]+)\}/g;
export type ReferenceKind = 'ref' | 'line' | 'n';
export function referenceText(kind: ReferenceKind, mark: Mark): string {
  if (kind === 'ref') return `${mark[0]}:${lineRange(mark)}`;
  if (kind === 'line') return `${mark[2] > mark[1] ? 'lines' : 'line'} ${lineRange(mark)}`;
  return lineRange(mark);
}
