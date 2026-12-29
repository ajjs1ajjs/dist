import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const translationsSource = await readFile(join(ROOT, 'translations.js'), 'utf8');
const i18nCtx = { window: {} };
vm.createContext(i18nCtx);
vm.runInContext(translationsSource, i18nCtx);
const I18N = i18nCtx.window.SITE_I18N || { uk: {}, en: {} };
const UK = I18N.uk || {};
const EN = I18N.en || {};

const pEntries = await readdir(join(ROOT, 'p'), { withFileTypes: true });
const productHtmlFiles = pEntries
  .filter((entry) => entry.isDirectory())
  .map((entry) => `p/${entry.name}/index.html`)
  .sort()
  .filter((rel) => existsSync(join(ROOT, rel)));

const htmlFiles = ['index.html', ...productHtmlFiles];
const extraHtmlFiles = ['404.html', 'p/nocturne/privacy/index.html'].filter((rel) => existsSync(join(ROOT, rel)));
const errors = [];

function attr(tag, name) {
  const match = new RegExp(`(?:^|\\s)${name}=["']([^"']*)["']`, 'i').exec(tag);
  return match?.[1] ?? '';
}

function checkDialogContracts(relPath, html, ukDict, enDict) {
  const openDialogs = [...html.matchAll(/<dialog\b[^>]*>|<[^>]+\brole=["']dialog["'][^>]*>/gi)].map(([tag]) => tag);
  const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/gi)].map(([, id]) => id));
  if (openDialogs.length === 0) {
    errors.push(`${relPath}: No <dialog> or role="dialog" elements found.`);
    return 0;
  }

  for (const [index, dialog] of openDialogs.entries()) {
    const id = attr(dialog, 'id') || `dialog #${index + 1}`;
    const isNativeDialog = /^<dialog\b/i.test(dialog);
    if (!isNativeDialog && attr(dialog, 'aria-modal') !== 'true') {
      errors.push(`${relPath}: ${id} must declare aria-modal="true".`);
    }

    const label = attr(dialog, 'aria-label').trim();
    const labelledBy = attr(dialog, 'aria-labelledby').trim().split(/\s+/).filter(Boolean);
    const i18nAttrs = attr(dialog, 'data-i18n-attr').split('|').filter(Boolean);
    if (!label && labelledBy.length === 0) {
      errors.push(`${relPath}: ${id} needs aria-label or aria-labelledby.`);
    } else if (!label && labelledBy.some((labelId) => !ids.has(labelId))) {
      errors.push(`${relPath}: ${id} aria-labelledby must reference existing element id(s).`);
    }

    const labelKey = i18nAttrs.map((spec) => spec.split(':')).find(([name]) => name === 'aria-label')?.[1]?.trim();
    if (labelKey && (ukDict[labelKey] === undefined || enDict[labelKey] === undefined)) {
      errors.push(`${relPath}: ${id} translation key ${labelKey} must exist for both supported languages.`);
    }
  }
  return openDialogs.length;
}

function checkI18nKeys(relPath, html, ukDict, enDict) {
  for (const [, key] of html.matchAll(/\bdata-i18n=["']([^"']+)["']/g)) {
    if (ukDict[key] === undefined || enDict[key] === undefined) {
      errors.push(`${relPath}: missing i18n key "${key}" (${ukDict[key] === undefined ? 'uk' : 'en'}).`);
    }
  }
  for (const [, spec] of html.matchAll(/\bdata-i18n-attr=["']([^"']+)["']/g)) {
    for (const part of spec.split('|')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      const key = part.slice(idx + 1).trim();
      if (ukDict[key] === undefined || enDict[key] === undefined) {
        errors.push(`${relPath}: missing i18n attr key "${key}" (${ukDict[key] === undefined ? 'uk' : 'en'}).`);
      }
    }
  }
  for (const [, key] of html.matchAll(/\bdata-i18n-placeholder=["']([^"']+)["']/g)) {
    if (ukDict[key] === undefined || enDict[key] === undefined) {
      errors.push(`${relPath}: missing i18n placeholder key "${key}" (${ukDict[key] === undefined ? 'uk' : 'en'}).`);
    }
  }
}

