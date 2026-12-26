/** What a visitor has done. The same shape is kept in the browser and, for people with an account, in Firestore. */
export interface ReviewProgress {
  answers: (boolean | null)[];
  explanations: string[];
  submitted: boolean;
  right: number;
  /** Time spent on the review so far. Reviews from before the clock existed don't have it. */
  seconds?: number;
  /** The time ran out and the visitor chose to go on. */
  overtime?: boolean;
}
export interface Progress {
  /** Completed lessons, by slug. */
  lessons: Record<string, true>;
  /** Last result of each snippet, by ID. */
  snippets: Record<string, 'right' | 'wrong'>;
  /** Answers so far and the last result of each module review, by ID. */
  modules: Record<string, ReviewProgress>;
}

const PARTS = ['lessons', 'snippets', 'modules'] as const;
type Entries = Record<(typeof PARTS)[number], Record<string, unknown>>;

/** Progress from storage or the database. Missing parts are empty, and the first version of the site kept lessons in a list. */
export function toProgress(value: unknown): Progress {
  const { lessons = {}, snippets = {}, modules = {} } = (value ?? {}) as Partial<Progress>;
  return { lessons: Array.isArray(lessons) ? Object.fromEntries((lessons as string[]).map((l) => [l, true as const])) : { ...lessons }, snippets: { ...snippets }, modules: { ...modules } };
}

/** The entries that differ, as "part/key", such as "snippets/3". */
export function changedEntries(before: Progress, after: Progress): string[] {
  return PARTS.flatMap((part) => {
    const [a, b] = [(before as unknown as Entries)[part], (after as unknown as Entries)[part]];
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${part}/${k}`);
  });
}

/** Calls back with each entry's value, or undefined when it was removed. */
export function eachEntry(progress: Progress, entries: string[], visit: (part: keyof Progress, key: string, value: unknown) => void) {
  for (const entry of entries) {
    const [part, key] = entry.split('/') as [keyof Progress, string];
    visit(part, key, (progress as unknown as Entries)[part][key]);
  }
}

/** `base`, with the given entries taken from `newer`. */
export function withEntries(base: Progress, newer: Progress, entries: string[]): Progress {
  const result = toProgress(base);
  eachEntry(newer, entries, (part, key, value) => {
    if (value === undefined) delete result[part][key];
    else (result as unknown as Entries)[part][key] = value;
  });
  return result;
}

/** Signing up adds what was done during this visit. An unfinished review never replaces a submitted one. */
export function addVisit(saved: Progress, visit: Progress): Progress {
  const entries = changedEntries(toProgress(null), visit)
    .filter((e) => { const key = e.split('/')[1]!; return !e.startsWith('modules/') || visit.modules[key]!.submitted || !saved.modules[key]?.submitted; });
  return withEntries(saved, visit, entries);
}
