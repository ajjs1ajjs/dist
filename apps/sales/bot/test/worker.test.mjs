import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const ADMIN = 42;
let sent;

globalThis.fetch = async (url, init) => {
  sent.push({ method: url.split('/').pop(), body: JSON.parse(init.body) });
  return new Response('{}', { status: 200 });
};

function fakeD1(sqlite) {
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    run: async () => { sqlite.prepare(sql).run(...args); },
  });
  return { prepare: statement };
}

// The table as it exists in production before subscriptions got their own flags.
function oldDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE notification_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    steam INTEGER NOT NULL DEFAULT 1,
    steam_os TEXT NOT NULL DEFAULT 'all' CHECK (steam_os IN ('all', 'windows', 'mac')),
    steam_dlc INTEGER NOT NULL DEFAULT 1,
    ps5_extra INTEGER NOT NULL DEFAULT 1,
    ps5_deals INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
  )`);
  sqlite.exec("INSERT INTO notification_settings VALUES (1, 0, 'mac', 1, 1, 0, '2026-12-30T00:00:00.000Z')");
  return sqlite;
}

// A fresh module per test, like a fresh Worker isolate.
let isolate = 0;
async function startBot(sqlite) {
  const { default: worker } = await import(`../src/worker.js?isolate=${isolate++}`);
  const env = { DB: fakeD1(sqlite), BOT_TOKEN: 't', ADMIN_IDS: String(ADMIN), WEBHOOK_SECRET: 's' };
  const post = (update) => worker.fetch(new Request('https://bot.test/webhook', {
    method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 's' }, body: JSON.stringify(update),
  }), env);
  return {
    settings: async () => (await worker.fetch(new Request('https://bot.test/notification-settings'), env)).json(),
    press: (data) => post({ callback_query: { id: 'c', from: { id: ADMIN }, data, message: { message_id: 1, chat: { id: ADMIN } } } }),
    say: (text) => post({ message: { text, from: { id: ADMIN }, chat: { id: ADMIN, type: 'private' } } }),
  };
}

const flags = async (bot) => {
  const { gamepass, geforcenow } = await bot.settings();
  return { gamepass, geforcenow };
};

describe('subscription notification switches', () => {
  beforeEach(() => { sent = []; });

  it('adds them as enabled to an existing database and keeps the saved choices', async () => {
    const bot = await startBot(oldDatabase());
    const settings = await bot.settings();
    assert.equal(settings.steam, false);
    assert.equal(settings.steamOs, 'mac');
    assert.equal(settings.ps5Deals, false);
    assert.deepEqual(await flags(bot), { gamepass: true, geforcenow: true });
  });

  it('creates them for an empty database', async () => {
    const bot = await startBot(new DatabaseSync(':memory:'));
    assert.deepEqual(await flags(bot), { gamepass: true, geforcenow: true });
  });

  it('toggles each service from its button and survives a restart', async () => {
    const sqlite = oldDatabase();
    const bot = await startBot(sqlite);
    await bot.press('toggle:gamepass');
    assert.deepEqual(await flags(bot), { gamepass: false, geforcenow: true });
    await bot.press('toggle:geforcenow');
    assert.deepEqual(await flags(await startBot(sqlite)), { gamepass: false, geforcenow: false });

    const menu = sent.findLast((call) => call.method === 'editMessageText').body;
    const buttons = menu.reply_markup.inline_keyboard.flat().map((button) => button.text);
    assert.ok(buttons.includes('❌ Game Pass'), buttons.join(' | '));
    assert.ok(buttons.includes('❌ GeForce NOW'), buttons.join(' | '));
    assert.match(menu.text, /PC Game Pass/);
    assert.match(menu.text, /GeForce NOW/);
  });

  it('accepts text commands', async () => {
    const bot = await startBot(oldDatabase());
    await bot.say('/gamepass off');
    await bot.say('/gfn off');
    assert.deepEqual(await flags(bot), { gamepass: false, geforcenow: false });
    await bot.say('/gfn on');
    assert.deepEqual(await flags(bot), { gamepass: false, geforcenow: true });
  });

  it('turns them off for the "only" presets and back on for "all"', async () => {
    const bot = await startBot(oldDatabase());
    for (const narrow of [() => bot.press('preset:steam_only'), () => bot.press('preset:ps5_only'), () => bot.say('/only mac')]) {
      await bot.press('preset:all');
      assert.deepEqual(await flags(bot), { gamepass: true, geforcenow: true });
      await narrow();
      assert.deepEqual(await flags(bot), { gamepass: false, geforcenow: false });
    }
  });
});
