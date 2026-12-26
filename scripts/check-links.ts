/** Checks every link inside the built site: the page must exist, and so must the section. Run after `astro build`. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const root = 'dist';
const pages = new Map<string, { ids: Set<string>; links: string[] }>();
const files = new Set<string>();
for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = '/' + join(entry.parentPath, entry.name).split(sep).slice(1).join('/');
  files.add(path);
  if (!path.endsWith('.html')) continue;
  const html = readFileSync(root + path, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  pages.set(path.replace(/index\.html$/, ''), {
    ids: new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!)),
    links: [...html.matchAll(/<a\s[^>]*href="([^"]+)"/g)].map((m) => m[1]!),
  });
}

let count = 0;
const broken: string[] = [];
for (const [page, { links }] of pages) {
  for (const link of links) {
    if (/^(https?:|mailto:)/.test(link)) continue;
    count++;
    const url = new URL(link, `http://site${page}`), target = pages.get(url.pathname);
    const section = decodeURIComponent(url.hash.slice(1));
    if (!target && !files.has(url.pathname)) broken.push(`${page} links to ${link}, but there is no such page`);
    else if (section && section !== 'readme' && !target?.ids.has(section)) broken.push(`${page} links to ${link}, but the page has no section "${section}"`);
  }
}
if (broken.length) { console.error(broken.join('\n')); process.exit(1); }
console.log(`${count} links in ${pages.size} pages: all fine`);
