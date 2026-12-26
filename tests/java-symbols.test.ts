import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parse, syntaxErrorLine } from '../src/lib/highlight.ts';
import { indexJava } from '../src/lib/java-symbols.ts';

/** "name@file:line" → the lines that use it, as "file:line". */
function uses(sources: Record<string, string>) {
  const files = Object.fromEntries(Object.entries(sources).map(([f, source]) => [f, { source, tree: parse(source, 'java') }]));
  for (const [f, { source, tree }] of Object.entries(files)) assert.equal(syntaxErrorLine(tree, source), 0, `${f} doesn't parse`);
  const line = (file: string, at: number) => `${file}:${sources[file]!.slice(0, at).split('\n').length}`;
  const out: Record<string, string[]> = {};
  for (const d of indexJava(files).definitions) (out[`${d.name}@${line(d.file, d.from)}`] = d.uses.map((u) => line(u.file, u.from)));
  return out;
}

test('a call leads to the method of the declared type, not to one with the same name elsewhere', () => {
  const found = uses({
    'Store.java': 'class Store {\n  String read(String key) { return null; }\n}',
    'Book.java': 'class Book {\n  String read(String key) { return null; }\n}',
    'App.java': 'class App {\n  private final Store store;\n  App(Store store) { this.store = store; }\n  String run(Library l) {\n    l.read("a");\n    return store.read("b");\n  }\n}',
  });
  assert.deepEqual(found['read@Store.java:2'], ['App.java:6']);
  assert.deepEqual(found['read@Book.java:2'], []);
  assert.deepEqual(found['Store@Store.java:1'], ['App.java:2', 'App.java:3']);
});
test('a local variable or parameter hides a field', () => {
  const found = uses({ 'A.java': 'class A {\n  int seats;\n  int f(int seats) { return seats; }\n  int g() { return seats; }\n  int h() { int seats = 2; return seats; }\n}' });
  assert.deepEqual(found['seats@A.java:2'], ['A.java:4']);
});
test('overloads are told apart by the number of arguments', () => {
  const found = uses({ 'A.java': 'class A {\n  void w(int a) {}\n  void w(int a, int b) {}\n  void f() { w(1); w(1, g(2, 3)); }\n}' });
  assert.deepEqual(found['w@A.java:2'], ['A.java:4']);
  assert.deepEqual(found['w@A.java:3'], ['A.java:4']);
});
test('types follow var, for loops, records, calls and lambdas', () => {
  const found = uses({
    'Answer.java': 'record Answer(boolean accepted) {\n  static Answer yes() { return new Answer(true); }\n}',
    'A.java': 'class A {\n  void f(List<Answer> all) {\n    for (var a : all) a.accepted();\n    var b = Answer.yes();\n    b.accepted();\n    Answer.yes().accepted();\n    all.forEach(c -> c.accepted());\n    Optional<Answer> d = all.stream().findFirst();\n    d.get().accepted();\n    unknown().accepted();\n  }\n}',
  });
  assert.deepEqual(found['accepted@Answer.java:1'], ['A.java:3', 'A.java:5', 'A.java:6', 'A.java:7', 'A.java:9']);
  assert.deepEqual(found['yes@Answer.java:2'], ['A.java:4', 'A.java:6']);
});
test('a lambda parameter is not linked when two classes have the method', () => {
  const found = uses({ 'A.java': 'class A { int size() { return 1; } }\nclass B { int size() { return 2; } }\nclass C {\n  void f(List<A> l) { l.forEach(x -> x.size()); }\n}' });
  assert.deepEqual(found['size@A.java:1'], []);
});
test('a class inside another class is found through both names', () => {
  const found = uses({
    'Gateway.java': 'class Gateway {\n  static class Refusal extends RuntimeException {\n    final String code = "x";\n  }\n}',
    'A.java': 'class A {\n  String f(Object e) {\n    return switch (e) { case Gateway.Refusal r -> r.code; default -> null; };\n  }\n}',
  });
  assert.deepEqual(found['Refusal@Gateway.java:2'], ['A.java:3']);
  assert.deepEqual(found['code@Gateway.java:3'], ['A.java:3']);
});
test('constants of another class, and calls through an interface', () => {
  const found = uses({
    'Config.java': 'class Config {\n  static final int TTL = 8;\n}',
    'Bank.java': 'interface Bank {\n  int next(String a);\n}',
    'HttpBank.java': 'class HttpBank implements Bank {\n  @Override\n  public int next(String a) { return Config.TTL; }\n}',
    'A.java': 'class A {\n  int f(Bank bank) { return bank.next("x"); }\n}',
  });
  assert.deepEqual(found['TTL@Config.java:2'], ['HttpBank.java:3']);
  assert.deepEqual(found['next@Bank.java:2'], ['A.java:2']);
  assert.deepEqual(found['next@HttpBank.java:3'], ['A.java:2']);
});