function checkIndexFilters(html) {
  for (const [chip] of html.matchAll(/<button\b[^>]*class=["'][^"']*\bchip\b[^"']*["'][^>]*>/gi)) {
    const filter = attr(chip, 'data-filter');
    const filterCount = attr(chip, 'data-filter-count');
    if (filter && filterCount !== filter) {
      errors.push(`index.html: chip[data-filter="${filter}"] must have matching data-filter-count="${filter}".`);
    }
  }
}

function checkCspAndJsonLd(relPath, html) {
  if (!/<meta\s+http-equiv=["']Content-Security-Policy["']/i.test(html)) {
    errors.push(`${relPath}: missing Content-Security-Policy meta tag.`);
  }
  for (const [, body] of html.matchAll(/<script\s+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      JSON.parse(body);
    } catch (err) {
      errors.push(`${relPath}: invalid JSON-LD (${err.message}).`);
    }
  }
}

function checkSharedAssetVersions(relPath, html, expectedVersion) {
  for (const [, asset, ver] of html.matchAll(/\b(?:href|src)=["'][^"']*\/?(styles\.css|app\.js|translations\.js)(?:\?v=([^"'&]+))?["']/g)) {
    if (!ver) {
      errors.push(`${relPath}: ${asset} is missing cache-buster ?v=...`);
    } else if (expectedVersion && ver !== expectedVersion) {
      errors.push(`${relPath}: ${asset} uses stale ?v=${ver} (expected ${expectedVersion}).`);
    }
  }
}

function checkLocalAndDistAssets(relPath, html) {
  const fileDir = dirname(join(ROOT, relPath));
  const distPrefix = 'https://ajjs1ajjs.github.io/dist/';
  for (const match of html.matchAll(/(?:^|\s)(src|href|data-shot|content)=["']([^"']+)["']/gi)) {
    const attribute = match[1].toLowerCase();
    const rawValue = match[2];
    let target = null;

    if (rawValue.startsWith(distPrefix)) {
      const cleanRel = rawValue.slice(distPrefix.length).split('#')[0].split('?')[0];
      target = !cleanRel
        ? join(ROOT, 'index.html')
        : (cleanRel.endsWith('/') ? join(ROOT, cleanRel, 'index.html') : join(ROOT, cleanRel));
    } else if ((attribute === 'src' || attribute === 'href' || attribute === 'data-shot') && !/^(?:https?:|mailto:|data:|#)/i.test(rawValue)) {
      const cleanRel = rawValue.split('#')[0].split('?')[0];
      if (!cleanRel) continue;
      if (cleanRel.startsWith('/dist/')) {
        const sub = cleanRel.slice('/dist/'.length);
        target = !sub ? join(ROOT, 'index.html') : (sub.endsWith('/') ? join(ROOT, sub, 'index.html') : join(ROOT, sub));
      } else {
        target = cleanRel.endsWith('/') ? resolve(fileDir, cleanRel, 'index.html') : resolve(fileDir, cleanRel);
      }
    }

    if (target && !existsSync(target)) {
      errors.push(`${relPath}: missing asset or target "${rawValue}" (${target}).`);
    }
  }
}

const indexHtml = await readFile(join(ROOT, 'index.html'), 'utf8');
const expectedAssetVersion = /styles\.css\?v=([^"'&]+)/.exec(indexHtml)?.[1] ?? '';

let totalDialogs = 0;
for (const relPath of htmlFiles) {
  const html = relPath === 'index.html' ? indexHtml : await readFile(join(ROOT, relPath), 'utf8');
  let ukDict = UK;
  let enDict = EN;

  if (relPath.startsWith('p/')) {
    const localI18n = join(ROOT, dirname(relPath), 'i18n.js');
    if (existsSync(localI18n)) {
      const ctx = { window: { SITE_I18N: { uk: { ...UK }, en: { ...EN } } } };
      vm.createContext(ctx);
      vm.runInContext(await readFile(localI18n, 'utf8'), ctx);
      ukDict = ctx.window.SITE_I18N.uk;
      enDict = ctx.window.SITE_I18N.en;
    }
  }

  totalDialogs += checkDialogContracts(relPath, html, ukDict, enDict);
  if (relPath === 'index.html') checkIndexFilters(html);
  checkI18nKeys(relPath, html, ukDict, enDict);
  checkCspAndJsonLd(relPath, html);
  checkSharedAssetVersions(relPath, html, expectedAssetVersion);
  checkLocalAndDistAssets(relPath, html);
}

for (const relPath of extraHtmlFiles) {
  const html = await readFile(join(ROOT, relPath), 'utf8');
  checkI18nKeys(relPath, html, UK, EN);
  checkCspAndJsonLd(relPath, html);
  checkSharedAssetVersions(relPath, html, expectedAssetVersion);
  checkLocalAndDistAssets(relPath, html);
}

if (errors.length > 0) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Dialog accessibility and hub integrity contract passed (${totalDialogs} dialogs across ${htmlFiles.length} pages + ${extraHtmlFiles.length} extra pages, asset v=${expectedAssetVersion}).`);
}
