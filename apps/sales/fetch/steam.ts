import { RateLimiter } from './rate-limiter';
import { CONFIG, finiteOr, logger, sanitizeLog } from './config';
import { fetchWithRetry } from './http';
import { detectAppleSiliconSupport, filterQualitySteamGames, planMacChecks, isValidSteamSearchPage } from './collector-core';
import type { SteamMetadata } from './collector-core';
import type { SteamGame, SteamPlatform } from './types';

const STEAM_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// Один лімітер на весь Steam (categories + search + metadata): безкоштовно, без ключа.
const steamLimiter = new RateLimiter(60);

// Minimal typings for the external API responses (res.json() is `unknown`).
export interface SteamItem {
  id: number;
  name: string;
  type?: number;
  large_capsule_image?: string;
  header_image?: string;
  capsule_image?: string;
  original_price?: number;
  final_price?: number;
  discounted?: boolean;
  discount_percent?: number;
  currency?: string;
}
interface SteamCategory {
  items?: SteamItem[];
}
interface SteamResponse {
  specials?: SteamCategory;
  top_sellers?: SteamCategory;
  new_releases?: SteamCategory;
  coming_soon?: SteamCategory;
}

interface SteamSearchResponse {
  success?: number;
  total_count?: number;
  results_html?: string;
}

interface StoreBrowseAssets {
  asset_url_format?: string;
  main_capsule?: string;
  header?: string;
}

interface StoreBrowseItem {
  appid?: number;
  type?: number;
  related_items?: {
    parent_appid?: number;
  };
  release?: {
    steam_release_date?: number;
  };
  reviews?: {
    summary_filtered?: {
      review_count?: number;
      percent_positive?: number;
      review_score_label?: string;
    };
  };
  platforms?: {
    windows?: boolean;
    win?: boolean;
    mac?: boolean;
    linux?: boolean;
    /** Name used by IStoreBrowseService. */
    steamos_linux?: boolean;
  };
  assets?: StoreBrowseAssets;
}

interface StoreBrowseItemsResponse {
  response?: {
    store_items?: StoreBrowseItem[];
  };
}

export function isLowResSteamCapsule(imageUrl: string): boolean {
  return /\/capsule_(?:sm_120|184x69|231x87)(?:[_a-z0-9]*)\./i.test(imageUrl);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCharCode(Number(n));
      } catch {
        return '';
      }
    });
}

function upsertGame(
  gamesMap: Map<string, SteamGame>,
  id: string,
  title: string,
  imageUrl: string,
  originalPrice: number,
  discountPrice: number,
  discountPercent: number,
  currency: string,
  isSpecial: boolean,
  isFree: boolean,
  isPopular: boolean,
  extra?: { isDlc?: boolean; popularRank?: number; platforms?: SteamPlatform[] },
) {
  if (!title) return;
  const existing = gamesMap.get(id);
  if (existing) {
    existing.isSpecial = existing.isSpecial || isSpecial;
    existing.isFree = existing.isFree || isFree;
    existing.isPopular = existing.isPopular || isPopular;
    if (extra?.isDlc) existing.isDlc = true;
    if (extra?.platforms && extra.platforms.length > 0) {
      const merged = new Set<SteamPlatform>([...(existing.platforms ?? []), ...extra.platforms]);
      existing.platforms = [...merged];
    }
    if (extra?.popularRank !== undefined) {
      existing.popularRank =
        existing.popularRank === undefined ? extra.popularRank : Math.min(existing.popularRank, extra.popularRank);
    }
    if (discountPercent > existing.discountPercent) {
      existing.discountPercent = discountPercent;
      existing.originalPrice = originalPrice;
      existing.discountPrice = discountPrice;
      if (currency) existing.currency = currency;
      if (imageUrl && (!existing.imageUrl || isLowResSteamCapsule(existing.imageUrl) || !isLowResSteamCapsule(imageUrl))) {
        existing.imageUrl = imageUrl;
      }
    } else if (imageUrl && (!existing.imageUrl || (isLowResSteamCapsule(existing.imageUrl) && !isLowResSteamCapsule(imageUrl)))) {
      existing.imageUrl = imageUrl;
    }
    return;
  }
  const resolvedImageUrl =
    imageUrl ||
    (/^\d+$/.test(id)
      ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${encodeURIComponent(id)}/header.jpg`
      : '');
  gamesMap.set(id, {
    id,
    title,
    imageUrl: resolvedImageUrl,
    originalPrice,
    discountPrice,
    discountPercent,
    currency: currency || 'UAH',
    url: `https://store.steampowered.com/app/${encodeURIComponent(id)}`,
    isSpecial,
    isFree,
    isPopular,
    ...(extra?.isDlc ? { isDlc: true } : {}),
    ...(extra?.popularRank !== undefined ? { popularRank: extra.popularRank } : {}),
    ...(extra?.platforms && extra.platforms.length > 0 ? { platforms: extra.platforms } : {}),
  });
}

