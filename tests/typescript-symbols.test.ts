import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexTypeScript } from '../src/lib/typescript-symbols.ts';

/** "name@file:line" → the lines that use it, as "file:line". */
function uses(sources: Record<string, string>) {
  const line = (file: string, at: number) => `${file}:${sources[file]!.slice(0, at).split('\n').length}`;
  const files = Object.fromEntries(Object.entries(sources).map(([f, source]) => [f, { source }]));
  return Object.fromEntries(indexTypeScript(files).definitions.map((d) => [`${d.name}@${line(d.file, d.from)}`, d.uses.map((u) => line(u.file, u.from))]));
}

test('imports lead to the other file and are not listed as uses', () => {
  const found = uses({ 'db.ts': 'export const db = connect();\n', 'app.ts': "import { db as store } from './db';\n\nstore.start();\n" });
  assert.deepEqual(found['db@db.ts:1'], ['app.ts:3']);
});
test('a local variable or parameter hides an outer name', () => {
  const found = uses({ 'a.ts': 'const limit = 1;\nfunction f(limit: number) {\n  return limit;\n}\nfunction g() {\n  return limit;\n}\n' });
  assert.deepEqual(found['limit@a.ts:1'], ['a.ts:6']);
});
test('shorthand properties are uses, object keys are not', () => {
  const found = uses({ 'a.ts': 'const limit = 1;\nsend({ limit });\nsend({ limit: 2 });\n' });
  assert.deepEqual(found['limit@a.ts:1'], ['a.ts:2']);
});
test('fields and constructor properties are followed through their type', () => {
  const found = uses({ 'a.ts': 'class Store {\n  get() {}\n}\nclass Other {\n  get() {}\n}\nclass App {\n  constructor(private readonly store: Store) {}\n  run() {\n    this.store.get();\n  }\n}\n' });
  assert.deepEqual(found['get@a.ts:2'], ['a.ts:10']);
  assert.deepEqual(found['get@a.ts:5'], []);
  assert.deepEqual(found['store@a.ts:8'], ['a.ts:10']);
});
test('a call through an interface is listed on the classes that implement it', () => {
  const found = uses({ 'a.ts': 'interface Limiter {\n  hit(): void;\n}\nclass Fixed implements Limiter {\n  hit() {}\n}\nfunction run(limiter: Limiter) {\n  limiter.hit();\n}\n' });
  assert.deepEqual(found['hit@a.ts:2'], ['a.ts:8']);
  assert.deepEqual(found['hit@a.ts:5'], ['a.ts:8']);
});
test('importing a file that is not in the module is an error', () => {
  assert.throws(() => uses({ 'a.ts': "import { x } from './missing';\nx();\n" }), /isn't in the module/);
});
test('the parameter of a callback is followed when only one type has the name', () => {
  const found = uses({ 'a.ts': 'interface Gateway {\n  send(): void;\n}\nclass Http implements Gateway {\n  send() {}\n}\nfunction all(gateways: Gateway[]) {\n  gateways.map((g) => g.send());\n}\n' });
  assert.deepEqual(found['send@a.ts:2'], ['a.ts:8']);
  assert.deepEqual(found['send@a.ts:5'], ['a.ts:8']);
});
test('unpacking an object reads its fields', () => {
  const found = uses({ 'a.ts': 'interface Services {\n  store: string;\n  bank: string;\n}\nfunction pay(services: Services) {\n  const { store } = services;\n  return store;\n}\n' });
  assert.deepEqual(found['store@a.ts:2'], ['a.ts:6']);
  assert.deepEqual(found['bank@a.ts:3'], []);
});
