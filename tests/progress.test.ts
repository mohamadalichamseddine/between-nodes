import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addVisit, changedEntries, toProgress, withEntries, type Progress, type ReviewProgress } from '../src/lib/progress.ts';

const review = (submitted: boolean, right = 0): ReviewProgress => ({ answers: [true, null], explanations: ['a', ''], submitted, right });
const progress = (part: Partial<Progress>): Progress => ({ ...toProgress(null), ...part });

test('reads missing, broken and first-version progress', () => {
  assert.deepEqual(toProgress(undefined), { lessons: {}, snippets: {}, modules: {} });
  assert.deepEqual(toProgress({ lessons: ['redis', 'mongodb'], snippets: { 1: 'right' } }), { lessons: { redis: true, mongodb: true }, snippets: { 1: 'right' }, modules: {} });
});

test('lists added, changed and removed entries', () => {
  const before = progress({ lessons: { redis: true }, snippets: { 1: 'wrong', 2: 'right' } });
  const after = progress({ snippets: { 1: 'right', 2: 'right' }, modules: { M1: review(false) } });
  assert.deepEqual(changedEntries(before, after).sort(), ['lessons/redis', 'modules/M1', 'snippets/1']);
  assert.deepEqual(changedEntries(after, structuredClone(after)), []);
});

test('takes only the given entries, removals included', () => {
  const saved = progress({ lessons: { redis: true, mongodb: true }, snippets: { 5: 'right' } });
  const mine = progress({ lessons: { mongodb: true }, snippets: { 1: 'wrong' } });
  assert.deepEqual(withEntries(saved, mine, ['lessons/redis', 'snippets/1']), progress({ lessons: { mongodb: true }, snippets: { 5: 'right', 1: 'wrong' } }));
  assert.deepEqual(saved.lessons, { redis: true, mongodb: true }, 'the original is unchanged');
});

test('signing up keeps what was saved and adds the visit', () => {
  const saved = progress({ lessons: { redis: true }, snippets: { 1: 'wrong' }, modules: { M1: review(true, 7), M2: review(false) } });
  const visit = progress({ lessons: { mongodb: true }, snippets: { 1: 'right' }, modules: { M1: review(false), M2: review(true, 5), M3: review(false) } });
  assert.deepEqual(addVisit(saved, visit), progress({ lessons: { redis: true, mongodb: true }, snippets: { 1: 'right' }, modules: { M1: review(true, 7), M2: review(true, 5), M3: review(false) } }));
});
