/** Loads the content and prepares it for the pages. Anything inconsistent throws, so a broken page never gets published. */
import { getCollection, type CollectionEntry } from 'astro:content';
import { ALL_LESSONS, lessonUrl, numbered } from './curriculum.ts';
import { LANGUAGE_IDS, LANGUAGES, type Language } from './languages.ts';
import { renderMarkdown } from './markdown.ts';
import type { Mark, MarkSource } from './marks.ts';
import { buildCodeView, checkSameMarks, type ModuleCode } from './module-view.ts';
import { buildSnippet, type SnippetLine } from './snippet-view.ts';

const raw = import.meta.glob<string>('../content/modules/*/**/*.{py,java,ts,md,json}', { query: '?raw', import: 'default', eager: true });

/** Everything the lists need to show a row. */
export interface Problem { key: string; number: string; title: string; href: string; type?: string; about?: string; /** Time limit of a module review. */ minutes?: number; /** The page that explains a module review's answers. */ solution?: string; technologies: string[]; concepts: string[] }

export type Snippet = Problem & Pick<CollectionEntry<'snippets'>['data'], 'kind' | 'context' | 'answer' | 'why' | 'idea'> & {
  statement: string;
  code: Partial<Record<Language, SnippetLine[]>>;
  lessons: { href: string; title: string }[];
};
export interface Module extends Problem {
  slug: string;
  minutes: number;
  question: string;
  claims: { answer: boolean; claim: string; evidence: string; why: string }[];
  readme: string;
  code: ModuleCode;
  languages: Language[];
  marks: Partial<Record<Language, Record<string, Mark>>>;
  /** The related lessons that are published, in reading order. */
  lessons: { href: string; title: string }[];
  deepDive?: string;
}

const once = <T>(load: () => Promise<T>) => { let value: Promise<T> | undefined; return () => (value ??= load()); };

export const getLessons = once(async () => {
  const lessons = await getCollection('lessons');
  const unknown = lessons.find((l) => !ALL_LESSONS.some((p) => p.slug === l.id));
  if (unknown) throw new Error(`The lesson ${unknown.id} is missing from src/lib/curriculum.ts`);
  return new Map(lessons.map((l) => [l.id, l]));
});

/**
 * Links between pages are written as lesson:slug, module:slug, readme:slug, deep-dive:slug or snippet:slug, with an
 * optional #section. A planned page that isn't written yet gives null, and the text stays without a link.
 */
export const getLinker = once(async () => {
  const lessons = await getLessons();
  const snippets = new Set((await getCollection('snippets')).map((s) => s.id));
  const modules = new Set((await getCollection('modules')).map((m) => m.id));
  return (target: string): string | null => {
    const m = /^(lesson|module|readme|deep-dive|snippet):([\w-]+)(#[\w-]+)?$/.exec(target);
    if (!m) return target;
    const [, kind, slug = '', section = ''] = m;
    if (kind === 'lesson') {
      if (!ALL_LESSONS.some((l) => l.slug === slug)) throw new Error(`There is no lesson called ${slug}`);
      return lessons.has(slug) ? lessonUrl(slug) + section : null;
    }
    if (kind === 'snippet') return snippets.has(slug) ? `/snippets/${slug}/` : null;
    if (!modules.has(slug)) return null;
    if (kind === 'readme') return `/modules/${slug}/#readme`;
    return kind === 'module' ? `/modules/${slug}/${section}` : `/modules/${slug}/deep-dive/${section}`;
  };
});

function uniqueIds(problems: { number: string; title: string }[]) {
  const seen = new Map<string, string>();
  for (const p of problems) {
    if (seen.has(p.number)) throw new Error(`"${p.title}" and "${seen.get(p.number)}" have the same ID, ${p.number}`);
    seen.set(p.number, p.title);
  }
}

export const getSnippets = once(async (): Promise<Snippet[]> => {
  const link = await getLinker();
  const snippets = (await getCollection('snippets')).map(({ id: slug, data }) => {
    const code: Snippet['code'] = {};
    for (const id of LANGUAGE_IDS) if (data.code[id]) code[id] = buildSnippet(data.title, data.code[id], id, data.kind === 'change');
    return {
      ...data, code, key: String(data.id), number: String(data.id), href: `/snippets/${slug}/`,
      type: data.kind === 'change' ? 'PR change' : 'Claim',
      context: renderMarkdown(data.context, { link }).html, statement: renderMarkdown(data.statement, { link }).html, why: renderMarkdown(data.why, { link }).html, idea: renderMarkdown(data.idea, { link }).html,
      lessons: data.lessons.flatMap((target) => {
        const href = link(`lesson:${target}`);
        return href ? [{ href, title: ALL_LESSONS.find((l) => l.slug === target.split('#')[0])!.title }] : [];
      }),
    };
  });
  uniqueIds(snippets);
  return snippets.sort((a, b) => +a.number - +b.number);
});

export const getModules = once(async (): Promise<Module[]> => {
  const link = await getLinker();
  const modules = (await getCollection('modules')).map(({ id: slug, data }) => {
    const base = `../content/modules/${slug}/`;
    const need = (file: string) => raw[base + file] ?? (() => { throw new Error(`${data.title} needs ${file}`); })();
    const code: ModuleCode = {};
    for (const id of LANGUAGE_IDS) {
      const folder = `${base}${id}/`;
      const sources = Object.fromEntries(Object.entries(raw)
        .filter(([path]) => path.startsWith(folder) && path.endsWith(LANGUAGES[id].extension))
        .map(([path, source]) => [path.slice(folder.length), source.replace(/\r/g, '').trimEnd()]));
      if (Object.keys(sources).length) code[id] = buildCodeView(id, sources, JSON.parse(need(`${id}/marks.json`)) as MarkSource, data.notes[id] ?? {});
    }
    const languages = Object.keys(code) as Language[];
    if (!languages.length) throw new Error(`${data.title} has no code`);
    checkSameMarks(data.title, code);
    const marks = Object.fromEntries(languages.map((id) => [id, code[id]!.marks]));
    const text = (source: string) => renderMarkdown(source, { link, marks, languages }).html;
    const deepDive = raw[`${base}deep-dive.md`];
    data.lessons.forEach((l) => link(`lesson:${l}`)); // stops the build at a lesson that doesn't exist
    const lessons = ALL_LESSONS.filter((l) => data.lessons.includes(l.slug) && link(`lesson:${l.slug}`)).map((l) => ({ href: lessonUrl(l.slug), title: numbered(l) }));
    return {
      slug, key: data.id, number: data.id, title: data.title, about: data.summary, href: `/modules/${slug}/`,
      technologies: data.technologies, concepts: data.concepts, minutes: data.minutes, question: text(data.question),
      claims: data.claims.map((c) => ({ answer: c.answer, claim: text(c.claim), evidence: text(c.evidence), why: text(c.why) })),
      readme: text(need('readme.md')), code, languages, marks, lessons, ...(deepDive && { deepDive, solution: `/modules/${slug}/deep-dive/` }),
    };
  });
  uniqueIds(modules);
  return modules.sort((a, b) => +a.number.slice(1) - +b.number.slice(1));
});

export async function getModule(slug: string): Promise<Module> {
  const found = (await getModules()).find((m) => m.slug === slug);
  if (!found) throw new Error(`There is no module called ${slug}`);
  return found;
}

export const fullTitle = (p: Problem) => `${p.number}. ${p.title}`;
