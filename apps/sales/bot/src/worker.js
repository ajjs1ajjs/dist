/**
 * Game Sales Aggregator — Telegram filter bot (Cloudflare Worker + D1).
 *
 * Manages persistent notification filters in D1 (`notification_settings`, row id=1):
 *   - steam (bool)
 *   - steam_os ('all' | 'windows' | 'mac')
 *   - steam_dlc (bool)
 *   - ps5_extra (bool)
 *   - ps5_deals (bool)
 *   - gamepass (bool)
 *   - geforcenow (bool)
 *
 * Endpoints:
 *   - POST /webhook                — Telegram bot updates (verified by WEBHOOK_SECRET + ADMIN_IDS)
 *   - GET  /notification-settings  — Public read-only filter JSON consumed by sales-scheduler.yml
 *   - GET  /health                 — Health check
 *
 * Required secrets/bindings (already configured on `sales-bot`):
 *   - BOT_TOKEN, ADMIN_IDS, WEBHOOK_SECRET (secret_text)
 *   - DB (D1 database binding)
 *   - PUBLIC_BASE_URL, BOT_BASE_URL (plain_text)
 */

const DEFAULT_SETTINGS = {
  steam: true,
  steamOs: 'all',
  steamDlc: true,
  ps5Extra: true,
  ps5Deals: true,
  gamepass: true,
  geforcenow: true,
  updatedAt: '',
};

const SUBSCRIPTIONS_OFF = { gamepass: false, geforcenow: false };
const EVERYTHING = { steam: true, steamOs: 'all', steamDlc: true, ps5Extra: true, ps5Deals: true, gamepass: true, geforcenow: true };

const VALID_STEAM_OS = new Set(['all', 'windows', 'mac']);
const OS_CYCLE = ['all', 'windows', 'mac'];
const OS_LABELS = {
  all: 'Усі ОС',
  windows: 'Windows',
  mac: 'Mac',
};

const TG_TIMEOUT_MS = 8_000;
let schemaReady = false;

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = va.length ^ vb.length;
  for (let i = 0; i < va.length && i < vb.length; i++) {
    diff |= va[i] ^ vb[i];
  }
  return diff === 0;
}

function parseAdminIds(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return new Set();
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s)),
  );
}

function isAdminUser(fromId, env) {
  if (fromId === undefined || fromId === null) return false;
  const admins = parseAdminIds(env.ADMIN_IDS);
  return admins.has(String(fromId));
}

function normalizeRow(row) {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    steam: Boolean(row.steam),
    steamOs: VALID_STEAM_OS.has(row.steam_os) ? row.steam_os : 'all',
    steamDlc: Boolean(row.steam_dlc),
    ps5Extra: Boolean(row.ps5_extra),
    ps5Deals: Boolean(row.ps5_deals),
    gamepass: Boolean(row.gamepass),
    geforcenow: Boolean(row.geforcenow),
    updatedAt: typeof row.updated_at === 'string' ? row.updated_at : '',
  };
}

async function ensureSettingsTable(db) {
  if (schemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS notification_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        steam INTEGER NOT NULL DEFAULT 1,
        steam_os TEXT NOT NULL DEFAULT 'all' CHECK (steam_os IN ('all', 'windows', 'mac')),
        steam_dlc INTEGER NOT NULL DEFAULT 1,
        ps5_extra INTEGER NOT NULL DEFAULT 1,
        ps5_deals INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
    )
    .run();
  // Columns added after the table first went live. SQLite has no ADD COLUMN IF NOT EXISTS.
  for (const column of ['gamepass', 'geforcenow']) {
    try {
      await db.prepare(`ALTER TABLE notification_settings ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 1`).run();
    } catch (err) {
      if (!/duplicate column/i.test(String(err?.message))) throw err;
    }
  }
  schemaReady = true;
}

