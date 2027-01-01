import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { RateLimiter } from './rate-limiter';
import {
  chooseSteamSnapshot,
  matchesNotificationSteamOs,
  partitionMegaSteamDeals,
  planPlayStationNotifications,
  resolveCatalogTimestamps,
  selectSteamNotifications,
  updatePriceHistory,
} from './collector-core';
import {
  CONFIG, DEALS_PATH, DISCOUNT_COOLDOWN_MS, FREE_GAME_COOLDOWN_MS, HISTORY_PATH, OUTBOX_PATH,
  TG_MESSAGE_LIMIT, PRICE_HISTORY_PATH, PS_SOURCES_PATH, logger, sanitizeLog,
} from './config';
import { fetchWithRetry } from './http';
import { fetchSteamGames } from './steam';
import { readNotificationOutbox, runOutboxCommand } from './delivery';
import {
  HISTORY_REMOTE_URL, PAGES_DATA_URL, loadNotificationSettings, loadNotifiedHistory, readStateObject,
} from './state';
import { fetchPlayStationSources, resolvePlayStationCatalog } from './playstation';
import { fetchGamePassNew, fetchGeForceNowNew, planSubscriptionNotifications } from './subscriptions';
import { writeJsonAtomically } from './persistence';
import { buildTelegramBatches, isQuietHoursKyiv } from './telegram';
import type { TelegramReplyMarkup } from './telegram';
import { enqueueMessage, historyForSelection, pendingReceiptKeys, pruneFinalized } from './outbox';
import type { OutboxReceipt } from './outbox';
import type { SteamGame, PlayStationGame, DealsData, NotifiedItem, SubscriptionGame } from './types';
import { formatPrice, formatReviewCount, escapeHtml, isObservedLowestPrice } from './format';

export { fetchWithRetry } from './http';
export { isLowResSteamCapsule, parseSearchHtml, processCategoryItems } from './steam';
export { coerceHistory, loadNotificationSettings, loadNotifiedHistory, type HistorySource } from './state';

// PlayStation Store GraphQL + PS Blog RSS: ~4 запити на ран.
const psLimiter = new RateLimiter(20);

