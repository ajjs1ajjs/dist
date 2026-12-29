import fs from 'fs';
import { CONFIG, logger, sanitizeLog } from './config';
import { DEFAULT_NOTIFICATION_SETTINGS, normalizeNotificationSettings } from './collector-core';
import type { NotificationSettings } from './collector-core';
import type { NotifiedItem } from './types';

export const PAGES_DATA_URL = 'https://ajjs1ajjs.github.io/dist/sales/data';
export const HISTORY_REMOTE_URL = `${PAGES_DATA_URL}/notified-history.json`;

/** Read a state file that may not exist yet. One that exists but is unusable stops the run. */
export function readStateObject<T>(filePath: string, label: string): T | undefined {
  if (!fs.existsSync(filePath)) return undefined;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as T;
  } catch (err) {
    throw new Error(`Previous ${label} is unreadable; refusing to overwrite it`, { cause: err });
  }
}

type HistoryLogger = {
  info: (msg: string) => void;
  error: (obj: unknown, msg: string) => void;
};

/** Keep only well-formed history entries; drop legacy epic, gamepass, xbox_new, gp_new, gp_popular, gfn_new, and ps_essential keys. */
export function coerceHistory(parsed: unknown): Record<string, NotifiedItem> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, NotifiedItem> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const item = v as Record<string, unknown>;
    if (typeof item.timestamp !== 'string' || Number.isNaN(new Date(item.timestamp).getTime())) continue;
    if (typeof item.type !== 'string' || typeof item.title !== 'string') continue;
    // Старі epic/gamepass/xbox/gfn/ps_essential-ключі чистимо: джерел більше нема, історію не тягнемо.
    if (
      k.startsWith('epic_') ||
      k.startsWith('gamepass_') ||
      k.startsWith('xbox_new_') ||
      k.startsWith('gp_new_') ||
      k.startsWith('gp_popular_') ||
      k.startsWith('gfn_new_') ||
      k.startsWith('ps_essential_')
    ) continue;
    out[k] = item as unknown as NotifiedItem;
  }
  return out;
}

export interface HistorySource {
  readLocal: () => string | undefined;
  readRemote: () => Promise<unknown | undefined>;
}

/**
 * Load the notification history without ever turning a corrupt file into an
 * empty one. An unreadable local file is recovered from the published copy; if
 * that also fails the run is aborted, because "history unreadable" must not be
 * treated as "nothing was ever notified" — that would re-send the whole catalog.
 */
export async function loadNotifiedHistory(
  source: HistorySource,
  log: HistoryLogger,
): Promise<Record<string, NotifiedItem>> {
  const localRaw = source.readLocal();
  if (localRaw !== undefined) {
    try {
      const history = coerceHistory(JSON.parse(localRaw));
      log.info('Loaded notified history from local path.');
      return history;
    } catch (err) {
      log.error(
        { err: err instanceof Error ? err.message : String(err) },
        'failed to parse local notified-history.json; attempting remote recovery',
      );
    }
  }

  let remote: unknown | undefined;
  try {
    remote = await source.readRemote();
  } catch {
    log.info('⚠️ Could not fetch remote notified history.');
  }
  if (remote !== undefined) {
    log.info('✅ Loaded notified history from GitHub Pages.');
    return coerceHistory(remote);
  }

  if (localRaw !== undefined) {
    throw new Error(
      'notified-history.json is corrupt and no remote copy is available; refusing to run to avoid mass re-notification',
    );
  }

  log.info('⚠️ Could not fetch notified history from GitHub Pages, starting fresh.');
  return {};
}

export async function loadNotificationSettings(
  previous: NotificationSettings | undefined,
  read: typeof fetch = fetch,
  url = CONFIG.botSettingsUrl,
): Promise<NotificationSettings | undefined> {
  if (!url) return { ...DEFAULT_NOTIFICATION_SETTINGS };
  try {
    const res = await read(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const settings = normalizeNotificationSettings(await res.json());
    if (!settings) throw new Error('Invalid bot notification settings');
    logger.info({ notificationSettings: settings }, 'loaded bot notification settings');
    return settings;
  } catch (err) {
    logger.warn({ err: sanitizeLog(err), hasPrevious: !!previous }, previous
      ? 'bot notification settings unavailable; keeping last valid settings'
      : 'bot notification settings unavailable; skipping new Telegram notifications');
    if (!previous && process.env.GITHUB_ACTIONS === 'true') {
      console.log('::warning::Bot notification settings unavailable; new Telegram notifications were skipped.');
    }
    return previous;
  }
}
