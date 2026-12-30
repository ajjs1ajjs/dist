# VilnoDesk — P2P віддалений робочий стіл без серверів

Швидкий комерційний застосунок віддаленого доступу для **macOS** та **Windows** на чистому Rust (`iroh` QUIC P2P + `egui`/`wgpu` + `OpenH264`). Відеотрафік іде напряму між ПК (LAN mDNS + інтернет DHT/hole punching; резервний E2EE-relay вимикається перемикачем «Тільки пряме P2P»).

**7 днів безкоштовного тріалу** без реєстрації; далі — **450 ₴/міс** або **4 200 ₴/рік** (прив’язка HWID через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=vilnodesk)
- macOS Apple Silicon (`v0.1.0`):
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.1.0/VilnoDesk-0.1.0-macos-arm64.dmg`
- Windows x64 portable: збирається вручну через GitHub Actions у приватному репозиторії (`vilnodesk-v*`).

## Перевірка цілісності (SHA-256)

```bash
shasum -a 256 VilnoDesk-0.1.0-macos-arm64.dmg
```

Очікуваний хеш (`SHA256SUMS.txt`): `2fe09640bab37b1d5c741e8db787834624345e8f94fb2a60e91d3d8cd9a6ff24`
Підпис автооновлень (Ed25519): `VilnoDesk-0.1.0-macos-arm64.dmg.sig` (`latest.json`: `https://ajjs1ajjs.github.io/dist/apps/vilnodesk/latest.json`)

## Встановлення на macOS (постійний самопідписаний сертифікат, без Apple Developer ID)

1. Відкрийте `VilnoDesk-0.1.0-macos-arm64.dmg` і перетягніть **VilnoDesk.app** у папку **Applications**.
2. Один раз виконайте в **Терміналі** (`⌘ Пробіл` → «Термінал» → `Enter`):

```bash
xattr -cr /Applications/VilnoDesk.app
```

3. Запустіть **VilnoDesk** з `Applications`. 7-денний тріал стартує автоматично.
4. Надайте дозволи у **Системні параметри → Конфіденційність і безпека**:
   - **Запис екрана** (Screen Recording) — для трансляції вашого екрана.
   - **Універсальний доступ** (Accessibility) — для дистанційного керування мишею/клавіатурою.
   - **Локальна мережа** (Local Network) — для автоматичного пошуку ПК у LAN (mDNS).

Завдяки постійному сертифікату підпису (`leaf SHA-1: C4:3B:FF:FC:CC:38:54:C5:6A:9C:18:58:0E:3F:16:3B:6A:9B:37:CF`) дозволи macOS зберігаються між оновленнями. Автооновлення всередині програми перевіряє SHA-256 та Ed25519-підпис перед заміною `VilnoDesk.app`.

## Активація ліцензії (450 ₴/міс • 4 200 ₴/рік)

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/vilnodesk/](https://andreichuk.dev/p/vilnodesk/) або відкрийте вікно ліцензії у програмі.
2. Впишіть email і перейдіть до оплати Monobank (коментар `VilnoDesk` + ваш email).
3. Ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ у вікні ліцензії VilnoDesk та натисніть **Активувати ключ**.
