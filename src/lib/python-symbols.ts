import type { SyntaxNode, Tree } from '@lezer/common';
import type { Definition, Reference } from './symbols.ts';

type Local = 'local';
/** `from . import payer`: the name stands for a whole file of the module. */
interface FileName { target: string }
interface ClassInfo { name: string; bases: string[] }
interface Scope { parent?: Scope; names: Map<string, Definition | Local | FileName> }

const children = (node: SyntaxNode) => {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
};

/**
 * Finds definitions and uses across the Python files of one module.
 *
 * It follows Python's own rules closely enough for the small modules on this site: names are looked up from
 * the innermost function outwards, `from .file import name` leads to the other file, and a parameter or local
 * variable hides an outer name. `from . import file` makes `file.name` lead to that file. Any other `object.field`
 * is linked when exactly one class in the module has that field, or when one of them is a Protocol or the parent of
 * the others: the call then leads there, and also counts as a use of the other classes' fields. Not supported, because no module needs it: `import *`.
 */
export function indexPython(files: Record<string, { source: string; tree: Tree }>) {
  const definitions: Definition[] = [];
  const references: Reference[] = [];
  const scopes = new Map<string, Scope>(); // "file:position" of the function or file that opens the scope
  const fields = new Map<string, Definition[]>();
  const owners = new Map<Definition, ClassInfo>(); // the class each field belongs to
  const imports: { file: string; from: number; to: number; name: string; alias: string; target: string }[] = [];

  const define = (file: string, node: SyntaxNode, kind: Definition['kind']) => {
    const definition = { name: files[file]!.source.slice(node.from, node.to), file, from: node.from, kind, uses: [] };
    definitions.push(definition);
    return definition;
  };

  /* First pass: what each scope defines. */
  const collect = (file: string, node: SyntaxNode, scope: Scope, place: 'module' | 'function' | ClassInfo) => {
    const text = (n: SyntaxNode) => files[file]!.source.slice(n.from, n.to);
    const local = (n: SyntaxNode) => { if (!scope.names.has(text(n))) scope.names.set(text(n), 'local'); };
    const field = (n: SyntaxNode, kind: Definition['kind']) => {
      const definition = define(file, n, kind);
      fields.set(definition.name, [...(fields.get(definition.name) ?? []), definition]);
      owners.set(definition, place as ClassInfo);
    };
    const kids = children(node);
    switch (node.name) {
      case 'FunctionDefinition': {
        const name = node.getChild('VariableName')!;
        if (/^__\w+__$/.test(text(name))) { /* Python calls these itself, so there would be no uses to show. */ }
        else if (typeof place === 'object') field(name, 'function');
        else scope.names.set(text(name), define(file, name, 'function'));
        const inner: Scope = { parent: scope, names: new Map() };
        scopes.set(`${file}:${node.from}`, inner);
        kids.filter((k) => k.name === 'ParamList').flatMap(children).forEach((k) => {
          if (k.name === 'VariableName' && k.prevSibling?.name !== 'AssignOp') inner.names.set(text(k), 'local');
        });
        kids.filter((k) => k.name === 'Body').forEach((k) => children(k).forEach((c) => collect(file, c, inner, 'function')));
        return;
      }
      case 'ClassDefinition': {
        const name = node.getChild('VariableName')!;
        scope.names.set(text(name), define(file, name, 'class'));
        const bases = children(node.getChild('ArgList') ?? name).filter((k) => k.name === 'VariableName').map(text);
        kids.filter((k) => k.name === 'Body').forEach((k) => children(k).forEach((c) => collect(file, c, scope, { name: text(name), bases })));
        return;
      }
      case 'ImportStatement': {
        const relative = /^from\s+\.(\w*)\s*import\b/.exec(text(node));
        if (!relative) { kids.forEach((k) => { if (k.name === 'VariableName') local(k); }); return; }
        const names = kids.slice(kids.findIndex((k) => k.name === 'import') + 1).filter((k) => k.name === 'VariableName' || k.name === 'as');
        names.forEach((k, i) => {
          if (k.name === 'as' || names[i - 1]?.name === 'as') return;
          const alias = names[i + 1]?.name === 'as' ? names[i + 2]! : k;
          if (!relative[1]) {
            if (!files[`${text(k)}.py`]) throw new Error(`${file} imports ${text(k)}, which isn't in the module`);
            scope.names.set(text(alias), { target: `${text(k)}.py` });
            return;
          }
          imports.push({ file, from: k.from, to: k.to, name: text(k), alias: text(alias), target: `${relative[1]}.py` });
        });
        return;
      }
      case 'AssignStatement': {
        const assign = kids.findIndex((k) => k.name === 'AssignOp');
        const targets = kids.slice(0, assign < 0 ? undefined : assign).filter((k) => k.name === 'VariableName');
        targets.forEach((k) => {
          if (typeof place === 'object') field(k, 'value');
          else if (place === 'module') { if (!scope.names.has(text(k))) scope.names.set(text(k), define(file, k, 'value')); }
          else local(k);
        });
        break;
      }
      case 'VariableName':
        if (/^(for|as)$/.test(node.prevSibling?.name ?? '')) local(node); // loop variables, `with … as x`, `except … as e`
        return;
    }
    kids.forEach((k) => collect(file, k, scope, place));
  };
  const top = (file: string) => scopes.get(file)!;
  for (const [file, { tree }] of Object.entries(files)) {
    scopes.set(file, { names: new Map() });
    collect(file, tree.topNode, top(file), 'module');
  }

  const refer = (file: string, node: { from: number; to: number }, definition: Definition, isImport = false) => {
    const reference = { file, from: node.from, to: node.to, definition, isImport };
    references.push(reference);
    if (!isImport) definition.uses.push(reference);
  };
  for (const i of imports) {
    const found = scopes.get(i.target)?.names.get(i.name);
    if (!found || found === 'local' || 'target' in found) throw new Error(`${i.file} imports ${i.name} from ${i.target}, which doesn't define it`);
    top(i.file).names.set(i.alias, found);
    refer(i.file, i, found, true);
  }

  /* Second pass: where each definition is used. */
  const at = new Set(definitions.map((d) => `${d.file}:${d.from}`));
  const lookUp = (name: string, scope: Scope) => {
    for (let s: Scope | undefined = scope; s; s = s.parent) { const found = s.names.get(name); if (found) return found; }
    return undefined;
  };
  const resolve = (file: string, node: SyntaxNode, scope: Scope) => {
    if (node.name === 'ImportStatement') return;
    const name = files[file]!.source.slice(node.from, node.to);
    if (node.name === 'VariableName' && !at.has(`${file}:${node.from}`)) {
      const isKeywordArgument = node.parent?.name === 'ArgList' && node.nextSibling?.name === 'AssignOp';
      const isDecoratorField = node.parent?.name === 'Decorator' && node.prevSibling?.name === '.';
      if (isKeywordArgument || isDecoratorField) return;
      const found = lookUp(name, scope);
      if (found && found !== 'local' && !('target' in found)) refer(file, node, found);
    } else if (node.name === 'PropertyName') {
      const object = node.parent?.firstChild;
      const owner = object?.name === 'VariableName' ? lookUp(files[file]!.source.slice(object.from, object.to), scope) : undefined;
      if (owner && owner !== 'local' && 'target' in owner) {
        const found = top(owner.target).names.get(name);
        if (!found || found === 'local' || 'target' in found) throw new Error(`${file} uses ${name} from ${owner.target}, which doesn't define it`);
        refer(file, node, found);
      } else {
        const found = fields.get(name);
        const contract = found?.find((d) => owners.get(d)!.bases.includes('Protocol') || found.every((o) => o === d || owners.get(o)!.bases.includes(owners.get(d)!.name)));
        if (found?.length === 1) refer(file, node, found[0]!);
        else if (contract) {
          refer(file, node, contract);
          found!.forEach((d) => { if (d !== contract) d.uses.push(references.at(-1)!); });
        }
        else found?.forEach((d) => { d.ambiguous = true; });
      }
    }
    const inner = node.name === 'FunctionDefinition' ? scopes.get(`${file}:${node.from}`)! : scope;
    children(node).forEach((k) => resolve(file, k, k.name === 'Body' || k.name === 'ParamList' ? inner : scope));
  };
  for (const [file, { tree }] of Object.entries(files)) resolve(file, tree.topNode, top(file));

  return { definitions, references };
}
