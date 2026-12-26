import type { SyntaxNode, Tree } from '@lezer/common';
import type { Definition, Reference } from './symbols.ts';

interface Type { name: string; args: Type[] }
interface Field { definition: Definition; type: Type | null }
interface Method extends Field { parameters: number }
interface Class { name: string; definition: Definition; outer: Class | undefined; fields: Map<string, Field>; methods: Map<string, Method[]>; interfaces: string[] }
interface Scope { parent: Scope | undefined; names: Map<string, Type | null> }

const TYPES = new Set(['TypeName', 'ScopedTypeName', 'GenericType', 'PrimitiveType', 'ArrayType', 'var']);
const CLASSES = new Set(['ClassDeclaration', 'InterfaceDeclaration', 'RecordDeclaration', 'EnumDeclaration']);
const OPENS_SCOPE = new Set(['MethodDeclaration', 'ConstructorDeclaration', 'Block', 'ConstructorBody', 'LambdaExpression', 'EnhancedForStatement', 'ForStatement', 'CatchClause', 'TryWithResourcesStatement', 'SwitchRule']);

const children = (node: SyntaxNode) => {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
};
const typeChild = (node: SyntaxNode) => children(node).find((k) => TYPES.has(k.name));

/**
 * Finds definitions and uses across the Java files of one module, all in the same package.
 *
 * Clickable names are classes, records and interfaces, their methods, fields and record components.
 * `x.method()` is linked when the type of `x` is known: from its declaration, from a method of the module,
 * or from the right-hand side of `var`. The parameter of `x -> …` has no written type, so there the name is linked
 * when only one class in the module has it. For other values of unknown type, for example from a library, the name
 * is left unlinked rather than linked to a guess.
 * Not supported, because no module needs it yet: inherited members, static imports and several packages.
 */