function discountFromPrices(originalPrice: number, discountPrice: number): number {
  if (originalPrice <= discountPrice) return 0;
  if (discountPrice === 0) return 100;
  return Math.min(99, Math.round((1 - discountPrice / originalPrice) * 100));
}

export function processCategoryItems(
  gamesMap: Map<string, SteamGame>,
  items: SteamItem[],
  opts: { specialBucket: boolean; popularBucket: boolean },
) {
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const id = String(item.id);
    const imageUrl = item.large_capsule_image || item.header_image || item.capsule_image || '';

    // Skip bundles, subscriptions, and non-game items
    if (imageUrl.includes('/bundles/') || imageUrl.includes('/subs/')) {
      continue;
    }
    // type 0 = game/app; skip other types (1 = DLC, 2 = demo, etc.)
    if (item.type !== undefined && item.type !== 0) {
      continue;
    }
    if (!item.name) continue;

    // A missing final_price is unknown data, not a free offer.
    if (!Number.isFinite(item.final_price)) continue;
    const originalPrice = finiteOr(Number(item.original_price ?? item.final_price), NaN) / 100;
    const discountPrice = finiteOr(Number(item.final_price), NaN) / 100;
    if (!Number.isFinite(originalPrice) || !Number.isFinite(discountPrice) || originalPrice < 0 || discountPrice < 0) continue;
    const pct = discountFromPrices(originalPrice, discountPrice);
    const isFree = originalPrice > 0 && discountPrice === 0;
    const minPct = opts.popularBucket ? CONFIG.topSellerMinDiscountPercent : CONFIG.minDiscountPercent;
    const isDiscounted = !isFree && pct >= minPct;
    const isSpecial = isDiscounted;
    const isPopular = opts.popularBucket;

    if (opts.specialBucket && !opts.popularBucket && !isSpecial && !isFree) continue;
    if (!isSpecial && !isFree && !isPopular) continue;

    upsertGame(
      gamesMap,
      id,
      item.name,
      imageUrl,
      originalPrice,
      discountPrice,
      pct,
      item.currency || 'UAH',
      isSpecial,
      isFree,
      isPopular,
      isPopular ? { popularRank: idx + 1 } : undefined,
    );
  }
}

async function fetchSteamCategories(gamesMap: Map<string, SteamGame>): Promise<void> {
  await steamLimiter.take();
  const url = 'https://store.steampowered.com/api/featuredcategories/?cc=UA&l=ukrainian';
  const res = await fetchWithRetry(url);
  const data = (await res.json()) as SteamResponse;

  // specials — гарячі знижки (маленький бакет ~10, тому доповнюємо search API);
  // top_sellers — топи продажів (isPopular + знижки серед них).
  processCategoryItems(gamesMap, data.specials?.items || [], { specialBucket: true, popularBucket: false });
  processCategoryItems(gamesMap, data.top_sellers?.items || [], { specialBucket: false, popularBucket: true });
  logger.info(
    {
      specials: data.specials?.items?.length ?? 0,
      topSellers: data.top_sellers?.items?.length ?? 0,
    },
    'steam categories fetched',
  );
}

function parseSteamPriceText(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00a0]/g, '').replace(',', '.').replace(/[^0-9.]/g, '');
  if (!cleaned || cleaned === '.') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Парсинг однієї сторінки search API (topsellers + specials, ігри або DLC). */
