# BCK Enterprise Backup — встановлення та оновлення

Корпоративна система резервного копіювання та аварійного відновлення інфраструктури (Veeam / Nakivo alternative), написана на **Rust**.

Повний стек компонентів в одному рішенні:
- **`bckd`** — центральний системний демон планування та координації завдань
- **`bck-agent`** — високоефективний агент резервного копіювання на хостах
- **`bck`** — CLI-утиліта повнофункціонального адміністрування
- **`bck-proxy`** — захищений проксі-тунель передачі потоків даних
- **Веб-панель** — сучасна консоль моніторингу та керування задачами відновлення

**Підтримувані платформи:** Ubuntu Linux 24.04 / 25.04 / 26.04 (`x86_64`).

---

## Швидке встановлення / оновлення (одна команда)

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh | sudo bash
```

> **Автоматичне оновлення:** та сама команда виконує й оновлення версії. Конфігурації (`/etc/bck`), бази метаданих, налаштування користувачів та збережені сховища бекапів (`/var/lib/bck`) **повністю зберігаються** — замінюються лише виконувані бінарники та веб-інтерфейс.

### Встановлення конкретної версії

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh | sudo env BCK_VERSION=0.10.46 bash
```

---

## Ключові можливості

| Напрямок | Можливості |
|---|---|
| **Двигун бекапів** | Потоковий сканер → chunker (XXH3) → дедуплікація (SHA-256) → стиснення (LZ4/Zstd) → шифрування (AES-256-GCM / ChaCha20-Poly1305) |
| **Сховища (Storage)** | Локальні диски, S3-сумісні сховища (SigV4, MinIO, AWS), Azure Blob, Google Cloud Storage, Tape (LTFS) |
| **Віртуалізація** | VMware vSphere & Hyper-V: підтримка changed-block tracking (CBT/RCT), миттєве відновлення (Instant Recovery через NFS/iSCSI) |
| **Хмара та контейнери** | AWS (EC2/EBS/RDS), Azure (VM/disk/SQL), GCP (GCE/disk), Kubernetes (Persistent Volumes) |
| **Корпоративний захист** | Багаторівневі SOBR-репозиторії, захист від ransomware (S3 Object Lock, Immutability), SureBackup верифікація |
| **Керування доступом** | Аутентифікація JWT + Argon2, корпоративний SSO (OIDC / LDAP), журнал аудиту дій, multi-tenancy |

---

## Перевірка підпису Sigstore

Реліз [BCK 0.10.46](https://github.com/ajjs1ajjs/dist/releases/tag/bck-v0.10.46)
містить Sigstore bundle для архіву Linux x86_64. Для перевірки потрібен довірений Cosign.
Реліз перевірено з Cosign 3.1.7.

Перевірити завантаження і підпис без встановлення можна так:

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh \
  | env BCK_VERSION=0.10.46 DIST_VERIFY_ONLY=1 DIST_REQUIRE_SIGNATURE=1 bash
```

Для встановлення з обовʼязковим підписом запустіть `env` через `sudo`
і приберіть `DIST_VERIFY_ONLY=1`. Типове встановлення перевіряє SHA-256.

## Ліцензія

`bckd` стартує без ліцензії (лише попередження в журналі), але CLI-операції без неї
заблоковані. Інсталятор пропонує активувати ліцензію одразу — ввести ключ (`AK-…`). Paid-ключ
надходить після підтвердженої покупки; Work/Admin/Test видаються вручну. Пропуск не
заважає інсталяції (bckd працюватиме).

Неінтерактивно:

```bash
curl -fsSL https://raw.githubusercontent.com/ajjs1ajjs/dist/main/apps/bck/install.sh | sudo BCK_LICENSE_KEY=AK-XXXX-XXXX-XXXX bash
```

Керування: `sudo bck license status`, `sudo bck license activate --key AK-XXXX-XXXX-XXXX`,
`sudo bck license activate --key AK-XXXX-XXXX-XXXX`.

---

## Безпека постачання (Supply Chain Security)

1. Скрипт інсталятора автоматично завантажує найновіший реліз із тегом `bck-v*` з хабу `dist`.
2. Перед розпакуванням перевіряється **SHA-256** хеш архіву.
3. Служба реєструється як systemd-сервіс із налаштованим автоперезапуском при збоях та ізоляцією прав доступу.

- [📜 Переглянути скрипт інсталяції](install.sh)
- [⬇️ Усі релізи BCK](https://github.com/ajjs1ajjs/dist/releases?q=bck)

Вихідний код знаходиться у приватному репозиторії; у цьому розділі публікуються лише перевірені релізні збірки.
