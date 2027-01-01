import path from 'path';
import pino from 'pino';

const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'fetch-deals', runId },
});

export const CONFIG = {
  dealsDir: process.env.DEALS_DIR ?? path.join(process.cwd(), 'public', 'data'),
  siteUrl: 'https://ajjs1ajjs.github.io/dist/sales/',
  botSettingsUrl: process.env.BOT_SETTINGS_URL ?? 'https://sales-bot.yaroslav-andreichuk.workers.dev/notification-settings',
  freeGameCooldownMs: 14 * 24 * 60 * 60 * 1000,
  discountCooldownMs: 30 * 24 * 60 * 60 * 1000,
  historyRetentionMs: 30 * 24 * 60 * 60 * 1000,
  tgMessageLimit: 4000,
  minDiscountPercent: 30,
  topSellerMinDiscountPercent: 25,
  popularTopLimit: 40,
  tgMaxDealsPerRun: 7,
  tgMaxMegaCardsPerRun: 3,
  tgMaxDlcPerRun: 5,
  tgTimeoutMs: 10000,
  fetchTimeoutMs: 30000,
  fetchRetries: 3,
  fetchRetryDelayMs: 2000,
  searchPages: 2,
  searchCount: 100,
  dlcSearchCount: 60,
  steamQuality: {
    minReviewPercent: 70,
    minReviewCount: 500,
    newReleaseDays: 45,
    newReleaseMinReviews: 100,
    popularMinReviewPercent: 65,
    popularMinReviewCount: 100,
    dlcMinDiscountPercent: 25,
    dlcMinReviewCount: 300,
    dlcMinReviewPercent: 70,
    dlcMinOriginalPriceUah: 120,
  },
  macSearchCount: 100,
  macAppleSiliconMaxChecks: 30,
  playstation: {
    minDiscountPercent: 25,
    historyRetentionMs: 120 * 24 * 60 * 60 * 1000,
    tgMaxDealsPerRun: 7,
  },
  subscriptions: {
    // Long enough that a game sitting in a list is not announced twice.
    historyRetentionMs: 365 * 24 * 60 * 60 * 1000,
    tgMaxPerMessage: 15,
  },
} as const;

export const DEALS_DIR = CONFIG.dealsDir;
export const DEALS_PATH = path.join(DEALS_DIR, 'deals.json');
export const HISTORY_PATH = path.join(DEALS_DIR, 'notified-history.json');
export const OUTBOX_PATH = path.join(DEALS_DIR, 'notification-outbox.json');
export const PRICE_HISTORY_PATH = path.join(DEALS_DIR, 'price-history.json');
export const PS_SOURCES_PATH = path.join(DEALS_DIR, 'ps-sources-state.json');

export const FREE_GAME_COOLDOWN_MS = CONFIG.freeGameCooldownMs;
export const DISCOUNT_COOLDOWN_MS = CONFIG.discountCooldownMs;
export const TG_MESSAGE_LIMIT = CONFIG.tgMessageLimit;

/** Strip CR/LF to prevent log forgery from upstream game titles. */
export const sanitizeLog = (v: unknown): string =>
  String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500);

/** Finite-number coercion: Number() passes Infinity through ||0, which then
 * poisons discount math (1 - x/Inf = NaN). Clamp non-finite to the default. */
export const finiteOr = (v: number, dflt: number): number =>
  Number.isFinite(v) ? v : dflt;
