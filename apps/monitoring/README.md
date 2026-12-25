# PyMon NOC — встановлення

Платформа моніторингу інфраструктури (Go). **Сервер — Ubuntu 24/25/26** (amd64/arm64);
ноди можуть бути Linux (`node_exporter`) і Windows (`windows_exporter`).

## Встановлення / оновлення (одна команда)

```bash
curl -sSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh | sudo bash
```

Та сама команда і встановлює, і оновлює: конфіг (`/etc/pymon/config.yml`), база, користувачі
й пароль **зберігаються**; замінюється лише бінарник, а старий лишається як `pymon.old`
(відкат).

Конкретна версія:

```bash
curl -sSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh | sudo env PYMON_VERSION=3.6.7 bash
```

## Перевірка підпису Sigstore

Реліз [Monitoring 3.6.7](https://github.com/ajjs1ajjs/dist/releases/tag/monitoring-v3.6.7)
містить Sigstore bundles для Linux amd64 і arm64. Для перевірки потрібен
довірений Cosign. Цю версію перевірено з Cosign 3.1.7.

Запустіть перевірку без встановлення на Ubuntu:

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh \
  | env PYMON_VERSION=3.6.7 PYMON_VERIFY_ONLY=1 DIST_REQUIRE_SIGNATURE=1 bash
```

Для встановлення з обовʼязковим підписом приберіть `PYMON_VERIFY_ONLY=1`
і запустіть `env` через `sudo`. Інсталятор перевіряє суму і підпис до зміни
конфігурації, бази або служби. Звичайні встановлення перевіряють SHA-256.

## Що робить скрипт

- Визначає архітектуру (`amd64`/`arm64`) і резолвить найновіший реліз `monitoring-v*` у
  цьому репозиторії (не `/releases/latest` — репозиторій спільний для кількох продуктів).
- Перевіряє **SHA-256** з `checksums.txt` — fail-closed (`PYMON_SKIP_CHECKSUM=1` — лише для
  air-gapped дзеркал).
- Ставить systemd-юніт із hardening і створює пароль адміна (показує один раз).

## Ліцензія

Сервіс fail-closed перевіряє ліцензію при кожному старті: без неї він не запускається.
Інсталятор пропонує активувати її одразу — ключ (`AK-…`). Paid-ключ надходить після
підтвердженої покупки; Work/Admin/Test видаються вручну.
Пропустити безпечно: оновлення відкочується на попередню версію (сервіс далі працює),
свіже встановлення лишається зупиненим — без циклу перезапусків.

Неінтерактивно:

```bash
curl -sSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/monitoring/install.sh | sudo PYMON_LICENSE_KEY=AK-XXXX-XXXX-XXXX bash
```

Керування: `sudo pymon license status` (або `activate`).

## Файли

- [`install.sh`](install.sh) — інсталятор/оновлювач (Ubuntu).
- [`config.example.yml`](config.example.yml) — зразок конфіга (копіюється при першому встановленні).

Вихідний код — у приватному репозиторії.
