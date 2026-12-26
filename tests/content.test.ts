import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown } from '../src/lib/markdown.ts';
import type { Language } from '../src/lib/languages.ts';
import { buildSnippet, MAX_LINE } from '../src/lib/snippet-view.ts';

const marks = { python: { check: ['a.py', 3, 4] as [string, number, number] }, java: { check: ['A.java', 12, 12] as [string, number, number] }, typescript: { check: ['a.ts', 5, 5] as [string, number, number] } };
const languages = ['python', 'java', 'typescript'] satisfies Language[];

test('references become buttons in text and plain numbers in code', () => {
  const { html } = renderMarkdown('See {ref:check}, {line:check}.\n\n```python\nx = 1  # {n:check}\n```', { marks, languages: ['python'] });
  assert.match(html, /<button[^>]*data-ref="check" data-kind="ref">a\.py:3–4<\/button>/);
  assert.match(html, />lines 3–4<\/button>/);
  assert.match(html, /# 3–4/);
});
test('a reference to a missing mark is an error', () => assert.throws(() => renderMarkdown('{ref:nope}', { marks, languages }), /nope/));
test('a link to a page that is not written yet stays plain text', () => {
  const link = (target: string) => (target === 'lesson:redis' ? null : '/x/');
  assert.equal(renderMarkdown('[Redis](lesson:redis) and [**x**](lesson:x)', { link }).html, '<p>Redis and <a href="/x/"><b>x</b></a></p>');
});
test('markup inside code is shown, not run', () => assert.match(renderMarkdown('`<b>` <i>').html, /<code>&lt;b&gt;<\/code> &lt;i&gt;/));
test('snippets reject long lines and broken code', () => {
  assert.throws(() => buildSnippet('t', `x = "${'a'.repeat(MAX_LINE)}"`, 'python', false), /the limit is/);
  assert.throws(() => buildSnippet('t', 'def f(:\n  pass', 'python', false), /not valid Python/);
});
test('a change keeps its lines in order and both versions are valid', () => {
  const lines = buildSnippet('t', ' def f():\n-    return 1\n+    return 2', 'python', true);
  assert.deepEqual(lines.map((l) => l.sign), [' ', '-', '+']);
  assert.match(lines[1]!.html, /1/);
  assert.match(lines[2]!.html, /2/);
});
test('text for one language is marked, and the first language is shown', () => {
  const render = (s: string) => renderMarkdown(s, { marks, languages }).html;
  assert.equal(render('Call {{python: `give_back` || `giveBack`}} **now**.'),
    '<p>Call <span data-only="python"><code>give_back</code></span><span data-only="java typescript" hidden><code>giveBack</code></span> <b>now</b>.</p>');
  assert.match(render('| a |\n|---|\n| {{python: 1 || java: 2 || 3 {ref:check}}} |'), /<td><span data-only="python">1<\/span>.*a\.py:3–4<\/button><\/span><\/td>/);
  assert.match(render('| a | b |\n|---|---|\n| {{python: `{"a": {"$in": x}}` || `{ a: { $in: x } }`}} | `x|y` |'), /<td><span data-only="python"><code>{&quot;a&quot;: {&quot;\$in&quot;: x}}<\/code><\/span><span[^>]*><code>{ a: { \$in: x } }<\/code><\/span><\/td><td><code>x\|y<\/code><\/td>/);
  assert.match(render(':::only java typescript\n:::details Why?\nBecause.\n:::\n:::\nAfter'), /^<div data-only="java typescript" hidden><details>.*<\/details><\/div><p>After<\/p>$/);
});
test('text for one language must cover every language of the module once', () => {
  const render = (s: string) => () => renderMarkdown(s, { marks, languages: ['python', 'java'] });
  assert.throws(render('{{python: a}}'), /0 parts for java/);
  assert.throws(render('{{a || b}}'), /2 parts for python/);
  assert.doesNotThrow(render('{{python: a || java: b || typescript: c}}'));
  assert.throws(() => renderMarkdown('{{python: a || b}}'), /has only one/);
});
test('a code block follows the language, and its columns stay lined up', () => {
  const render = (s: string) => renderMarkdown(s, { marks, languages }).html;
  const html = render('```text\n1  {{python: find_one(H1) || java: find(H1) || findOne(H1)}} ✓    active\n2  {ref:check}\n```');
  assert.match(html, /<div data-only="python"><pre[^>]*><code>1  find_one\(H1\) ✓    active\n2  a\.py:3–4<\/code><\/pre><\/div>/);
  assert.match(html, /<div data-only="java" hidden><pre[^>]*><code>1  find\(H1\) ✓        active\n2  A\.java:12</);
  assert.match(html, /<div data-only="typescript" hidden><pre[^>]*><code>1  findOne\(H1\) ✓     active\n2  a\.ts:5</);
  assert.equal(render('```text\nplain\n```'), '<pre style="--ch:5"><code>plain</code></pre>');
  assert.match(render(':::only java\n```java\nint x; // {n:check}\n```\n:::'), /^<div data-only="java" hidden><pre[^>]*><code>.*12.*<\/code><\/pre><\/div>$/);
});
