# MacScrean — Скріншоти для macOS у 2 клавіші

Швидка нативна програма для скріншотів на macOS з керуванням двома клавішами (`Option + S` за замовчуванням).
**7 днів безкоштовного тріалу** без реєстрації; далі — **250 ₴/міс** або **2500 ₴/рік** (активація через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=macscrean)
- Пряме посилання на версію `v1.0.0`:
  `https://github.com/ajjs1ajjs/dist/releases/download/macscrean-v1.0.0/MacScrean-1.0.0.dmg`

## Перевірка цілісності (SHA-256)

```bash
shasum -a 256 MacScrean-1.0.0.dmg
```

Очікуваний хеш (`SHA256SUMS.txt`): `7e010fbfe02a41f4c57df1e9eb688ee30f469d24d580a2dd33763c94b181bd58`

## Встановлення на macOS (збірка без сертифіката Apple)

1. Відкрийте `MacScrean-1.0.0.dmg` і перетягніть **MacScrean.app** у папку **Applications**.
2. Оскільки збірка підписана **ad-hoc** (без платного сертифіката Apple Developer ID), виконайте один раз у Терміналі:

```bash
xattr -cr /Applications/MacScrean.app
```

3. Запустіть **MacScrean** та надайте дозвіл у *Системні параметри → Конфіденційність і безпека → Запис екрана*.
4. Натисніть `⌥ S` — 7-денний безкоштовний тріал стартує автоматично.

## Активація ліцензії (250 ₴/міс • 2500 ₴/рік)

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/macscrean/](https://andreichuk.dev/p/macscrean/) або в *Налаштування → Ліцензія*.
2. У коментарі до платежу Monobank вкажіть **ваш email і слово `MacScrean`**, наприклад: `user@example.com MacScrean`.
3. Ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ у вікні *Налаштування → Ліцензія* і натисніть **Активувати**.
