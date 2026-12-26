import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse } from '../src/lib/highlight.ts';
import { indexPython } from '../src/lib/python-symbols.ts';

/** "name@file" → the lines that use it, as "file:line". */
function uses(sources: Record<string, string>) {
  const files = Object.fromEntries(Object.entries(sources).map(([f, source]) => [f, { source, tree: parse(source, 'python') }]));
  const line = (file: string, at: number) => `${file}:${sources[file]!.slice(0, at).split('\n').length}`;
  const out: Record<string, string[]> = {};
  for (const d of indexPython(files).definitions) (out[`${d.name}@${line(d.file, d.from)}`] = d.uses.map((u) => line(u.file, u.from)));
  return out;
}

test('imports lead to the other file and are not listed as uses', () => {
  const found = uses({ 'db.py': 'client = connect()\n', 'app.py': 'from .db import client\n\ndef run():\n    return client.start()\n' });
  assert.deepEqual(found['client@db.py:1'], ['app.py:4']);
});
test('a parameter or local variable hides an outer name', () => {
  const found = uses({ 'a.py': 'seats = 1\ndef f(seats):\n    return seats\ndef g():\n    seats = 2\n    return seats\ndef h():\n    return seats\n' });
  assert.deepEqual(found['seats@a.py:1'], ['a.py:8']);
});
test('keyword arguments and dictionary keys are not uses', () => {
  const found = uses({ 'a.py': 'limit = 4\nf(limit=1)\nd = {"limit": 2}\ng(x=limit)\n' });
  assert.deepEqual(found['limit@a.py:1'], ['a.py:4']);
});
test('nested functions belong to their own outer function', () => {
  const found = uses({ 'a.py': 'def one():\n    def attempt(): pass\n    run(attempt)\ndef two():\n    def attempt(): pass\n    run(attempt)\n' });
  assert.deepEqual(found['attempt@a.py:2'], ['a.py:3']);
  assert.deepEqual(found['attempt@a.py:5'], ['a.py:6']);
});
test('a class field is linked only when one class has it', () => {
  const found = uses({ 'a.py': 'class A:\n    size: int = 1\n    name: str\nclass B:\n    name: str\nx.size\nx.name\n' });
  assert.deepEqual(found['size@a.py:2'], ['a.py:6']);
  assert.deepEqual(found['name@a.py:3'], []);
});
test('importing a name that does not exist is an error', () => {
  assert.throws(() => uses({ 'a.py': 'x = 1\n', 'b.py': 'from .a import y\n' }), /doesn't define it/);
});
test('importing a whole file leads to the names in it', () => {
  const found = uses({ 'pay.py': 'LIMIT = 3\ndef send(): pass\n', 'app.py': 'from . import pay\n\ndef run(other):\n    pay.send()\n    other.send()\n    return pay.LIMIT\n' });
  assert.deepEqual(found['send@pay.py:2'], ['app.py:4']);
  assert.deepEqual(found['LIMIT@pay.py:1'], ['app.py:6']);
  assert.throws(() => uses({ 'pay.py': 'x = 1\n', 'app.py': 'from . import pay\npay.y()\n' }), /doesn't define it/);
});
test('a call through a Protocol leads to it, and counts as a use of the classes that have the method', () => {
  const files = { 'a.py': 'class Limiter(Protocol):\n    def hit(self): ...\n\nclass Fixed:\n    def hit(self):\n        return 1\n\ndef run(limiter):\n    return limiter.hit()' };
  const { definitions } = indexPython(Object.fromEntries(Object.entries(files).map(([n, source]) => [n, { source, tree: parse(source, 'python') }])));
  const hits = definitions.filter((d) => d.name === 'hit');
  assert.deepEqual(hits.map((d) => d.uses.length), [1, 1]);
  assert.equal(hits[0]!.uses[0]!.definition, hits[0]);
  assert.ok(!hits.some((d) => d.ambiguous));
});
test('a call to a method that a subclass replaces leads to the parent class', () => {
  const found = uses({ 'a.py': 'class Provider:\n    def block(self):\n        return 1\n\nclass Fake(Provider):\n    def block(self):\n        return 2\n\ndef run(p):\n    return p.block()' });
  assert.deepEqual(found['block@a.py:2'], ['a.py:10']);
  assert.deepEqual(found['block@a.py:6'], ['a.py:10']);
});