export function parseSearchHtml(
  html: string,
  gamesMap: Map<string, SteamGame>,
  opts?: { isDlc?: boolean; popularLimit?: number; startOffset?: number },
): number {
  const anchorRe = /<a\b[^>]*data-ds-appid="(\d+)"[^>]*data-ds-itemkey="([^"]*)"[^>]*>([\s\S]*?)<\/a\s*>/g;
  let added = 0;
  let rowIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null) {
    const appId = m[1];
    const itemKey = m[2] || '';
    // Тільки застосунки; Bundle/Package/Sub пропускаємо (ціни там за набір).
    if (!itemKey.startsWith('App_')) continue;
    const currentRank = (opts?.startOffset ?? 0) + rowIndex + 1;
    rowIndex++;
    const body = m[3];

    const titleM = body.match(/<span class="title"[^>]*>(.*?)<\/span>/s);
    const imgM = body.match(/<img\b[^>]*\bsrc="([^"]+)"/);
    const pctM =
      body.match(/<div class="discount_pct"[^>]*>\s*-(\d+)%\s*<\/div>/) ??
      body.match(/\bdata-discount="(\d+)"/);
    const origM = body.match(/<div class="discount_original_price"[^>]*>([^<]+)<\/div>/);
    const finalTextM = body.match(/<div class="discount_final_price"[^>]*>([^<]+)<\/div>/);
    const finalM = body.match(/data-price-final="(\d+)"/);
    if (!titleM || !pctM || !finalM) continue;

    const advertisedPercent = finiteOr(Number(pctM[1]), 0);
    const finalCents = finiteOr(Number(finalM[1]), NaN);
    if (!Number.isFinite(finalCents)) continue;
    const parsedOriginal = origM ? parseSteamPriceText(decodeEntities(origM[1])) : null;
    const parsedFinal = finalTextM ? parseSteamPriceText(decodeEntities(finalTextM[1])) : null;
    let discountPrice = finalCents / 100;
    if (finalCents === 0) {
      if (parsedFinal !== null && parsedFinal > 0) {
        discountPrice = parsedFinal;
      } else if (parsedOriginal !== null && parsedOriginal > 0 && advertisedPercent > 0 && advertisedPercent < 100) {
        discountPrice = Math.round(parsedOriginal * (1 - advertisedPercent / 100) * 100) / 100;
      }
    }
    const originalPrice =
      parsedOriginal !== null && parsedOriginal >= discountPrice
        ? parsedOriginal
        : advertisedPercent > 0 && advertisedPercent < 100
          ? Math.round((discountPrice / (1 - advertisedPercent / 100)) * 100) / 100
          : discountPrice;
    const isFree = discountPrice === 0 && (originalPrice > 0 || advertisedPercent === 100);
    const discountPercent = isFree ? 100 : discountFromPrices(originalPrice, discountPrice);
    const isDlc = Boolean(opts?.isDlc);
    const isPopular = !isDlc && (opts?.popularLimit === undefined || currentRank <= opts.popularLimit);
    const minPct = isDlc
      ? CONFIG.steamQuality.dlcMinDiscountPercent
      : isPopular
        ? CONFIG.topSellerMinDiscountPercent
        : CONFIG.minDiscountPercent;
    const isSpecial = !isFree && discountPercent >= minPct;

    if (!isSpecial && !isFree) continue;

    const title = decodeEntities(titleM[1].trim()).slice(0, 300);
    let imageUrl = imgM ? imgM[1] : '';
    try {
      // Прибираємо query для стабільності кешу, лишаємо шлях до капсули.
      const u = new URL(imageUrl);
      imageUrl = `${u.origin}${u.pathname}`;
    } catch {
      /* лишаємо як є */
    }

    const platforms: SteamPlatform[] = [];
    if (/\bplatform_img\s+win\b/i.test(body)) platforms.push('windows');
    if (/\bplatform_img\s+mac\b/i.test(body)) platforms.push('mac');
    if (/\bplatform_img\s+linux\b/i.test(body)) platforms.push('linux');

    upsertGame(
      gamesMap,
      appId,
      title,
      imageUrl,
      originalPrice,
      discountPrice,
      isFree ? 100 : discountPercent,
      'UAH',
      isSpecial,
      isFree,
      isPopular,
      {
        ...(isDlc ? { isDlc: true } : {}),
        ...(isPopular && opts?.popularLimit !== undefined ? { popularRank: currentRank } : {}),
        ...(platforms.length > 0 ? { platforms } : {}),
      },
    );
    added++;
  }
  return added;
}

