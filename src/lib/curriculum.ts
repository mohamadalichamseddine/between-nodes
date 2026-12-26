/**
 * Every lesson, in reading order, including the ones still to be written.
 * A lesson is published once src/content/lessons/<slug>.md exists; until then its links show as plain text.
 */
export interface LessonPlan { slug: string; title: string; chapter?: number }

export const INTRODUCTION: LessonPlan = { slug: 'introduction', title: 'Introduction' };
export const CURRICULUM: { group: string; lessons: LessonPlan[] }[] = [
  {
    group: 'Concepts',
    lessons: [
      { slug: 'atomicity', title: 'Atomicity', chapter: 1 },
      { slug: 'distributed-locks', title: 'Distributed locks', chapter: 2 },
      { slug: 'timeouts', title: 'Timeouts', chapter: 3 },
      { slug: 'idempotency-and-retries', title: 'Idempotency and retries', chapter: 4 },
      { slug: 'transaction-isolation', title: 'Transaction isolation', chapter: 5 },
    ],
  },
  { group: 'Databases', lessons: [{ slug: 'mongodb', title: 'MongoDB' }, { slug: 'redis', title: 'Redis' }] },
];

export const ALL_LESSONS = [INTRODUCTION, ...CURRICULUM.flatMap((g) => g.lessons)];
export const lessonUrl = (slug: string) => (slug === INTRODUCTION.slug ? '/lessons/' : `/lessons/${slug}/`);
export const numbered = (l: LessonPlan) => (l.chapter ? `${l.chapter}. ${l.title}` : l.title);