export async function runPrepare() {
  logger.info('Starting deals fetcher script (PC Steam + PlayStation 5)...');

  // Load previous deals for comparison.
  const coerceOldData = (parsed: unknown): DealsData => {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid previous catalog');
    const p = parsed as Record<string, unknown>;
    if (p.priceHistory !== undefined && (!p.priceHistory || typeof p.priceHistory !== 'object' || Array.isArray(p.priceHistory))) {
      throw new Error('Invalid price history; refusing to overwrite the previous catalog');
    }
    const rawUpdates = p.sourceUpdates && typeof p.sourceUpdates === 'object' && !Array.isArray(p.sourceUpdates)
      ? (p.sourceUpdates as Record<string, unknown>)
      : undefined;
    const sourceUpdates = rawUpdates
      ? {
          steam: typeof rawUpdates.steam === 'string' ? rawUpdates.steam : undefined,
          playstation: typeof rawUpdates.playstation === 'string' ? rawUpdates.playstation : undefined,
          gamepass: typeof rawUpdates.gamepass === 'string' ? rawUpdates.gamepass : undefined,
          geforcenow: typeof rawUpdates.geforcenow === 'string' ? rawUpdates.geforcenow : undefined,
        }
      : undefined;
    return {
      lastUpdated: typeof p.lastUpdated === 'string' ? p.lastUpdated : '',
      sourceUpdates,
      priceHistory: p.priceHistory as DealsData['priceHistory'],
      steam: Array.isArray(p.steam) ? (p.steam as DealsData['steam']) : [],
      playstation: Array.isArray(p.playstation) ? (p.playstation as PlayStationGame[]) : [],
      playstationSources: p.playstationSources as DealsData['playstationSources'],
      gamepass: Array.isArray(p.gamepass) ? (p.gamepass as SubscriptionGame[]) : [],
      geforcenow: Array.isArray(p.geforcenow) ? (p.geforcenow as SubscriptionGame[]) : [],
      notifiedHistory: {},
    };
  };

  let oldData: DealsData = { lastUpdated: '', steam: [], playstation: [], notifiedHistory: {} };
  if (fs.existsSync(DEALS_PATH)) {
    try {
      oldData = coerceOldData(JSON.parse(fs.readFileSync(DEALS_PATH, 'utf-8')));
      logger.info('Loaded previous deals from local path.');
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, 'failed to parse old local deals.json');
      throw new Error('Previous local catalog is unreadable; refusing to overwrite it', { cause: err });
    }
  } else {
    try {
      const githubPagesUrl = `${PAGES_DATA_URL}/deals.json`;
      logger.info(`Trying to fetch previous deals from GitHub Pages: ${githubPagesUrl}`);
      const res = await fetch(githubPagesUrl, { signal: AbortSignal.timeout(CONFIG.fetchTimeoutMs) });
      if (res.ok) {
        oldData = coerceOldData(await res.json());
        const sibling = async (name: string): Promise<unknown> => {
          const response = await fetch(`${PAGES_DATA_URL}/${name}`, { signal: AbortSignal.timeout(CONFIG.fetchTimeoutMs) });
          return response.ok ? await response.json() : undefined;
        };
        oldData.priceHistory = (await sibling('price-history.json') as DealsData['priceHistory']) ?? oldData.priceHistory;
        oldData.playstationSources = (await sibling('ps-sources-state.json') as DealsData['playstationSources']) ?? oldData.playstationSources;
        logger.info('✅ Loaded previous deals from GitHub Pages.');
      }
    } catch {
      logger.info('⚠️ Could not fetch from GitHub Pages, starting fresh.');
    }
  }

  // Price history and per-source PlayStation snapshots live beside deals.json so
  // the site does not download them with the catalog. Older catalogs kept both inline.
  oldData.priceHistory = readStateObject<NonNullable<DealsData['priceHistory']>>(PRICE_HISTORY_PATH, 'price history')
    ?? oldData.priceHistory;
  oldData.playstationSources = readStateObject<NonNullable<DealsData['playstationSources']>>(PS_SOURCES_PATH, 'PlayStation source state')
    ?? oldData.playstationSources;

  // Load notified history from the separate file (append-only, merge-friendly).
  const notifiedHistory = await loadNotifiedHistory(
    {
      readLocal: () =>
        fs.existsSync(HISTORY_PATH) ? fs.readFileSync(HISTORY_PATH, 'utf-8') : undefined,
      readRemote: async () => {
        const res = await fetch(HISTORY_REMOTE_URL, { signal: AbortSignal.timeout(CONFIG.fetchTimeoutMs) });
        return res.ok ? await res.json() : undefined;
      },
    },
    logger,
  );

  // Clean notified history: remove expired and corrupted (NaN timestamp) entries
  const now = new Date();

  for (const [key, value] of Object.entries(notifiedHistory)) {
    const notifiedTime = new Date(value.timestamp).getTime();
    const maxAgeMs = key.startsWith('sub_')
      ? CONFIG.subscriptions.historyRetentionMs
      : key.startsWith('ps_extra_') ? CONFIG.playstation.historyRetentionMs : CONFIG.historyRetentionMs;
    if (Number.isNaN(notifiedTime) || notifiedTime < now.getTime() - maxAgeMs) {
      delete notifiedHistory[key];
    }
  }

  function markNotified(key: string, entry: NotifiedItem) {
    notifiedHistory[key] = entry;
  }

  // Fetch fresh Steam data
  let steamFetchSuccess = false;
  const freshSteam = await fetchSteamGames(oldData.steam).then(r => { steamFetchSuccess = true; return r; }).catch((err) => {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'steam fetch failed');
    return [] as SteamGame[];
  });

  const steamSnapshot = chooseSteamSnapshot(freshSteam, oldData.steam, steamFetchSuccess);
  if (steamSnapshot.usedPrevious) {
    logger.warn({ fetchSucceeded: steamFetchSuccess, freshCount: freshSteam.length, keptCount: oldData.steam.length }, 'keeping previous Steam snapshot');
  }
  const steam = steamSnapshot.games;
  const steamUpdated = !steamSnapshot.usedPrevious && freshSteam.length > 0;

  const psResults = await fetchPlayStationSources(
    (url, options) => fetchWithRetry(url, options, CONFIG.fetchRetries, CONFIG.fetchRetryDelayMs, CONFIG.fetchTimeoutMs),
    psLimiter,
    CONFIG.playstation.minDiscountPercent,
  );
  for (const [source, result] of Object.entries(psResults)) {
    if (result.status === 'rejected') {
      logger.warn({ source, err: sanitizeLog(result.reason) }, 'PlayStation source unavailable; keeping its previous snapshot');
      if (process.env.GITHUB_ACTIONS === 'true') console.log(`::warning::PlayStation source unavailable: ${source}`);
    }
  }
  const psCatalog = resolvePlayStationCatalog(psResults, oldData.playstation ?? [], oldData.playstationSources, now.toISOString());
  const playstation = psCatalog.games;
  const freshPlayStation = psCatalog.freshGames;
  const playstationUpdated = psCatalog.updated;

  // New arrivals of PC Game Pass and GeForce NOW; a failed source keeps its previous list.
  const subscriptionFetch = (url: string, options?: RequestInit) =>
    fetchWithRetry(url, options, CONFIG.fetchRetries, CONFIG.fetchRetryDelayMs, CONFIG.fetchTimeoutMs);
  const refreshSubscription = async (name: string, load: () => Promise<SubscriptionGame[]>, previous: SubscriptionGame[] = []) => {
    try {
      return { games: await load(), updated: true };
    } catch (err) {
      logger.warn({ source: name, err: sanitizeLog(err) }, 'subscription source unavailable; keeping its previous snapshot');
      if (process.env.GITHUB_ACTIONS === 'true') console.log(`::warning::Subscription source unavailable: ${name}`);
      return { games: previous, updated: false };
    }
  };
  const [gamepass, geforcenow] = await Promise.all([
    refreshSubscription('PC Game Pass', () => fetchGamePassNew(subscriptionFetch), oldData.gamepass),
    refreshSubscription('GeForce NOW', () => fetchGeForceNowNew(subscriptionFetch, now), oldData.geforcenow),
  ]);

  // Update 90-day price history (Steam + PS5) before notifications so lowest-price badges are current.
  const priceHistory = updatePriceHistory(
    oldData.priceHistory,
    freshSteam,
    now,
    steamUpdated,
    freshPlayStation,
    playstationUpdated,
  );

  // Read outbox early so already-queued items do not consume the per-run cap.
  const outbox = readNotificationOutbox();
  pruneFinalized(outbox, now, { discardedMs: Math.max(DISCOUNT_COOLDOWN_MS, FREE_GAME_COOLDOWN_MS) });
  const queuedKeys = pendingReceiptKeys(outbox);
  const selectionHistory = historyForSelection(notifiedHistory, outbox);

  // Read live bot notification filters (Telegram only; catalog deals.json always keeps everything).
  const notifySettings = await loadNotificationSettings(outbox.notificationSettings);
  if (notifySettings) outbox.notificationSettings = notifySettings;

  // Detect Steam changes (freebies + base-game deals + DLC deals)
  const rawSteamSelection = notifySettings?.steam
    ? selectSteamNotifications(
        freshSteam.filter((g) => matchesNotificationSteamOs(g, notifySettings.steamOs)),
        selectionHistory,
        queuedKeys,
        now,
        {
          minDiscountPercent: CONFIG.topSellerMinDiscountPercent,
          freeCooldownMs: FREE_GAME_COOLDOWN_MS,
          discountCooldownMs: DISCOUNT_COOLDOWN_MS,
          maxDealsPerRun: CONFIG.tgMaxDealsPerRun,
          maxDlcPerRun: CONFIG.tgMaxDlcPerRun,
        },
      )
    : { freeGames: [] as SteamGame[], deals: [] as SteamGame[], dlcDeals: [] as SteamGame[] };
  const newSteamFreeGames = rawSteamSelection.freeGames;
  const newSteamDeals = rawSteamSelection.deals;
  const newSteamDlcDeals = notifySettings?.steamDlc ? rawSteamSelection.dlcDeals : [];
  const { megaDeals: newSteamMegaDeals, digestDeals: newSteamDigestDeals } = partitionMegaSteamDeals(
    newSteamDeals,
    CONFIG.tgMaxMegaCardsPerRun,
  );

  // PlayStation 5: PS Plus Extra (baseline-guarded), PS+ discounts, and regular PS5 deals
  const hasPsExtraHistory = Object.keys(notifiedHistory).some((key) => key.startsWith('ps_extra_'));
  if (!hasPsExtraHistory && playstationUpdated) {
    for (const game of freshPlayStation) {
      if (game.psPlusTier === 'extra' && !notifiedHistory[game.id]) {
        markNotified(game.id, {
          title: game.title, price: 0, percent: 0, timestamp: now.toISOString(), type: 'ps_extra',
        });
      }
    }
  }
  const rawPsPlan = planPlayStationNotifications(freshPlayStation, selectionHistory, queuedKeys, now, {
    minDiscountPercent: CONFIG.playstation.minDiscountPercent,
    discountCooldownMs: DISCOUNT_COOLDOWN_MS,
    maxDealsPerRun: CONFIG.playstation.tgMaxDealsPerRun,
  });
  const newPsExtraGames = notifySettings?.ps5Extra ? rawPsPlan.extra : [];
  const newPsPlusDeals = notifySettings?.ps5Deals ? rawPsPlan.psPlusDeals : [];
  const newPsDeals = notifySettings?.ps5Deals ? rawPsPlan.deals : [];

  const subscriptionPlan = (
    source: { games: SubscriptionGame[]; updated: boolean },
    prefix: 'sub_gp_' | 'sub_gfn_',
    type: 'sub_gamepass' | 'sub_gfn',
    enabled: boolean,
  ) => {
    const entry = (game: SubscriptionGame): NotifiedItem => (
      { title: game.title, price: 0, percent: 0, timestamp: now.toISOString(), type }
    );
    if (!source.updated) return { fresh: [] as SubscriptionGame[], entry };
    const plan = planSubscriptionNotifications(source.games, prefix, selectionHistory, queuedKeys);
    for (const game of plan.seed) markNotified(prefix + game.id, entry(game));
    return { fresh: enabled ? plan.fresh : [], entry };
  };
  const gamepassPlan = subscriptionPlan(gamepass, 'sub_gp_', 'sub_gamepass', Boolean(notifySettings) && notifySettings?.gamepass !== false);
  const gfnPlan = subscriptionPlan(geforcenow, 'sub_gfn_', 'sub_gfn', Boolean(notifySettings) && notifySettings?.geforcenow !== false);

  logger.info(
    `Subscriptions: ${gamepassPlan.fresh.length} new PC Game Pass (${gamepass.games.length}), ` +
    `${gfnPlan.fresh.length} new GeForce NOW (${geforcenow.games.length}).`,
  );

  logger.info(
    `Detected: ${newSteamFreeGames.length} free Steam, ${newSteamMegaDeals.length} mega + ${newSteamDigestDeals.length} Steam deals, ` +
    `${newSteamDlcDeals.length} Steam DLC (total ${freshSteam.length}), ` +
    `${newPsExtraGames.length} PS+ Extra, ${newPsPlusDeals.length} PS+ deals, ${newPsDeals.length} PS5 deals (${playstation.length}).`,
  );

  async function saveHistory() {
    await writeJsonAtomically(HISTORY_PATH, notifiedHistory);
  }

  const quietHours = isQuietHoursKyiv(now);
  const truncateText = (value: string | undefined, max: number): string => {
    const cleaned = value?.replace(/\s+/g, ' ').trim() ?? '';
    if (!cleaned) return '';
    return cleaned.length > max ? `${cleaned.slice(0, max - 1).trimEnd()}…` : cleaned;
  };
  const gameTitle = (name: string) => `<b>${escapeHtml(truncateText(name, 140))}</b>`;
  const pcSiteUrl = `${CONFIG.siteUrl}#/?platform=pc`;
  const psSiteUrl = `${CONFIG.siteUrl}#/?platform=ps5`;
  const siteButtonRow = (label = '🌐 Всі знижки на сайті', url: string = CONFIG.siteUrl): TelegramReplyMarkup => ({
    inline_keyboard: [[{ text: label, url }]],
  });

  const isLowestObservedPrice = (id: string, currentPrice: number, currency: string): boolean =>
    isObservedLowestPrice(priceHistory[id], currentPrice, currency);

  function formatSteamHeroDeal(deal: SteamGame): string {
    const lines = [
      `🎮 ${gameTitle(deal.title)}`,
      `🏷️ Знижка: <b>-${deal.discountPercent}%</b>`,
      `💰 Ціна: <s>${formatPrice(deal.originalPrice, deal.currency)}</s> ➡️ <b>${formatPrice(deal.discountPrice, deal.currency)}</b>`,
    ];
    if (deal.reviewPercent !== undefined && deal.reviewCount) {
      lines.push(`👍 Відгуки: <b>${deal.reviewPercent}%</b> (${formatReviewCount(deal.reviewCount)})`);
    }
    if (deal.platforms?.includes('mac')) {
      lines.push(deal.macSupport === 'apple_silicon' ? `🍎 Mac: <b>Apple Silicon</b>` : `🍎 Mac: macOS`);
    }
    if (isLowestObservedPrice(deal.id, deal.discountPrice, deal.currency)) {
      lines.push(`📉 <b>Найнижча ціна за 90 днів</b>`);
    }
    return lines.join('\n');
  }

  async function sendPhotoCards<T>(
    header: string,
    items: T[],
    footer: string,
    buildItem: (item: T) => string,
    receiptFor: (item: T) => OutboxReceipt,
    getPhotoUrl: (item: T) => string | undefined,
    getReplyMarkup: (item: T) => TelegramReplyMarkup,
    batchSiteButton?: { label: string; url: string },
  ) {
    const eligible = items.filter(item => !queuedKeys.has(receiptFor(item).key));
    if (eligible.length === 0) return;
    const safePhotoUrl = (item: T): string | undefined => {
      const url = getPhotoUrl(item);
      if (!url) return undefined;
      const rendered = `${buildItem(item)}\n\n`;
      return header.length + rendered.length + footer.length <= 1000 ? url : undefined;
    };
    const batches = buildTelegramBatches(eligible, header, footer, buildItem, TG_MESSAGE_LIMIT - 100, CONFIG.tgMaxDealsPerRun, safePhotoUrl);
    for (const batch of batches) {
      const receipts = batch.items.map(receiptFor);
      const replyMarkup = batch.items.length === 1
        ? getReplyMarkup(batch.items[0])
        : siteButtonRow(batchSiteButton?.label, batchSiteButton?.url);
      const queued = enqueueMessage(outbox, batch.text, receipts, now, batch.photoUrl, {
        replyMarkup,
        disableNotification: quietHours,
      });
      if (!queued) continue;
      for (const receipt of queued.receipts) queuedKeys.add(receipt.key);
      logger.info({ messageId: queued.id, count: queued.receipts.length }, 'queued durable Telegram card');
    }
  }

  // 1. Steam Freebies (PC — окремі картки з обкладинкою)
  if (newSteamFreeGames.length > 0) {
    await sendPhotoCards(
      `🎁 <b>БЕЗКОШТОВНО В STEAM (PC)!</b>\n\n`,
      newSteamFreeGames,
      `#pc #steam #безкоштовно`,
      (game) => `🎮 ${gameTitle(game.title)}\n💰 <b>БЕЗКОШТОВНО</b>`,
      (game) => ({ key: `steam_free_${game.id}`, entry: {
        title: game.title, price: 0, percent: 100, timestamp: now.toISOString(), type: 'free'
      } }),
      (game) => game.imageUrl,
      (game) => ({
        inline_keyboard: [[
          { text: '🎁 Забрати в Steam', url: game.url },
          { text: '🌐 PC знижки', url: pcSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PC знижки', url: pcSiteUrl },
    );
  }

  // 2. Steam Mega-Hits (PC — окремі картки з обкладинкою та рейтингом)
  if (newSteamMegaDeals.length > 0) {
    await sendPhotoCards(
      `🔥 <b>ХІТ-ЗНИЖКА В STEAM (PC)!</b>\n\n`,
      newSteamMegaDeals,
      `#pc #steam #знижки #хіт`,
      formatSteamHeroDeal,
      (deal) => ({ key: `steam_discount_${deal.id}`, entry: {
        title: deal.title, price: deal.discountPrice, percent: deal.discountPercent, timestamp: now.toISOString(), type: 'discount'
      } }),
      (deal) => deal.imageUrl,
      (deal) => ({
        inline_keyboard: [[
          { text: '🛒 Купити в Steam', url: deal.url },
          { text: '🌐 PC знижки', url: pcSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PC знижки', url: pcSiteUrl },
    );
  }

  // 3. Steam Regular Hot Deals (PC — окремі картки з обкладинкою)
  if (newSteamDigestDeals.length > 0) {
    await sendPhotoCards(
      `🔥 <b>ТОП ЗНИЖКА В STEAM (PC)!</b>\n\n`,
      newSteamDigestDeals,
      `#pc #steam #знижки`,
      formatSteamHeroDeal,
      (deal) => ({ key: `steam_discount_${deal.id}`, entry: {
        title: deal.title, price: deal.discountPrice, percent: deal.discountPercent, timestamp: now.toISOString(), type: 'discount'
      } }),
      (deal) => deal.imageUrl,
      (deal) => ({
        inline_keyboard: [[
          { text: '🛒 Купити в Steam', url: deal.url },
          { text: '🌐 PC знижки', url: pcSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PC знижки', url: pcSiteUrl },
    );
  }

  // 4. Steam Major DLC Deals (PC — окремі картки з обкладинкою)
  if (newSteamDlcDeals.length > 0) {
    await sendPhotoCards(
      `🧩 <b>ЗНИЖКА НА DLC У STEAM (PC)!</b>\n\n`,
      newSteamDlcDeals,
      `#pc #steam #dlc #знижки`,
      formatSteamHeroDeal,
      (deal) => ({ key: `steam_dlc_${deal.id}`, entry: {
        title: deal.title, price: deal.discountPrice, percent: deal.discountPercent, timestamp: now.toISOString(), type: 'dlc'
      } }),
      (deal) => deal.imageUrl,
      (deal) => ({
        inline_keyboard: [[
          { text: '🛒 Купити DLC в Steam', url: deal.url },
          { text: '🌐 PC знижки', url: pcSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PC знижки', url: pcSiteUrl },
    );
  }

  // 5. PS Plus Extra (PS5 — Новинки каталогу, окремі картки з обкладинкою)
  if (newPsExtraGames.length > 0) {
    await sendPhotoCards(
      `⭐ <b>НОВИНКА КАТАЛОГУ PS PLUS EXTRA (PS5)!</b>\n\n`,
      newPsExtraGames,
      `#ps5 #psplus #extra`,
      (game) => {
        const lines = [`🎮 ${gameTitle(game.title)}`];
        if (game.psPlusMonth) lines.push(`📅 ${escapeHtml(game.psPlusMonth)}`);
        lines.push(`⭐ Доступно у підписці PS Plus Extra`);
        const shortDesc = truncateText(game.description, 150);
        if (shortDesc) lines.push(`<i>${escapeHtml(shortDesc)}</i>`);
        return lines.join('\n');
      },
      (game) => ({ key: game.id, entry: {
        title: game.title, price: 0, percent: 0, timestamp: now.toISOString(), type: 'ps_extra'
      } }),
      (game) => game.imageUrl,
      (game) => ({
        inline_keyboard: [[
          { text: '🎮 Відкрити в PS Store', url: game.url },
          { text: '🌐 PS5 знижки', url: psSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PS5 пропозиції', url: psSiteUrl },
    );
  }

  // 6. PS Plus Extra / PS+ Subscriber Discounts (PS5 — окремі картки з обкладинкою)
  if (newPsPlusDeals.length > 0) {
    await sendPhotoCards(
      `⭐ <b>ЗНИЖКА З PS PLUS (PS5)!</b>\n\n`,
      newPsPlusDeals,
      `#ps5 #psplus #extra #знижки`,
      (deal) => {
        const currency = deal.currency ?? 'UAH';
        const orig = deal.originalPrice ?? deal.discountPrice ?? 0;
        const disc = deal.discountPrice ?? 0;
        const lines = [
          `🎮 ${gameTitle(deal.title)}`,
          `🏷️ Знижка: <b>-${deal.discountPercent ?? 0}%</b>`,
          `💰 Ціна: <s>${formatPrice(orig, currency)}</s> ➡️ <b>${formatPrice(disc, currency)}</b>`,
          `⭐ Знижка для підписників PS+`,
        ];
        if (typeof deal.discountPrice === 'number' && isLowestObservedPrice(deal.id, deal.discountPrice, currency)) {
          lines.push(`📉 <b>Найнижча ціна за 90 днів</b>`);
        }
        return lines.join('\n');
      },
      (deal) => ({ key: `ps_deal_${deal.id}`, entry: {
        title: deal.title, price: deal.discountPrice ?? 0, percent: deal.discountPercent ?? 0, timestamp: now.toISOString(), type: 'ps_deal'
      } }),
      (deal) => deal.imageUrl,
      (deal) => ({
        inline_keyboard: [[
          { text: '🛒 Купити в PS Store', url: deal.url },
          { text: '🌐 PS5 знижки', url: psSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PS5 знижки', url: psSiteUrl },
    );
  }

  // 7. PS5 Regular Deals (PS5 — окремі картки з обкладинкою)
  if (newPsDeals.length > 0) {
    await sendPhotoCards(
      `🎮 <b>ЗНИЖКА PLAYSTATION 5!</b>\n\n`,
      newPsDeals,
      `#ps5 #знижки`,
      (deal) => {
        const currency = deal.currency ?? 'UAH';
        const orig = deal.originalPrice ?? deal.discountPrice ?? 0;
        const disc = deal.discountPrice ?? 0;
        const lines = [
          `🎮 ${gameTitle(deal.title)}`,
          `🏷️ Знижка: <b>-${deal.discountPercent ?? 0}%</b>`,
          `💰 Ціна: <s>${formatPrice(orig, currency)}</s> ➡️ <b>${formatPrice(disc, currency)}</b>`,
        ];
        if (typeof deal.discountPrice === 'number' && isLowestObservedPrice(deal.id, deal.discountPrice, currency)) {
          lines.push(`📉 <b>Найнижча ціна за 90 днів</b>`);
        }
        return lines.join('\n');
      },
      (deal) => ({ key: `ps_deal_${deal.id}`, entry: {
        title: deal.title, price: deal.discountPrice ?? 0, percent: deal.discountPercent ?? 0, timestamp: now.toISOString(), type: 'ps_deal'
      } }),
      (deal) => deal.imageUrl,
      (deal) => ({
        inline_keyboard: [[
          { text: '🛒 Купити в PS Store', url: deal.url },
          { text: '🌐 PS5 знижки', url: psSiteUrl },
        ]],
      }),
      { label: '🌐 Всі PS5 знижки', url: psSiteUrl },
    );
  }

  // 8. Subscription arrivals: one digest per service, so a weekly batch is not a card per game.
  function sendDigest(
    header: string,
    footer: string,
    games: SubscriptionGame[],
    prefix: 'sub_gp_' | 'sub_gfn_',
    entry: (game: SubscriptionGame) => NotifiedItem,
  ) {
    if (games.length === 0) return;
    const line = (game: SubscriptionGame) => `🎮 <a href="${escapeHtml(game.url)}">${escapeHtml(truncateText(game.title, 100))}</a>`;
    const batches = buildTelegramBatches(games, header, footer, line, TG_MESSAGE_LIMIT - 100, CONFIG.subscriptions.tgMaxPerMessage);
    for (const batch of batches) {
      const receipts = batch.items.map((game) => ({ key: prefix + game.id, entry: entry(game) }));
      const queued = enqueueMessage(outbox, batch.text, receipts, now, undefined, {
        replyMarkup: siteButtonRow('🌐 Всі новинки підписок', `${CONFIG.siteUrl}#/?platform=subs`),
        disableNotification: quietHours,
      });
      if (!queued) continue;
      for (const receipt of queued.receipts) queuedKeys.add(receipt.key);
    }
  }
  sendDigest(`🟢 <b>НОВЕ У PC GAME PASS</b>\n\n`, `#pc #gamepass`, gamepassPlan.fresh, 'sub_gp_', gamepassPlan.entry);
  sendDigest(`☁️ <b>НОВЕ У GEFORCE NOW (Performance)</b>\n\n`, `#geforcenow`, gfnPlan.fresh, 'sub_gfn_', gfnPlan.entry);

  // Save updated data.
  const { lastUpdated, sourceUpdates } = resolveCatalogTimestamps({
    nowIso: now.toISOString(),
    oldData,
    steamUpdated,
    playstationUpdated,
    gamepassUpdated: gamepass.updated,
    geforcenowUpdated: geforcenow.updated,
  });
  if (psCatalog.updatedAt) sourceUpdates.playstation = psCatalog.updatedAt;
  else if (playstationUpdated) delete sourceUpdates.playstation;

  const newData: DealsData = {
    lastUpdated,
    sourceUpdates,
    steam,
    playstation,
    gamepass: gamepass.games,
    geforcenow: geforcenow.games,
    notifiedHistory,
  };

  // State files first: deals.json stops carrying them once it is replaced.
  await writeJsonAtomically(PRICE_HISTORY_PATH, priceHistory);
  await writeJsonAtomically(PS_SOURCES_PATH, psCatalog.sources);
  await writeJsonAtomically(DEALS_PATH, newData);
  logger.info(`✅ Saved new data to ${DEALS_PATH}`);

  await writeJsonAtomically(OUTBOX_PATH, outbox);

  await saveHistory();
  logger.info(`✅ Saved notified history to ${HISTORY_PATH}`);

  const catalogSources = [
    { name: 'Steam', count: steam.length, updatedAt: sourceUpdates.steam },
    { name: 'PC Game Pass', count: gamepass.games.length, updatedAt: sourceUpdates.gamepass },
    { name: 'GeForce NOW', count: geforcenow.games.length, updatedAt: sourceUpdates.geforcenow },
    ...Object.entries(psResults).map(([name, result]) => {
      const snapshot = psCatalog.sources[name as keyof typeof psCatalog.sources];
      return { name: `PS5 ${name}`, count: snapshot?.games.length, updatedAt: snapshot?.updatedAt, fetched: result.status === 'fulfilled' };
    }),
  ];
  logger.info({ catalogSources }, 'catalog source status');
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      await fs.promises.appendFile(process.env.GITHUB_STEP_SUMMARY, [
        '### Sales catalog freshness',
        '',
        '| Source | Entries | Last successful refresh (UTC) |',
        '| --- | ---: | --- |',
        ...catalogSources.map(({ name, count, updatedAt }) => `| ${name} | ${count ?? '—'} | ${updatedAt || '—'} |`),
        '',
        '',
      ].join('\n'));
    } catch (err) {
      logger.warn({ err: sanitizeLog(err) }, 'could not write catalog job summary');
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let shuttingDown = false;
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.on(sig, () => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.warn({ sig }, 'received shutdown signal, exiting');
      process.exit(143);
    });
  }

  const command = process.argv[2] ?? '--prepare';
  const task = command === '--prepare'
    ? runPrepare()
    : runOutboxCommand(process.argv.slice(2));
  task.catch(err => {
    logger.error({ err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err) }, 'critical error running fetcher');
    process.exit(1);
  });
}