async function fetchSteamSearchDeals(gamesMap: Map<string, SteamGame>): Promise<void> {
  for (let page = 0; page < CONFIG.searchPages; page++) {
    const start = page * CONFIG.searchCount;
    await steamLimiter.take();
    const url =
      `https://store.steampowered.com/search/results/?query&start=${start}` +
      `&count=${CONFIG.searchCount}&dynamic_data=&sort_by=_ASC&snr=1_7_7_230_7&infinite=1` +
      `&filter=topsellers&specials=1&category1=998&cc=UA&l=ukrainian`;
    const res = await fetchWithRetry(
      url,
      { headers: { 'User-Agent': STEAM_UA, Accept: 'application/json' } },
    );
    const data = (await res.json()) as SteamSearchResponse;
    if (!isValidSteamSearchPage(data)) {
      throw new Error(`Steam search page ${page} returned an incomplete response.`);
    }
    const added = parseSearchHtml(data.results_html, gamesMap, {
      popularLimit: CONFIG.popularTopLimit,
      startOffset: start,
    });
    if (
      page === 0 &&
      added === 0 &&
      /data-ds-itemkey="App_\d+"/.test(data.results_html) &&
      /discount_pct|data-discount=/.test(data.results_html)
    ) {
      throw new Error('Steam search page 0 contained discounted app rows but 0 were parsed.');
    }
    logger.info({ page, start, total: data.total_count ?? -1, added }, 'steam search page fetched');
    if (data.results_html.length < 1000) break;
  }

  // Fetch top-selling macOS deals (os=mac) so the Mac Silicon section is well populated.
  try {
    await steamLimiter.take();
    const macUrl =
      `https://store.steampowered.com/search/results/?query&start=0` +
      `&count=${CONFIG.macSearchCount}&dynamic_data=&sort_by=_ASC&snr=1_7_7_230_7&infinite=1` +
      `&filter=topsellers&specials=1&category1=998&os=mac&cc=UA&l=ukrainian`;
    const res = await fetchWithRetry(
      macUrl,
      { headers: { 'User-Agent': STEAM_UA, Accept: 'application/json' } },
    );
    const data = (await res.json()) as SteamSearchResponse;
    if (isValidSteamSearchPage(data)) {
      const macAdded = parseSearchHtml(data.results_html, gamesMap, {
        popularLimit: CONFIG.popularTopLimit,
        startOffset: 0,
      });
      logger.info({ total: data.total_count ?? -1, macAdded }, 'steam macOS search page fetched');
    }
  } catch (err) {
    logger.warn({ err: sanitizeLog(err) }, 'steam macOS search failed (continuing with base games)');
  }

  // Fetch top-selling DLCs with discounts (category1=21) separately.
  try {
    await steamLimiter.take();
    const dlcUrl =
      `https://store.steampowered.com/search/results/?query&start=0` +
      `&count=${CONFIG.dlcSearchCount}&dynamic_data=&sort_by=_ASC&snr=1_7_7_230_7&infinite=1` +
      `&filter=topsellers&specials=1&category1=21&cc=UA&l=ukrainian`;
    const res = await fetchWithRetry(
      dlcUrl,
      { headers: { 'User-Agent': STEAM_UA, Accept: 'application/json' } },
    );
    const data = (await res.json()) as SteamSearchResponse;
    if (isValidSteamSearchPage(data)) {
      const dlcAdded = parseSearchHtml(data.results_html, gamesMap, { isDlc: true });
      logger.info({ total: data.total_count ?? -1, dlcAdded }, 'steam DLC search page fetched');
    }
  } catch (err) {
    logger.warn({ err: sanitizeLog(err) }, 'steam DLC search failed (continuing with base games)');
  }
}