export function indexJava(files: Record<string, { source: string; tree: Tree }>) {
  const definitions: Definition[] = [];
  const references: Reference[] = [];
  const classes = new Map<string, Class>();
  const classAt = new Map<string, Class>(); // "file:position" of a class declaration

  const textOf = (file: string, node: SyntaxNode) => files[file]!.source.slice(node.from, node.to);
  const readType = (file: string, node: SyntaxNode | undefined): Type | null => {
    if (!node) return null;
    const last = (n: SyntaxNode) => textOf(file, n).split('.').at(-1)!; // Gateway.Refusal is the class Refusal
    if (node.name !== 'GenericType') return { name: last(node), args: [] };
    const args = node.getChild('TypeArguments');
    return { name: last(node.firstChild!), args: args ? children(args).filter((k) => TYPES.has(k.name)).map((k) => readType(file, k)!) : [] };
  };

  /* First pass: classes and their members. */
  const collect = (file: string, node: SyntaxNode, owner: Class | undefined) => {
    const define = (name: SyntaxNode, kind: Definition['kind']) => {
      const definition: Definition = { name: textOf(file, name), file, from: name.from, kind, uses: [] };
      definitions.push(definition);
      return definition;
    };
    if (CLASSES.has(node.name)) {
      const definition = define(node.getChild('Definition')!, 'class');
      if (classes.has(definition.name)) throw new Error(`Two classes are called ${definition.name}`);
      const list = node.getChild('SuperInterfaces')?.getChild('InterfaceTypeList');
      const found: Class = { name: definition.name, definition, outer: owner, fields: new Map(), methods: new Map(), interfaces: list ? children(list).filter((k) => TYPES.has(k.name)).map((k) => readType(file, k)!.name) : [] };
      classes.set(found.name, found);
      classAt.set(`${file}:${node.from}`, found);
      owner = found;
    } else if (owner && (node.name === 'FieldDeclaration' || node.name === 'ConstantDeclaration')) {
      const type = readType(file, typeChild(node));
      for (const v of node.getChildren('VariableDeclarator')) {
        const definition = define(v.getChild('Definition')!, 'value');
        owner.fields.set(definition.name, { definition, type });
      }
    } else if (owner && (node.name === 'RecordComponent' || node.name === 'EnumConstant')) {
      const definition = define(node.getChild('Definition')!, 'value');
      owner.fields.set(definition.name, { definition, type: node.name === 'EnumConstant' ? { name: owner.name, args: [] } : readType(file, typeChild(node)) });
    } else if (owner && node.name === 'MethodDeclaration') {
      const definition = define(node.getChild('Definition')!, 'function');
      const parameters = children(node.getChild('FormalParameters')!).filter((k) => /Parameter$/.test(k.name)).length;
      owner.methods.set(definition.name, [...(owner.methods.get(definition.name) ?? []), { definition, type: readType(file, typeChild(node)), parameters }]);
      return;
    }
    children(node).forEach((k) => collect(file, k, owner));
  };
  for (const [file, { tree }] of Object.entries(files)) collect(file, tree.topNode, undefined);

  /* Second pass: where each definition is used. */
  const refer = (file: string, node: SyntaxNode, definition: Definition) => {
    const reference: Reference = { file, from: node.from, to: node.to, definition, isImport: false };
    references.push(reference);
    definition.uses.push(reference);
  };
  const local = (name: string, scope: Scope | undefined): Type | null | undefined => {
    for (let s = scope; s; s = s.parent) if (s.names.has(name)) return s.names.get(name)!;
    return undefined;
  };
  const scopeOf = (name: string, scope: Scope | undefined): Scope | undefined => (!scope || scope.names.has(name) ? scope : scopeOf(name, scope.parent));
  const lambdas = new Set<Scope | undefined>(); // the scopes that hold the parameters of `x -> …`
  /** A member of the class, or of a class around it. */
  const member = <T>(owner: Class | undefined, find: (c: Class) => T | undefined): T | undefined => {
    for (let c = owner; c; c = c.outer) { const found = find(c); if (found) return found; }
    return undefined;
  };
  const method = (c: Class, name: string, args: number): Field | undefined => {
    const all = c.methods.get(name) ?? [];
    return all.find((m) => m.parameters === args) ?? (all.length === 1 ? all[0] : undefined) ?? (args === 0 ? c.fields.get(name) : undefined);
  };

  for (const [file, { tree }] of Object.entries(files)) {
    const text = (node: SyntaxNode) => textOf(file, node);
    const countArgs = (call: SyntaxNode) => children(call.getChild('ArgumentList')!).filter((k) => !/^[(),]$/.test(k.name) && k.name !== 'LineComment').length;
    const receiver = (call: SyntaxNode) => (call.firstChild!.name === 'MethodName' ? undefined : call.firstChild!);

    const lookUpCall = (call: SyntaxNode, owner: Class | undefined, scope: Scope): Field | undefined => {
      const name = text(call.getChild('MethodName')!), from = receiver(call), args = countArgs(call);
      if (!from) return member(owner, (c) => method(c, name, args));
      const type = typeOf(from, owner, scope), found = type && classes.get(type.name);
      if (found) return method(found, name, args);
      if (from.name !== 'Identifier' || !lambdas.has(scopeOf(text(from), scope))) return undefined;
      const possible = [...classes.values()].flatMap((c) => method(c, name, args) ?? []);
      return possible.length === 1 ? possible[0] : undefined;
    };
    const lookUpField = (access: SyntaxNode, owner: Class | undefined, scope: Scope): Field | undefined => {
      const type = typeOf(access.firstChild!, owner, scope);
      return (type && classes.get(type.name))?.fields.get(text(access.lastChild!));
    };
    const typeOf = (node: SyntaxNode, owner: Class | undefined, scope: Scope): Type | null => {
      switch (node.name) {
        case 'this': return owner ? { name: owner.name, args: [] } : null;
        case 'Identifier': {
          const known = local(text(node), scope);
          if (known !== undefined) return known;
          return member(owner, (c) => c.fields.get(text(node)))?.type ?? (classes.has(text(node)) ? { name: text(node), args: [] } : null);
        }
        case 'TypeName': return { name: text(node), args: [] };
        case 'FieldAccess': return lookUpField(node, owner, scope)?.type ?? null;
        case 'MethodInvocation': {
          const from = receiver(node), inside = from && text(node.getChild('MethodName')!) === 'get' && typeOf(from, owner, scope)?.args.at(-1);
          return inside || (lookUpCall(node, owner, scope)?.type ?? null); // an Optional<Answer> or List<Answer> gives an Answer
        }
        case 'ParenthesizedExpression': return typeOf(children(node)[1]!, owner, scope);
        case 'ObjectCreationExpression': case 'CastExpression': return readType(file, typeChild(node));
        default: return null;
      }
    };
    /** The type of a name declared inside a method. */
    const declaredType = (name: SyntaxNode, owner: Class | undefined, scope: Scope): Type | null => {
      const parent = name.parent!;
      const node = parent.name === 'VariableDeclarator' ? typeChild(parent.parent!) : TYPES.has(name.prevSibling?.name ?? '') ? name.prevSibling! : undefined;
      const type = readType(file, node);
      if (type?.name !== 'var') return type;
      if (parent.name === 'ForSpec') return typeOf(name.nextSibling!.nextSibling!, owner, scope)?.args.at(-1) ?? null;
      const value = parent.name === 'VariableDeclarator' || parent.name === 'Resource' ? parent.lastChild! : name;
      return value.from === name.from ? null : typeOf(value, owner, scope);
    };

    const walk = (node: SyntaxNode, owner: Class | undefined, scope: Scope) => {
      if (/^(Import|Package)Declaration$/.test(node.name)) return;
      if (/Annotation$/.test(node.name)) { const args = node.getChild('AnnotationArgumentList'); if (args) walk(args, owner, scope); return; }
      if (CLASSES.has(node.name)) { owner = classAt.get(`${file}:${node.from}`); scope = { parent: undefined, names: new Map() }; }
      else if (OPENS_SCOPE.has(node.name)) scope = { parent: scope, names: new Map() };
      if (node.name === 'LambdaExpression') lambdas.add(scope);

      if (node.name === 'TypeName') { const found = classes.get(text(node)); if (found) refer(file, node, found.definition); return; }
      if (node.name === 'Definition') {
        const isMember = /^(Class|Interface|Record|Enum|Method|Constructor)Declaration$|^RecordComponent$|^EnumConstant$/.test(node.parent!.name)
          || (node.parent!.name === 'VariableDeclarator' && /^(Field|Constant)Declaration$/.test(node.parent!.parent!.name));
        if (!isMember) scope.names.set(text(node), declaredType(node, owner, scope));
        return;
      }
      if (node.name === 'Identifier') {
        const name = text(node), parent = node.parent!;
        let found: Field | undefined;
        if (parent.name === 'MethodName') found = lookUpCall(parent.parent!, owner, scope);
        else if (parent.name === 'FieldAccess' && node.prevSibling) found = lookUpField(parent, owner, scope);
        else if (parent.name === 'MethodReference' && node.prevSibling) {
          const type = typeOf(parent.firstChild!, owner, scope), target = type && classes.get(type.name);
          const all = target?.methods.get(name);
          found = all?.length === 1 ? all[0] : all ? undefined : target?.fields.get(name);
        } else if (parent.name !== 'LabeledStatement' && local(name, scope) === undefined) {
          found = member(owner, (c) => c.fields.get(name));
          if (!found && classes.has(name)) { refer(file, node, classes.get(name)!.definition); return; }
        }
        if (found) refer(file, node, found.definition);
        return;
      }
      children(node).forEach((k) => walk(k, owner, scope));
    };
    walk(tree.topNode, undefined, { parent: undefined, names: new Map() });
  }

  /* A call through an interface reaches the classes that implement it, so each of them lists those calls too. */
  for (const c of classes.values()) {
    for (const contract of c.interfaces.flatMap((name) => classes.get(name) ?? [])) {
      for (const [name, methods] of contract.methods) {
        for (const promised of methods) {
          const own = method(c, name, promised.parameters)?.definition;
          if (own) own.uses.push(...promised.definition.uses.filter((u) => !own.uses.includes(u)));
        }
      }
    }
  }
  return { definitions, references };
}
