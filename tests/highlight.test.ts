import assert from 'node:assert/strict';
import test from 'node:test';
import { highlight } from '../src/lib/highlight.ts';
import type { Language } from '../src/lib/languages.ts';

/** "[f:run]" for each coloured word, so a test reads like the code. */
const painted = (source: string, language: Language) =>
  highlight(source, language).join('\n').replace(/<i class="(\w)">/g, '[$1:').replace(/<\/i>/g, ']').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"');

test('Python is coloured like VS Code', () => {
  assert.equal(painted('async def go(self, n: int):\n    if n is None:\n        raise SeatTaken(MAX_N)', 'python'),
    '[k:async] [k:def] [f:go]([k:self], [v:n]: [t:int]):\n    [r:if] [v:n] [k:is] [k:None]:\n        [r:raise] [t:SeatTaken]([o:MAX_N])');
});
test('Java is coloured like VS Code', () => {
  assert.equal(painted('class A {\n  static final int MAX = 3;\n  void go() { return this.run(new Seat(MAX)); }\n  record Seat(int n) {}\n}', 'java').split('\n').slice(1, 4).join('\n'),
    '  [k:static] [k:final] [t:int] [o:MAX] = [n:3];\n  [t:void] [f:go]() { [r:return] [k:this].[f:run]([r:new] [t:Seat]([o:MAX])); }\n  [k:record] [t:Seat]([t:int] [v:n]) {}');
});
test('TypeScript is coloured like VS Code, and methods named like keywords stay methods', () => {
  assert.equal(painted("const x = await db.find({ n: undefined }).catch(() => null);", 'typescript'),
    '[k:const] [v:x] = [r:await] [v:db].[f:find]({ [v:n]: [k:undefined] }).[f:catch](() => [k:null]);');
});