function resolveStoreBrowseAssetUrl(assets?: StoreBrowseAssets): string | undefined {
  const filename = assets?.main_capsule || assets?.header;
  if (!filename) return undefined;
  const format = assets?.asset_url_format;
  const relative = format && format.includes('${FILENAME}')
    ? format.replace('${FILENAME}', filename)
    : filename;
  const rawUrl = /^https?:\/\//i.test(relative)
    ? relative
    : `https://shared.akamai.steamstatic.com/store_item_assets/${relative.replace(/^\/+/, '')}`;
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

async function enrichSteamMetadata(gamesMap: Map<string, SteamGame>): Promise<Map<string, SteamMetadata>> {
  const metaMap = new Map<string, SteamMetadata>();
  let failedBatches = 0;
  const appIds: number[] = [];
  for (const id of gamesMap.keys()) {
    if (!/^\d+$/.test(id)) continue;
    const appid = Number(id);
    if (Number.isSafeInteger(appid) && appid > 0) appIds.push(appid);
  }
  if (appIds.length === 0) return metaMap;

  const batchSize = 100;
  let upgradedImages = 0;
  for (let i = 0; i < appIds.length; i += batchSize) {
    const batch = appIds.slice(i, i + batchSize);
    try {
      await steamLimiter.take();
      const inputJson = JSON.stringify({
        ids: batch.map(appid => ({ appid })),
        context: { language: 'ukrainian', country_code: 'UA' },
        data_request: {
          include_assets: true,
          include_basic_info: true,
          include_reviews: true,
          include_release: true,
          include_platforms: true,
        },
      });
      const url = `https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(inputJson)}`;
      const res = await fetchWithRetry(url, { headers: { 'User-Agent': STEAM_UA, Accept: 'application/json' } });
      const data = (await res.json()) as StoreBrowseItemsResponse;
      for (const item of data.response?.store_items ?? []) {
        if (!item.appid) continue;
        const id = String(item.appid);
        const game = gamesMap.get(id);
        if (!game) continue;

        const summary = item.reviews?.summary_filtered;
        const p = item.platforms;
        metaMap.set(id, {
          type: item.type,
          parentAppId: item.related_items?.parent_appid ? String(item.related_items.parent_appid) : undefined,
          reviewCount: summary?.review_count,
          reviewPercent: summary?.percent_positive,
          reviewLabel: summary?.review_score_label,
          releaseTimeSec: item.release?.steam_release_date,
          ...(p ? { platforms: { win: Boolean(p.windows ?? p.win), mac: Boolean(p.mac), linux: Boolean(p.steamos_linux ?? p.linux) } } : {}),
        });

        if (!game.imageUrl || isLowResSteamCapsule(game.imageUrl)) {
          const resolved = resolveStoreBrowseAssetUrl(item.assets);
          if (resolved && (!game.imageUrl || !isLowResSteamCapsule(resolved))) {
            game.imageUrl = resolved;
            upgradedImages++;
          }
        }
      }
    } catch (err) {
      failedBatches++;
      logger.warn({ count: batch.length, err: sanitizeLog(err) }, 'steam metadata enrichment batch failed');
    }
  }
  logger.info({ candidates: appIds.length, resolved: metaMap.size, upgradedImages }, 'steam metadata enriched');
  // Without metadata the quality filter cannot run, and unfiltered shovelware
  // would reach the site and Telegram. Failing keeps the previous snapshot.
  if (failedBatches > 0 || metaMap.size === 0) {
    throw new Error(`Steam metadata unavailable (${failedBatches} failed batches, ${metaMap.size}/${appIds.length} resolved)`);
  }
  return metaMap;
}

async function enrichMacSiliconSupport(games: SteamGame[], previous: SteamGame[]): Promise<void> {
  const now = new Date();
  const toCheck = planMacChecks(games, previous, now, CONFIG.macAppleSiliconMaxChecks);
  for (const game of toCheck) {
    try {
      await steamLimiter.take();
      const url = `https://store.steampowered.com/api/appdetails?appids=${encodeURIComponent(game.id)}&filters=basic&cc=UA&l=english`;
      const res = await fetchWithRetry(url, { headers: { 'User-Agent': STEAM_UA, Accept: 'application/json' } }, 2, 1000, 15000);
      const payload = (await res.json()) as Record<string, { success?: boolean; data?: { mac_requirements?: { minimum?: string; recommended?: string } } }>;
      const entry = payload[game.id];
      // An empty `data: []` is not an answer; leave the game to be asked again.
      if (!entry || (entry.success && (!entry.data || Array.isArray(entry.data)))) continue;
      if (entry.data?.mac_requirements) {
        game.macSupport = detectAppleSiliconSupport(entry.data.mac_requirements);
      }
      game.macCheckedAt = now.toISOString();
    } catch (err) {
      logger.warn({ appId: game.id, err: sanitizeLog(err) }, 'steam mac_requirements fetch failed');
    }
  }
  const appleSilicon = games.filter((g) => g.macSupport === 'apple_silicon').length;
  logger.info({ checked: toCheck.length, appleSilicon }, 'steam mac silicon support enriched');
}

export async function fetchSteamGames(previous: SteamGame[] = []): Promise<SteamGame[]> {
  logger.info('Fetching Steam: categories + topsellers + macOS + DLC + reviews...');
  const gamesMap = new Map<string, SteamGame>();

  await fetchSteamCategories(gamesMap);
  await fetchSteamSearchDeals(gamesMap);
  const metaMap = await enrichSteamMetadata(gamesMap);
  const rawGames = Array.from(gamesMap.values());
  const filtered = filterQualitySteamGames(rawGames, metaMap, new Date(), {
    minDiscountPercent: CONFIG.minDiscountPercent,
    topSellerMinDiscountPercent: CONFIG.topSellerMinDiscountPercent,
    ...CONFIG.steamQuality,
  });
  await enrichMacSiliconSupport(filtered, previous);
  logger.info({ rawCount: rawGames.length, filteredCount: filtered.length }, 'steam quality filter applied');
  return filtered;
}
