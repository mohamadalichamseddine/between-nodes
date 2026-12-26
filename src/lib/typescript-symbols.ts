import ts from 'typescript';
import type { Definition, Reference } from './symbols.ts';

/**
 * Finds definitions and uses across the TypeScript files of one module, with the TypeScript compiler itself.
 *
 * Clickable names are the ones declared at the top of a file, class and interface members, and named functions
 * inside other functions. Parameters and local variables are left alone, as in the Python index.
 * Libraries aren't loaded, so names that come from them are simply not linked. That also hides the type of `x` in
 * `list.map((x) => x.name)`, so there the name is linked when only one type in the module has it.
 */
export function indexTypeScript(files: Record<string, { source: string }>) {
  const root = '/module/';
  const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, types: [], noLib: true };
  const parsed = new Map(Object.entries(files).map(([name, { source }]) => [root + name, ts.createSourceFile(root + name, source, ts.ScriptTarget.ES2022, true)]));
  const program = ts.createProgram([...parsed.keys()], options, {
    getSourceFile: (name) => parsed.get(name),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => root,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => parsed.has(name),
    readFile: (name) => parsed.get(name)?.text,
  });
  const checker = program.getTypeChecker();

  const definitions: Definition[] = [];
  const references: Reference[] = [];
  const byName = new Map<ts.Node, Definition>(); // the name in a declaration → its definition

  const kindOf = (node: ts.Node): Definition['kind'] | null => {
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isMethodSignature(node)) return 'function';
    if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return 'class';
    if (ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)) return 'value';
    if (ts.isParameter(node)) return ts.isParameterPropertyDeclaration(node, node.parent) ? 'value' : null;
    if (ts.isVariableDeclaration(node)) return ts.isSourceFile(node.parent.parent.parent) ? 'value' : null;
    return null;
  };
  const each = (visit: (node: ts.Node, file: string) => void) => {
    for (const [path, source] of parsed) {
      const walk = (node: ts.Node) => { visit(node, path.slice(root.length)); ts.forEachChild(node, walk); };
      walk(source);
    }
  };

  each((node, file) => {
    const kind = kindOf(node), name = (node as ts.NamedDeclaration).name;
    if (!kind || !name || !ts.isIdentifier(name)) return;
    const definition: Definition = { name: name.text, file, from: name.getStart(), kind, uses: [] };
    definitions.push(definition);
    byName.set(name, definition);
  });

  /** The definition a name leads to, following imports and `{ db }` shorthand to where the value comes from. */
  const target = (node: ts.Identifier): Definition | undefined => {
    let symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    for (const declaration of symbol?.declarations ?? []) {
      const name = (declaration as ts.NamedDeclaration).name;
      const found = name && byName.get(name);
      if (found) return found;
    }
    return undefined;
  };
  const contractsOf = (node: ts.ClassLikeDeclaration) => (node.heritageClauses ?? []).filter((h) => h.token === ts.SyntaxKind.ImplementsKeyword).flatMap((h) => h.types.map((t) => checker.getTypeAtLocation(t)));
  /** `const { store } = services` reads the field `store` of the type of `services`. */
  const unpacked = (node: ts.Identifier): Definition | undefined => {
    const element = node.parent;
    if (!ts.isBindingElement(element) || (element.propertyName ?? element.name) !== node) return undefined;
    const from = element.parent.parent;
    const type = ts.isVariableDeclaration(from) && from.initializer ? checker.getTypeAtLocation(from.initializer) : ts.isParameter(from) && from.type ? checker.getTypeAtLocation(from.type) : undefined;
    const name = (type?.getProperty(node.text)?.valueDeclaration as ts.NamedDeclaration | undefined)?.name;
    return name && byName.get(name);
  };
  /** The members a name can mean when the type of the value before the dot isn't known. */
  const possible = (node: ts.Identifier): Definition[] => {
    if (!ts.isPropertyAccessExpression(node.parent) || node.parent.name !== node || !(checker.getTypeAtLocation(node.parent.expression).flags & ts.TypeFlags.Any)) return [];
    return [...byName].flatMap(([name, definition]) => {
      const owner = name.parent.parent;
      if (definition.name !== node.text || !(ts.isClassElement(name.parent) || ts.isTypeElement(name.parent))) return [];
      return ts.isClassLike(owner) && contractsOf(owner).some((c) => c.getProperty(node.text)) ? [] : [definition]; // the interface stands for its classes
    });
  };
  each((node, file) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.')
      && !parsed.has(`${root}${node.moduleSpecifier.text.slice(2)}.ts`)) throw new Error(`${file} imports ${node.moduleSpecifier.text}, which isn't in the module`);
    if (!ts.isIdentifier(node) || byName.has(node)) return;
    let definition = target(node) ?? unpacked(node);
    if (!definition) {
      const members = possible(node);
      if (members.length > 1) members.forEach((d) => { d.ambiguous = true; });
      definition = members.length === 1 ? members[0] : undefined;
    }
    if (!definition) return;
    const isImport = ts.isImportSpecifier(node.parent) || ts.isImportClause(node.parent);
    const reference: Reference = { file, from: node.getStart(), to: node.getEnd(), definition, isImport };
    references.push(reference);
    if (!isImport) definition.uses.push(reference);
  });

  /* A call through an interface reaches the classes that implement it, so each of them lists those calls too. */
  each((node) => {
    if (!ts.isClassDeclaration(node)) return;
    const contracts = contractsOf(node);
    for (const member of node.members) {
      const own = member.name && byName.get(member.name);
      if (!own) continue;
      for (const contract of contracts) {
        const promised = contract.getProperty(own.name)?.valueDeclaration as ts.NamedDeclaration | undefined;
        const definition = promised?.name && byName.get(promised.name);
        if (definition) own.uses.push(...definition.uses.filter((u) => !own.uses.includes(u)));
      }
    }
  });
  return { definitions, references };
}