async function getSettings(db) {
  await ensureSettingsTable(db);
  const row = await db
    .prepare(
      'SELECT steam, steam_os, steam_dlc, ps5_extra, ps5_deals, gamepass, geforcenow, updated_at FROM notification_settings WHERE id = 1',
    )
    .first();
  if (row) return normalizeRow(row);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO notification_settings (id, steam, steam_os, steam_dlc, ps5_extra, ps5_deals, updated_at)
       VALUES (1, 1, 'all', 1, 1, 1, ?)`,
    )
    .bind(now)
    .run();
  return { ...DEFAULT_SETTINGS, updatedAt: now };
}

async function saveSettings(db, next) {
  await ensureSettingsTable(db);
  const now = new Date().toISOString();
  const normalized = {
    steam: Boolean(next.steam),
    steamOs: VALID_STEAM_OS.has(next.steamOs) ? next.steamOs : 'all',
    steamDlc: Boolean(next.steamDlc),
    ps5Extra: Boolean(next.ps5Extra),
    ps5Deals: Boolean(next.ps5Deals),
    gamepass: Boolean(next.gamepass),
    geforcenow: Boolean(next.geforcenow),
    updatedAt: now,
  };
  await db
    .prepare(
      `INSERT INTO notification_settings (id, steam, steam_os, steam_dlc, ps5_extra, ps5_deals, gamepass, geforcenow, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         steam = excluded.steam,
         steam_os = excluded.steam_os,
         steam_dlc = excluded.steam_dlc,
         ps5_extra = excluded.ps5_extra,
         ps5_deals = excluded.ps5_deals,
         gamepass = excluded.gamepass,
         geforcenow = excluded.geforcenow,
         updated_at = excluded.updated_at`,
    )
    .bind(
      normalized.steam ? 1 : 0,
      normalized.steamOs,
      normalized.steamDlc ? 1 : 0,
      normalized.ps5Extra ? 1 : 0,
      normalized.ps5Deals ? 1 : 0,
      normalized.gamepass ? 1 : 0,
      normalized.geforcenow ? 1 : 0,
      normalized.updatedAt,
    )
    .run();
  return normalized;
}

function flagIcon(enabled) {
  return enabled ? '✅' : '❌';
}

function formatSettingsText(settings) {
  const lines = [
    '⚙️ <b>Фільтр сповіщень у Telegram-каналі</b>',
    '',
    `🖥 <b>Steam:</b> ${flagIcon(settings.steam)} ${settings.steam ? 'Увімкнено' : 'Вимкнено'}`,
    `💻 <b>Steam ОС:</b> ${OS_LABELS[settings.steamOs] || 'Усі ОС'}`,
    `🧩 <b>Steam DLC:</b> ${flagIcon(settings.steamDlc)} ${settings.steamDlc ? 'Увімкнено' : 'Вимкнено'}`,
    `⭐ <b>PS5 · PS Plus Extra:</b> ${flagIcon(settings.ps5Extra)} ${settings.ps5Extra ? 'Увімкнено' : 'Вимкнено'}`,
    `🎮 <b>PS5 · Знижки:</b> ${flagIcon(settings.ps5Deals)} ${settings.ps5Deals ? 'Увімкнено' : 'Вимкнено'}`,
    `🟢 <b>Новинки PC Game Pass:</b> ${flagIcon(settings.gamepass)} ${settings.gamepass ? 'Увімкнено' : 'Вимкнено'}`,
    `☁️ <b>Новинки GeForce NOW:</b> ${flagIcon(settings.geforcenow)} ${settings.geforcenow ? 'Увімкнено' : 'Вимкнено'}`,
    '',
    '<i>Зміни зберігаються одразу і діють на наступному запуску збирача. Сайт завжди показує всі пропозиції.</i>',
  ];
  if (settings.updatedAt) {
    const shortTs = settings.updatedAt.slice(0, 16).replace('T', ' ') + ' UTC';
    lines.push(`<code>Оновлено: ${shortTs}</code>`);
  }
  return lines.join('\n');
}

function buildKeyboard(settings, publicBaseUrl) {
  const siteUrl = publicBaseUrl || 'https://ajjs1ajjs.github.io/dist/sales/';
  return {
    inline_keyboard: [
      [
        { text: `${flagIcon(settings.steam)} Steam`, callback_data: 'toggle:steam' },
        { text: `ОС: ${OS_LABELS[settings.steamOs] || 'Усі ОС'}`, callback_data: 'cycle:steam_os' },
      ],
      [
        { text: `${flagIcon(settings.steamDlc)} Steam DLC`, callback_data: 'toggle:steam_dlc' },
      ],
      [
        { text: `${flagIcon(settings.ps5Extra)} PS+ Extra`, callback_data: 'toggle:ps5_extra' },
        { text: `${flagIcon(settings.ps5Deals)} PS5 знижки`, callback_data: 'toggle:ps5_deals' },
      ],
      [
        { text: `${flagIcon(settings.gamepass)} Game Pass`, callback_data: 'toggle:gamepass' },
        { text: `${flagIcon(settings.geforcenow)} GeForce NOW`, callback_data: 'toggle:geforcenow' },
      ],
      [
        { text: '🖥 Тільки Steam', callback_data: 'preset:steam_only' },
        { text: '🎮 Тільки PS5', callback_data: 'preset:ps5_only' },
        { text: '✅ Усе', callback_data: 'preset:all' },
      ],
      [
        { text: '🌐 Відкрити сайт', url: siteUrl },
      ],
    ],
  };
}

function applyAction(current, action) {
  switch (action) {
    case 'toggle:steam':
      return { ...current, steam: !current.steam };
    case 'toggle:steam_dlc':
      return { ...current, steamDlc: !current.steamDlc };
    case 'toggle:ps5_extra':
      return { ...current, ps5Extra: !current.ps5Extra };
    case 'toggle:ps5_deals':
      return { ...current, ps5Deals: !current.ps5Deals };
    case 'toggle:gamepass':
      return { ...current, gamepass: !current.gamepass };
    case 'toggle:geforcenow':
      return { ...current, geforcenow: !current.geforcenow };
    case 'cycle:steam_os': {
      const idx = OS_CYCLE.indexOf(current.steamOs);
      const nextOs = OS_CYCLE[(idx + 1) % OS_CYCLE.length];
      return { ...current, steamOs: nextOs };
    }
    case 'preset:steam_only':
      return { ...current, steam: true, ps5Extra: false, ps5Deals: false, ...SUBSCRIPTIONS_OFF };
    case 'preset:ps5_only':
      return { ...current, steam: false, ps5Extra: true, ps5Deals: true, ...SUBSCRIPTIONS_OFF };
    case 'preset:all':
      return { ...current, ...EVERYTHING };
    default:
      return null;
  }
}

function parseTextCommand(rawText) {
  const cleaned = String(rawText || '').trim();
  if (!cleaned.startsWith('/')) return null;
  const parts = cleaned.split(/\s+/);
  const cmd = parts[0].split('@')[0].toLowerCase();
  const arg = (parts[1] || '').toLowerCase();

  if (['/start', '/menu', '/filter', '/filters', '/status', '/settings', '/help'].includes(cmd)) {
    return { kind: 'show' };
  }
  if (cmd === '/all') return { kind: 'update', apply: (s) => ({ ...s, ...EVERYTHING }) };
  if (cmd === '/only') {
    if (arg === 'steam' || arg === 'pc') return { kind: 'update', apply: (s) => ({ ...s, steam: true, steamOs: 'all', ps5Extra: false, ps5Deals: false, ...SUBSCRIPTIONS_OFF }) };
    if (arg === 'windows' || arg === 'win') return { kind: 'update', apply: (s) => ({ ...s, steam: true, steamOs: 'windows', ps5Extra: false, ps5Deals: false, ...SUBSCRIPTIONS_OFF }) };
    if (arg === 'mac' || arg === 'macos') return { kind: 'update', apply: (s) => ({ ...s, steam: true, steamOs: 'mac', ps5Extra: false, ps5Deals: false, ...SUBSCRIPTIONS_OFF }) };
    if (arg === 'ps5' || arg === 'ps') return { kind: 'update', apply: (s) => ({ ...s, steam: false, ps5Extra: true, ps5Deals: true, ...SUBSCRIPTIONS_OFF }) };
    return { kind: 'show' };
  }
  const onOff = arg === 'on' || arg === '1' || arg === 'true' ? true : arg === 'off' || arg === '0' || arg === 'false' ? false : null;
  if (cmd === '/steam' && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, steam: onOff }) };
  if (cmd === '/dlc' && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, steamDlc: onOff }) };
  if ((cmd === '/ps5' || cmd === '/ps') && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, ps5Extra: onOff, ps5Deals: onOff }) };
  if (cmd === '/ps_extra' && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, ps5Extra: onOff }) };
  if (cmd === '/ps_deals' && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, ps5Deals: onOff }) };
  if (cmd === '/gamepass' && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, gamepass: onOff }) };
  if ((cmd === '/gfn' || cmd === '/geforcenow') && onOff !== null) return { kind: 'update', apply: (s) => ({ ...s, geforcenow: onOff }) };
  if (cmd === '/os' && VALID_STEAM_OS.has(arg)) return { kind: 'update', apply: (s) => ({ ...s, steamOs: arg }) };
  return { kind: 'show' };
}

async function callTelegram(env, method, payload) {
  const token = env.BOT_TOKEN;
  if (!token) throw new Error('BOT_TOKEN is missing');
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TG_TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.log(JSON.stringify({ level: 'warn', event: 'telegram_api_error', method, status: res.status, body: body.slice(0, 200) }));
  }
  return res.ok;
}

async function handleWebhook(request, env) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  const secret = env.WEBHOOK_SECRET;
  const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!secret || !(await constantTimeEqual(headerSecret, secret))) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  if (update?.callback_query) {
    const cq = update.callback_query;
    const fromId = cq.from?.id;
    const chatId = cq.message?.chat?.id;
    const messageId = cq.message?.message_id;

    if (!isAdminUser(fromId, env)) {
      await callTelegram(env, 'answerCallbackQuery', {
        callback_query_id: cq.id,
        text: '⛔ Доступ лише для адміністратора.',
        show_alert: true,
      });
      return jsonResponse({ ok: true });
    }

    const current = await getSettings(env.DB);
    const updatedCandidate = applyAction(current, cq.data);
    const next = updatedCandidate ? await saveSettings(env.DB, updatedCandidate) : current;

    await callTelegram(env, 'answerCallbackQuery', {
      callback_query_id: cq.id,
      text: updatedCandidate ? '✅ Збережено' : 'Оновлено',
    });

    if (chatId && messageId) {
      await callTelegram(env, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: formatSettingsText(next),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: buildKeyboard(next, env.PUBLIC_BASE_URL),
      });
    }
    return jsonResponse({ ok: true });
  }

  if (update?.message?.text && update.message.chat?.type === 'private') {
    const msg = update.message;
    const fromId = msg.from?.id;
    const chatId = msg.chat.id;

    if (!isAdminUser(fromId, env)) {
      await callTelegram(env, 'sendMessage', {
        chat_id: chatId,
        text: '⛔ Цей бот керує налаштуваннями каналу. Доступ лише для адміністратора.',
      });
      return jsonResponse({ ok: true });
    }

    const parsed = parseTextCommand(msg.text);
    const current = await getSettings(env.DB);
    const next = parsed?.kind === 'update' ? await saveSettings(env.DB, parsed.apply(current)) : current;

    await callTelegram(env, 'sendMessage', {
      chat_id: chatId,
      text: formatSettingsText(next),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: buildKeyboard(next, env.PUBLIC_BASE_URL),
    });
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ ok: true });
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === '/health') {
        return jsonResponse({ ok: true, service: 'sales-bot' });
      }
      if (url.pathname === '/notification-settings' && request.method === 'GET') {
        const settings = await getSettings(env.DB);
        return jsonResponse(settings);
      }
      if (url.pathname === '/webhook') {
        return await handleWebhook(request, env);
      }
      if (url.pathname === '/' && request.method === 'GET') {
        return jsonResponse({
          ok: true,
          service: 'sales-bot',
          site: env.PUBLIC_BASE_URL || 'https://ajjs1ajjs.github.io/dist/sales/',
        });
      }
      return new Response('Not found', { status: 404 });
    } catch (err) {
      console.log(JSON.stringify({
        level: 'error',
        event: 'unhandled_error',
        message: err instanceof Error ? err.message : String(err),
      }));
      return jsonResponse({ error: 'Internal error' }, 500);
    }
  },
};
