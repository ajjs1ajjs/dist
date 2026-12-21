import type { GeForceNowGame } from './types';
import type { RateLimiter } from './rate-limiter';
import { fetchMicrosoftCatalogDetails, type FetchLike } from './gamepass';

export const GFN_RSS_URL = 'https://blogs.nvidia.com/blog/tag/geforce-now/feed/';

const GFN_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export interface ParsedGfnGame extends GeForceNowGame {
  steamAppId?: string;
  xboxProductId?: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&#8216;|&#8217;|&lsquo;|&rsquo;/gi, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/gi, '"')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'game';
}

function sanitizeStoreUrl(raw: string): string {
  const decoded = decodeHtmlEntities(raw).trim();
  if (!/^https?:\/\//i.test(decoded)) return '';
  try {
    const parsed = new URL(decoded);
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^utm_/i.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

function normalizeStoreName(label: string, url: string): string | null {
  const combined = `${label} ${url}`.toLowerCase();
  if (combined.includes('steampowered.com') || /\bsteam\b/i.test(label)) return 'Steam';
  if (combined.includes('xbox.com') || /\bxbox\b/i.test(label)) return 'Xbox';
  if (combined.includes('epicgames.com') || /\bepic\b/i.test(label)) return 'Epic Games Store';
  if (combined.includes('gog.com') || /\bgog\b/i.test(label)) return 'GOG';
  if (combined.includes('ubisoft') || /\bubisoft\b/i.test(label)) return 'Ubisoft Connect';
  if (combined.includes('battle.net') || /battle\.net/i.test(label)) return 'Battle.net';
  if (combined.includes('ea.com') || /\bea app\b/i.test(label)) return 'EA App';
  return null;
}

function formatWeekLabel(pubDate?: string): { addedDate?: string; weekLabel?: string } {
  if (!pubDate) return {};
  const ms = Date.parse(pubDate);
  if (Number.isNaN(ms)) return {};
  const d = new Date(ms);
  const addedDate = d.toISOString().slice(0, 10);
  const weekLabel = d.toLocaleDateString('uk-UA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Kyiv',
  });
  return { addedDate, weekLabel };
}

function pickHeroImage(contentHtml: string): string {
  const imgMatches = [...contentHtml.matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)];
  for (const m of imgMatches) {
    const url = sanitizeStoreUrl(m[1]);
    if (url && !/\.svg(\?|$)/i.test(url)) return url;
  }
  return '';
}

function extractNoteDescription(plainText: string, stores: string[], isGamePass: boolean, isNewRelease: boolean): string | undefined {
  const parts: string[] = [];
  if (isNewRelease) parts.push('Новинка релізу');
  if (isGamePass) parts.push('Доступно у Game Pass');
  if (stores.length > 0) parts.push(stores.join(', '));
  if (parts.length > 0) return parts.join(' · ');
  const paren = /\(([^)]+)\)\s*$/.exec(plainText);
  return paren ? paren[1].trim().slice(0, 160) : undefined;
}

function pickPreferredUrl(
  links: Array<{ store: string | null; url: string }>,
  fallbackUrl: string,
): string {
  const priority = ['Steam', 'Xbox', 'Epic Games Store', 'GOG', 'Ubisoft Connect', 'Battle.net', 'EA App'];
  for (const store of priority) {
    const found = links.find((l) => l.store === store && l.url);
    if (found) return found.url;
  }
  return links.find((l) => l.url)?.url ?? fallbackUrl;
}

