import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const tags = {
  technologies: z.array(z.string()).min(1),
  /** Hidden until the visitor asks or answers: they hint at the solution. Use the names of the lessons where possible. */
  concepts: z.array(z.string()).min(1),
};

const lessons = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/lessons' }),
  schema: z.object({
    summary: z.string(),
    /** The module whose code this lesson explains. */
    module: z.string().optional(),
    /** Exercises with this concept tag are listed at the end of the lesson. */
    concept: z.string().optional(),
    /** The same for a lesson about one technology, such as Redis. */
    technology: z.string().optional(),
    /** The languages of the lesson's code, when it doesn't come from a module. */
    languages: z.array(z.enum(['python', 'java', 'typescript'])).optional(),
  }),
});

const snippets = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/snippets' }),
  schema: z.object({
    id: z.number().int().positive(),
    title: z.string(),
    /** claim: is the statement about this code true? change: does this small PR reach the goal in the statement? */
    kind: z.enum(['claim', 'change']),
    ...tags,
    context: z.string(),
    statement: z.string(),
    /** claim: the statement is true. change: the PR should be approved. */
    answer: z.boolean(),
    why: z.string(),
    /** The concept a wrong answer reveals, in one or two sentences. */
    idea: z.string(),
    /** Where to read about it, as slug or slug#section. Lessons that aren't written yet are left out. */
    lessons: z.array(z.string()).min(1),
    code: z.partialRecord(z.enum(['python', 'java', 'typescript']), z.string()),
  }),
});

const modules = defineCollection({
  loader: glob({ pattern: '*/module.yaml', base: './src/content/modules', generateId: ({ entry }) => entry.split('/')[0]! }),
  schema: z.object({
    id: z.string().regex(/^M\d+$/),
    title: z.string(),
    summary: z.string(),
    ...tags,
    minutes: z.number(),
    /** The related lessons, listed at the top of the solution deep dive. */
    lessons: z.array(z.string()).min(1),
    /** Per language: what calls a definition that nothing in the module calls. */
    notes: z.partialRecord(z.enum(['python', 'java', 'typescript']), z.record(z.string(), z.string())).default({}),
    question: z.string(),
    claims: z.array(z.object({ answer: z.boolean(), claim: z.string(), evidence: z.string(), why: z.string() })).min(1),
  }),
});

export const collections = { lessons, snippets, modules };
