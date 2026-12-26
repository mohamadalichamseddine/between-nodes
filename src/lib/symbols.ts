/** A named thing in a module that readers can click: a function, class, module-level value or class field. */
export interface Definition {
  name: string;
  file: string;
  from: number;
  kind: 'function' | 'class' | 'value';
  uses: Reference[];
  /** Several classes have a field with this name, and nothing says which one the code means. */
  ambiguous?: boolean;
}
export interface Reference { file: string; from: number; to: number; definition: Definition; isImport: boolean }
