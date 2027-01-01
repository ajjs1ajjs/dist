# sales-bot — Telegram filter control worker

Cloudflare Worker (`https://sales-bot.yaroslav-andreichuk.workers.dev`) backed by D1 (`notification_settings`, row `id = 1`).

## Commands & Inline Buttons
Send `/filter` (or `/start`, `/status`, `/menu`) to the bot in private chat to toggle:
- **Steam** (`on` / `off`)
- **Steam OS** (`all` / `windows` / `mac`)
- **Steam DLC** (`on` / `off`)
- **PS5 · PS Plus Extra** (`on` / `off`)
- **PS5 · Deals** (`on` / `off`)
- **PC Game Pass new arrivals** (`on` / `off`)
- **GeForce NOW new arrivals** (`on` / `off`)
- Quick presets: **Тільки Steam**, **Тільки PS5**, **Усе**

Text shortcuts: `/only steam`, `/only ps5`, `/only mac`, `/only windows`, `/all`, `/steam on|off`, `/ps5 on|off`, `/ps_extra on|off`, `/ps_deals on|off`, `/dlc on|off`, `/gamepass on|off`, `/gfn on|off`, `/os all|windows|mac`.

## Endpoints
- `POST /webhook` — Telegram webhook (protected by `WEBHOOK_SECRET` + `ADMIN_IDS`)
- `GET /notification-settings` — public read-only JSON flags read by `sales-scheduler.yml`
- `GET /health` — health check
