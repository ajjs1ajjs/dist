# VilnoDesk — P2P віддалений робочий стіл без серверів

Швидкий комерційний застосунок віддаленого доступу для **Windows** та **macOS** на чистому Rust (`iroh` QUIC P2P + `egui`/`wgpu` + `OpenH264`). Відеотрафік іде напряму між ПК (9-значний ID як в AnyDesk, до 60 FPS, LAN mDNS + інтернет DHT/hole punching; резервний E2EE-relay вимикається перемикачем «Тільки пряме P2P»).

**7 днів безкоштовного тріалу** без реєстрації; далі — **450 ₴/міс** або **4 200 ₴/рік** (-22%) (прив’язка HWID через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=vilnodesk)
- **Windows 10/11 (x64 portable, `v0.2.4`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.4/VilnoDesk-0.2.4-windows-x64-portable.zip`
- **macOS Apple Silicon (`v0.2.4`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.4/VilnoDesk-0.2.4-macos-arm64.dmg`

## Перевірка цілісності (SHA-256)

```bash
# macOS
shasum -a 256 VilnoDesk-0.2.4-macos-arm64.dmg

# Windows (PowerShell)
Get-FileHash .\VilnoDesk-0.2.4-windows-x64-portable.zip -Algorithm SHA256
```

Контрольні суми з [SHA256SUMS.txt](https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.4/SHA256SUMS.txt)

```text
54aa15d822f70d68620c4ddbcb36a69ad0606fe61eb31030793faeb1de2983ee  VilnoDesk-0.2.4-macos-arm64.dmg
df1872ec60b585f11b6583aa815963b87f3f3536a4a42abfc7849da1949f38ab  VilnoDesk-0.2.4-macos-arm64.dmg.sig
11d3cf1c8e7f8dc701008b2b58e397d64cc84fa468d5819c4e7876800b39c9eb  VilnoDesk-0.2.4-windows-x64-portable.zip
5481c7e760239cd054617619be6247a5f3e3fa902a332ccd458b2fb403074230  VilnoDesk-0.2.4-windows-x64-portable.zip.sig
```

## Оновлення

У v0.2.0 відкрийте **Налаштування → Оновлення програми** й натисніть **Оновити і перезапустити**.

Починаючи з v0.2.1 VilnoDesk перевіряє наявність оновлень під час запуску і кожні 30 хвилин. Натисніть системне сповіщення або **Оновити і перезапустити** вгорі вікна. Якщо триває сеанс, завершіть його й натисніть кнопку. Для ручної перевірки відкрийте налаштування.

У v0.2.1–v0.2.3 переглядач не показував віддалений екран: оновіть до v0.2.4 ПК, **з якого дивитеся**.

Якщо пряме з’єднання встановлюється, але зображення все одно не з’являється, перегляньте файл логу на обох ПК і перевірте, що він розблокований, а його вікно віддаленого робочого столу (RDP) не згорнуте й не відключене.

## Файл логу

Починаючи з v0.2.3 VilnoDesk записує помилки захоплення екрана, відмітки про перший кадр і падіння програми:

- Windows: `%APPDATA%\andreichuk\VilnoDesk\config\logs\vilnodesk.log`
- macOS: `~/Library/Application Support/dev.andreichuk.VilnoDesk/logs/vilnodesk.log`

Маніфест автооновлень (Ed25519): `https://ajjs1ajjs.github.io/dist/apps/vilnodesk/latest.json`

## Встановлення на Windows 10/11 (x64 portable)

1. Завантажте `VilnoDesk-0.2.4-windows-x64-portable.zip` і розпакуйте `VilnoDesk.exe` у зручну папку.
2. Запустіть `VilnoDesk.exe` — 7-денний тріал стартує автоматично. Якщо Windows SmartScreen покаже попередження (без EV-сертифіката), натисніть **Докладніше → Все одно запустити**.

## Встановлення на macOS (постійний самопідписаний сертифікат, без Apple Developer ID)

1. Відкрийте `VilnoDesk-0.2.4-macos-arm64.dmg` і перетягніть **VilnoDesk.app** у папку **Applications**.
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

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/vilnodesk/](https://andreichuk.dev/p/vilnodesk/) або відкрийте вікно ліцензії у програмі (доступні плани **Помісячно** та **На рік -22%**).
2. Впишіть email і перейдіть до оплати Monobank (коментар `VilnoDesk` + ваш email).
3. Ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ (Ctrl/Cmd+V або права кнопка → **Вставити**) у вікні ліцензії VilnoDesk та натисніть **Активувати**.
