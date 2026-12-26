/**
 * Markdown for lessons, deep dives, READMEs and claims.
 *
 * Blocks: # to #### headings (optional {#id}), ``` fences (with a language, or ```text), | tables |, > quotes,
 * - lists, 1. lists (lines indented by 2+ spaces continue an item), ---,
 * :::details Summary … ::: and :::box Title … ::: (also :::box warn Title, :::box ok Title).
 * Inline: `code`, **bold**, *italic*, [text](href), <br>, and references to code: {ref:mark}, {line:mark}, {n:mark}.
 *
 * Text that depends on the chosen programming language (only for a page about a module):
 *   {{python: `give_back` || `giveBack`}}    a part without a language is for all the others
 *   {{python: … || java, typescript: …}}     a part can name several languages
 *   :::only python … :::                     the same for whole blocks
 * Every language of the page must get exactly one part of {{…}}, so nobody sees a hole in a sentence.
 * References and {{…}} also work inside a ``` fence: each language then gets its own version of the block,
 * with the columns still lined up.
 *
 * It is a small parser of our own because references and links between pages must be checked while building:
 * a missing mark or page stops the build.
 */
import { escapeHtml, highlight } from './highlight.ts';
import { isLanguage, type Language } from './languages.ts';
import { REFERENCE, referenceText, type Mark, type ReferenceKind } from './marks.ts';