function isWeeklyAdditionsHeading(textBeforeUl: string): boolean {
  const normalized = textBeforeUl.replace(/\s+/g, ' ').trim();
  return (
    /this week['’]?s additions to the GeForce NOW library/i.test(normalized) ||
    /joining the GeForce NOW library this week/i.test(normalized) ||
    /games (?:are )?(?:now )?(?:available|ready) to stream(?: this week)?/i.test(normalized)
  );
}

/**
 * Parse official NVIDIA blog GeForce NOW RSS feed and return weekly GFN Thursday
 * new additions (most recent posts first, deduplicated).
 */
export function parseGfnRss(xml: string, opts?: { maxPosts?: number }): ParsedGfnGame[] {
  if (!xml) return [];
  const maxPosts = opts?.maxPosts ?? 4;
  const itemMatches = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
  const results: ParsedGfnGame[] = [];
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  let matchedPosts = 0;

  for (const match of itemMatches) {
    if (matchedPosts >= maxPosts) break;
    const itemXml = match[1];
    const pubDate = /<pubDate>([^<]+)<\/pubDate>/i.exec(itemXml)?.[1]?.trim();
    const postUrlRaw = /<link>([^<]+)<\/link>/i.exec(itemXml)?.[1]?.trim() ?? '';
    const postUrl = sanitizeStoreUrl(postUrlRaw);
    const content =
      /<content:encoded><!\[CDATA\[([\s\S]*?)\]\]><\/content:encoded>/i.exec(itemXml)?.[1] ?? '';
    if (!content) continue;

    const ulMatches = [...content.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)];
    const weeklyUls = ulMatches.filter((m) => {
      const beforeHtml = content.slice(Math.max(0, m.index - 280), m.index);
      const beforeText = stripTags(beforeHtml);
      return isWeeklyAdditionsHeading(beforeText);
    });
    if (weeklyUls.length === 0) continue;

    const { addedDate, weekLabel } = formatWeekLabel(pubDate);
    const heroImage = pickHeroImage(content);
    let postAddedCount = 0;

    for (const ulMatch of weeklyUls) {
      const liMatches = [...ulMatch[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)];
      for (const li of liMatches) {
        const liHtml = li[1];
        const plain = stripTags(liHtml);
        if (!plain || plain.length < 2) continue;

        const italicMatch = /<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/i.exec(liHtml);
        let title = italicMatch ? stripTags(italicMatch[1]) : plain.replace(/\s*\([^)]*\)\s*$/, '').trim();
        title = title.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim().slice(0, 200);
        if (!title || title.length < 2) continue;

        const anchorMatches = [...liHtml.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
        const links: Array<{ store: string | null; url: string }> = [];
        let steamAppId: string | undefined;
        let xboxProductId: string | undefined;

        for (const a of anchorMatches) {
          const url = sanitizeStoreUrl(a[1]);
          if (!url) continue;
          const label = stripTags(a[2]);
          const store = normalizeStoreName(label, url);
          links.push({ store, url });

          if (!steamAppId) {
            const steamM = /store\.steampowered\.com\/app\/(\d+)/i.exec(url);
            if (steamM) steamAppId = steamM[1];
          }
          if (!xboxProductId) {
            const xboxM = /xbox\.com\/(?:[a-z]{2}-[a-z]{2}\/)?games\/store\/[^/]+\/([a-z0-9]{10,16})/i.exec(url);
            if (xboxM) xboxProductId = xboxM[1].toUpperCase();
          }
        }

        const stores = [...new Set(links.map((l) => l.store).filter((s): s is string => Boolean(s)))];
        const isGamePass = /\bgame\s+pass\b/i.test(plain);
        const isNewRelease = /\bnew\s+release\b/i.test(plain);
        const id = steamAppId ? `gfn_${steamAppId}` : `gfn_${slugifyTitle(title)}`;
        const titleKey = title.toLowerCase();
        if (seenIds.has(id) || seenTitles.has(titleKey)) continue;
        seenIds.add(id);
        seenTitles.add(titleKey);

        const imageUrl = steamAppId
          ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${steamAppId}/header.jpg`
          : heroImage;

        const url = pickPreferredUrl(links, postUrl);
        if (!url) continue;

        const description = extractNoteDescription(plain, stores, isGamePass, isNewRelease);

        results.push({
          id,
          title,
          imageUrl,
          url,
          ...(stores.length > 0 ? { stores } : {}),
          ...(isGamePass ? { isGamePass: true } : {}),
          ...(isNewRelease ? { isNewRelease: true } : {}),
          ...(addedDate ? { addedDate } : {}),
          ...(weekLabel ? { weekLabel } : {}),
          ...(postUrl ? { postUrl } : {}),
          ...(description ? { description } : {}),
          ...(steamAppId ? { steamAppId } : {}),
          ...(xboxProductId ? { xboxProductId } : {}),
        });
        postAddedCount++;
      }
    }

    if (postAddedCount > 0) matchedPosts++;
  }

  return results;
}

export async function fetchGeForceNowGames(
  fetchFn: FetchLike,
  limiter: RateLimiter,
  opts?: { maxPosts?: number },
): Promise<GeForceNowGame[]> {
  await limiter.take();
  const res = await fetchFn(GFN_RSS_URL, {
    headers: {
      'User-Agent': GFN_USER_AGENT,
      Accept: 'application/rss+xml, application/xml, text/xml',
    },
  });
  const parsed = parseGfnRss(await res.text(), opts);
  if (parsed.length === 0) {
    throw new Error('GeForce NOW RSS feed returned 0 weekly game additions');
  }

  // Upgrade artwork for Xbox-only titles that lacked a Steam AppID.
  const xboxIdsToResolve = [
    ...new Set(
      parsed
        .filter((g) => !g.steamAppId && g.xboxProductId)
        .map((g) => g.xboxProductId!),
    ),
  ];

  let xboxDetails = new Map<string, { title: string; description: string; imageUrl: string }>();
  if (xboxIdsToResolve.length > 0) {
    try {
      xboxDetails = await fetchMicrosoftCatalogDetails(fetchFn, limiter, xboxIdsToResolve);
    } catch {
      // Non-fatal: keep RSS hero artwork fallback.
    }
  }

  return parsed.map((entry) => {
    const clean: GeForceNowGame = {
      id: entry.id,
      title: entry.title,
      imageUrl: entry.imageUrl,
      url: entry.url,
      ...(entry.stores ? { stores: entry.stores } : {}),
      ...(entry.isGamePass ? { isGamePass: true } : {}),
      ...(entry.isNewRelease ? { isNewRelease: true } : {}),
      ...(entry.addedDate ? { addedDate: entry.addedDate } : {}),
      ...(entry.weekLabel ? { weekLabel: entry.weekLabel } : {}),
      ...(entry.postUrl ? { postUrl: entry.postUrl } : {}),
      ...(entry.description ? { description: entry.description } : {}),
    };
    if (!entry.steamAppId && entry.xboxProductId) {
      const info = xboxDetails.get(entry.xboxProductId);
      if (info?.imageUrl) clean.imageUrl = info.imageUrl;
    }
    return clean;
  });
}
