import assert from 'node:assert/strict';
import { test } from 'node:test';
import { referenceText, resolveMarks } from '../src/lib/marks.ts';

const files = { 'a.py': ['x = 1', 'if x:', '    stop()', 'if y:', '    stop()', 'done(', '    x,', ')'].join('\n') };

test('a mark follows its line when the code moves', () => {
  const source = { first: ['a.py', 'if y'] as [string, string] };
  assert.deepEqual(resolveMarks(source, files)['first'], ['a.py', 4, 4]);
  assert.deepEqual(resolveMarks(source, { 'a.py': `# new line\n${files['a.py']}` })['first'], ['a.py', 5, 5]);
});
test('ranges end at the first match, or where another mark ends', () => {
  const marks = resolveMarks({ call: ['a.py', 'done(', ')'], all: ['a.py', 'x = 1', '@call'], second: ['a.py', 'if y >> stop'] }, files);
  assert.deepEqual(marks['call'], ['a.py', 6, 8]);
  assert.deepEqual(marks['all'], ['a.py', 1, 8]);
  assert.deepEqual(marks['second'], ['a.py', 5, 5]);
});
test('a mark that no longer fits the code is an error', () => {
  assert.throws(() => resolveMarks({ gone: ['a.py', 'missing('] }, files), /0 lines/);
  assert.throws(() => resolveMarks({ twice: ['a.py', 'stop()'] }, files), /2 lines/);
  assert.throws(() => resolveMarks({ a: ['a.py', 'x = 1', '@b'], b: ['a.py', 'if x', '@a'] }, files), /refers to itself/);
});
test('references read naturally', () => {
  assert.equal(referenceText('ref', ['a.py', 3, 3]), 'a.py:3');
  assert.equal(referenceText('line', ['a.py', 3, 5]), 'lines 3–5');
  assert.equal(referenceText('n', ['a.py', 3, 5]), '3–5');
});