/** {{…}} with what is between the braces. Code such as `{"a": {"b": 1}}` inside it doesn't end it. */
const VARIANTS = /\{\{((?:`[^`]*`|(?!\}\}(?!\})).)+)\}\}(?!\})/g;

export interface Heading { id: string; level: number; html: string }
export interface MarkdownContext {
  /** The languages the text exists in. The first one is shown until the visitor picks another. */
  languages?: Language[];
  /** Marks of the module the text is about, in each of those languages. */
  marks?: Partial<Record<Language, Record<string, Mark>>>;
  /** Turns a link target into an address, or null when that page isn't written yet: the text then stays plain. */
  link?: (target: string) => string | null;
}

export function renderMarkdown(source: string, context: MarkdownContext = {}): { html: string; headings: Heading[] } {
  const headings: Heading[] = [];
  const ids = new Set<string>();

  const languages = context.languages ?? [];
  /** The languages that see the block being rendered: fewer than all inside :::only. */
  let scope = languages;

  const markOf = (name: string, language = languages[0]!): Mark => {
    const mark = context.marks?.[language]?.[name];
    if (!mark) throw new Error(`The text refers to the mark "${name}", which doesn't exist`);
    return mark;
  };
  /** Marks a piece of the page as belonging to some languages. The page script shows and hides them. */
  const only = (tag: string, ids: Language[], html: string) => `<${tag} data-only="${ids.join(' ')}"${ids.includes(languages[0]!) ? '' : ' hidden'}>${html}</${tag}>`;
  const readLanguages = (names: string): Language[] => names.split(/[\s,]+/).filter(Boolean).map((name) => {
    if (!isLanguage(name)) throw new Error(`"${name}" isn't a language of this site`);
    return name;
  });
  /** The parts of {{…}}, each with the languages it is for. */
  const partsOf = (inner: string) => {
    if (!languages.length) throw new Error(`{{${inner}}} depends on the language, but this text has only one`);
    const parts = inner.split('||').map((part) => {
      const [, names, text] = /^\s*((?:python|java|typescript)(?:,\s*(?:python|java|typescript))*):\s*(.*?)\s*$/.exec(part) ?? [];
      return names ? { ids: readLanguages(names), text: text! } : { ids: null, text: part.trim() };
    });
    const named = parts.flatMap((p) => p.ids ?? []);
    const covered = parts.map((p) => ({ text: p.text, ids: languages.filter((id) => (p.ids ? p.ids.includes(id) : !named.includes(id))) }));
    for (const id of languages) {
      const n = covered.filter((p) => p.ids.includes(id)).length;
      if (n !== 1) throw new Error(`{{${inner}}} has ${n} parts for ${id}, expected one`);
    }
    return covered.filter((p) => p.ids.length);
  };
  const variants = (inner: string) => partsOf(inner).map((p) => only('span', p.ids, inline(p.text))).join('');

  /** A line of a code block as one language sees it. Where a name is shorter than in another language, the next gap grows by the difference. */
  const fenceLine = (line: string, language: Language) => {
    let missing = 0;
    return line.split(/(\{\{.+?\}\}(?!\})| {2,})/).map((piece) => {
      const inner = /^\{\{(.+)\}\}$/.exec(piece)?.[1];
      if (inner !== undefined) {
        const parts = partsOf(inner), { text } = parts.find((p) => p.ids.includes(language))!;
        missing += Math.max(...parts.map((p) => p.text.length)) - text.length;
        return text;
      }
      if (!/^ {2,}$/.test(piece)) return piece;
      const gap = piece + ' '.repeat(missing);
      missing = 0;
      return gap;
    }).join('').replace(REFERENCE, (_, kind: ReferenceKind, name: string) => referenceText(kind, markOf(name, language)));
  };
  const fenceBlock = (lines: string[], language: string) => {
    const text = lines.join('\n');
    return `<pre style="--ch:${Math.max(...lines.map((l) => l.length))}"><code>${isLanguage(language) ? highlight(text, language).join('\n') : escapeHtml(text)}</code></pre>`;
  };

  const inline = (s: string): string => {
    // Finished pieces are set aside first, so **bold** and [links](x) can wrap them.
    const held: string[] = [];
    const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;
    const t = s
      .replace(VARIANTS, (_, inner: string) => hold(variants(inner)))
      .replace(/`([^`]+)`/g, (_, code: string) => hold(`<code>${escapeHtml(code)}</code>`))
      .replace(REFERENCE, (_, kind: ReferenceKind, name: string) =>
        hold(`<button type="button" class="ref" data-ref="${name}" data-kind="${kind}">${referenceText(kind, markOf(name))}</button>`));
    return escapeHtml(t)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, '$1<i>$2</i>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, target: string) => {
        const href = context.link ? context.link(target) : target;
        return href === null ? text : `<a href="${href}">${text}</a>`;
      })
      .replace(/&lt;br&gt;/g, '<br>')
      .replace(/\u0000(\d+)\u0000/g, (_, n: string) => held[+n]!);
  };

  const cells = (row: string) => {
    const out = [''];
    // A | inside code or {{…}} doesn't end the cell.
    for (const [piece] of row.trim().replace(/^\|/, '').replace(/\|$/, '').matchAll(new RegExp(`${VARIANTS.source}|\`[^\`]*\`|.`, 'g'))) {
      if (piece === '|') out.push(''); else out[out.length - 1] += piece;
    }
    return out.map((cell) => cell.trim());
  };

  const newId = (text: string) => {
    const base = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    return id;
  };

  const startsBlock = (l: string) => /^(```|#{1,4} |\||> |- |\d+\. |---\s*$|:::)/.test(l);

  const blocks = (lines: string[]): string => {
    let out = '', i = 0;
    while (i < lines.length) {
      const line = lines[i]!;

      const fence = /^```(\w*)/.exec(line);
      if (fence) {
        const code: string[] = [];
        for (i++; i < lines.length && !/^```/.test(lines[i]!); i++) code.push(lines[i]!);
        i++;
        if (!code.some((l) => l.includes('{{') || l.search(REFERENCE) >= 0)) { out += fenceBlock(code, fence[1]!); continue; }
        if (!scope.length) partsOf(code.join(' '));
        const versions = new Map<string, Language[]>();
        for (const id of scope) {
          const html = fenceBlock(code.map((l) => fenceLine(l, id)), fence[1]!);
          versions.set(html, [...(versions.get(html) ?? []), id]);
        }
        out += versions.size === 1 ? [...versions.keys()][0]! : [...versions].map(([html, ids]) => only('div', ids, html)).join('');
        continue;
      }

      const container = /^:::(details|box|only)\s*(.*)$/.exec(line);
      if (container) {
        const body: string[] = [];
        let depth = 1;
        for (i++; i < lines.length; i++) {
          if (/^:::(details|box|only)/.test(lines[i]!)) depth++;
          else if (/^:::\s*$/.test(lines[i]!) && --depth === 0) break;
          body.push(lines[i]!);
        }
        i++;
        const title = container[2]!;
        if (container[1] === 'only') {
          const ids = readLanguages(title).filter((id) => languages.includes(id));
          const outer = scope;
          scope = ids;
          if (ids.length) out += only('div', ids, blocks(body));
          scope = outer;
        } else if (container[1] === 'details') out += `<details><summary>${inline(title)}</summary><div>${blocks(body)}</div></details>`;
        else {
          const [, kind = '', text = title] = /^(warn|ok)\b\s*(.*)$/.exec(title) ?? [];
          out += `<div class="box ${kind}">${text ? `<p class="box-title">${inline(text)}</p>` : ''}${blocks(body)}</div>`;
        }
        continue;
      }

      const heading = /^(#{1,4}) (.*?)(?:\s*\{#([\w-]+)\})?\s*$/.exec(line);
      if (heading) {
        const level = heading[1]!.length, html = inline(heading[2]!), id = heading[3] ?? newId(heading[2]!);
        if (ids.has(id)) throw new Error(`Two headings have the id "${id}"`);
        ids.add(id);
        headings.push({ id, level, html });
        out += `<h${level} id="${id}">${html}</h${level}>`;
        i++;
        continue;
      }

      if (/^---\s*$/.test(line)) { out += '<hr>'; i++; continue; }

      if (/^\|/.test(line)) {
        const rows: string[] = [];
        while (i < lines.length && /^\|/.test(lines[i]!)) rows.push(lines[i++]!);
        const row = (r: string, tag: string) => `<tr>${cells(r).map((c) => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`;
        out += `<div class="table"><table><thead>${row(rows[0]!, 'th')}</thead><tbody>${rows.slice(2).map((r) => row(r, 'td')).join('')}</tbody></table></div>`;
        continue;
      }

      if (/^> /.test(line)) {
        const body: string[] = [];
        while (i < lines.length && /^>( |$)/.test(lines[i]!)) body.push(lines[i++]!.slice(2));
        out += `<blockquote>${blocks(body)}</blockquote>`;
        continue;
      }

      const marker = /^(- |\d+\. )/.exec(line);
      if (marker) {
        const ordered = marker[1] !== '- ';
        const items: string[][] = [];
        for (; i < lines.length; i++) {
          const item = /^(- |\d+\. )(.*)$/.exec(lines[i]!);
          if (item && (item[1] !== '- ') === ordered) items.push([item[2]!]);
          else if (items.length && /^ {2,}\S/.test(lines[i]!)) items.at(-1)!.push(lines[i]!.replace(/^ {2,4}/, ''));
          else break;
        }
        const tag = ordered ? 'ol' : 'ul';
        out += `<${tag}>${items.map((it) => `<li>${it.length === 1 ? inline(it[0]!) : blocks(it)}</li>`).join('')}</${tag}>`;
        continue;
      }

      if (!line.trim()) { i++; continue; }
      const paragraph = [line];
      for (i++; i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!); i++) paragraph.push(lines[i]!);
      out += `<p>${inline(paragraph.join(' '))}</p>`;
    }
    return out;
  };

  const html = blocks(source.replace(/\r/g, '').trim().split('\n'));
  return { html, headings };
}
