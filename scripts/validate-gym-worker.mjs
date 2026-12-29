import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

const gymDir = resolve('gym');
const worker = await readFile(resolve(gymDir, 'sw.js'), 'utf8');
const precache = [...worker.matchAll(/(?:url|"url"):"([^"\\]+)"/g)].map((match) => match[1]);

if (precache.length === 0) throw new Error('Gym service worker has no precache resources.');

for (const url of precache) {
  if (url.startsWith('/') || url.split('/').includes('..')) {
    throw new Error(`Unsafe Gym precache URL: ${url}`);
  }
  const target = resolve(gymDir, url);
  if (!target.startsWith(`${gymDir}${sep}`)) throw new Error(`Gym precache escapes its site directory: ${url}`);
  try {
    if (!(await stat(target)).isFile()) throw new Error('not a file');
  } catch {
    throw new Error(`Gym precache resource is missing: ${url}`);
  }
}

console.log(`Validated ${precache.length} Gym precache resources.`);
