# VilnoDesk — P2P віддалений робочий стіл без серверів

Швидкий комерційний застосунок віддаленого доступу для **Windows** та **macOS** на чистому Rust (`iroh` QUIC P2P + `egui`/`wgpu` + `OpenH264`). Відеотрафік іде напряму між ПК (9-значний ID як в AnyDesk, до 60 FPS, LAN mDNS + інтернет DHT/hole punching; резервний E2EE-relay вимикається перемикачем «Тільки пряме P2P»).

**7 днів безкоштовного тріалу** без реєстрації; далі — **450 ₴/міс** або **4 200 ₴/рік** (-22%) (прив’язка HWID через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=vilnodesk)
- **Windows 10/11 (x64 portable, `v0.2.6`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.6/VilnoDesk-0.2.6-windows-x64-portable.zip`
- **macOS Apple Silicon (`v0.2.6`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.6/VilnoDesk-0.2.6-macos-arm64.dmg`

## Перевірка цілісності (SHA-256)

```bash
# macOS
shasum -a 256 VilnoDesk-0.2.6-macos-arm64.dmg

# Windows (PowerShell)
Get-FileHash .\VilnoDesk-0.2.6-windows-x64-portable.zip -Algorithm SHA256
```

Контрольні суми з [SHA256SUMS.txt](https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.6/SHA256SUMS.txt)

```text
bb77697fe409528661f04f576003a2c6e0bf1357649cbadb528b40331018aa6f  VilnoDesk-0.2.6-macos-arm64.dmg
1c42a811bbc04e44ce2b5292cec7d8ece8dbdb4d00f37b99136680d22d3cd13f  VilnoDesk-0.2.6-macos-arm64.dmg.sig
3110c7ff5eb971c7c895ae2befed62d31eb4a4e6b587a7b73857129fa1aaa378  VilnoDesk-0.2.6-windows-x64-portable.zip
58283cb0747f8b98c5197a643ed7fb62e15f1be89b04f5ccf13302e6e473cc71  VilnoDesk-0.2.6-windows-x64-portable.zip.sig
```

## Оновлення

У v0.2.0 відкрийте **Налаштування → Оновлення програми** й натисніть **Оновити і перезапустити**.

Починаючи з v0.2.1 VilnoDesk перевіряє наявність оновлень під час запуску і кожні 30 хвилин. Натисніть системне сповіщення або **Оновити і перезапустити** вгорі вікна. Якщо триває сеанс, завершіть його й натисніть кнопку. Для ручної перевірки відкрийте налаштування.

У v0.2.1–v0.2.3 переглядач не показував віддалений екран: оновіть до v0.2.4 ПК, **з якого дивитеся**.

Починаючи з v0.2.5 після 5 хибних паролів за 5 хвилин вхід за паролем тимчасово закривається для всіх; зачекайте кілька хвилин. Довірені комп’ютери це не зачіпає.

У v0.2.5 і старіших кнопка «Надіслати файл» на macOS 27 могла обвалити програму: оновіть обидва комп’ютери до v0.2.6. Отримані файли зберігаються у «Завантаженнях» комп’ютера-отримувача; іншу папку можна обрати в «Налаштування → Отримані файли».

Якщо пряме з’єднання встановлюється, але зображення все одно не з’являється, перегляньте файл логу на обох ПК і перевірте, що він розблокований, а його вікно віддаленого робочого столу (RDP) не згорнуте й не відключене.

## Файл логу

Починаючи з v0.2.3 VilnoDesk записує помилки захоплення екрана, відмітки про перший кадр і падіння програми:

- Windows: `%APPDATA%\andreichuk\VilnoDesk\config\logs\vilnodesk.log`
- macOS: `~/Library/Application Support/dev.andreichuk.VilnoDesk/logs/vilnodesk.log`

Маніфест автооновлень (Ed25519): `https://ajjs1ajjs.github.io/dist/apps/vilnodesk/latest.json`

## Встановлення на Windows 10/11 (x64 portable)

1. Завантажте `VilnoDesk-0.2.6-windows-x64-portable.zip` і розпакуйте `VilnoDesk.exe` у зручну папку.
2. Запустіть `VilnoDesk.exe` — 7-денний тріал стартує автоматично. Якщо Windows SmartScreen покаже попередження (без EV-сертифіката), натисніть **Докладніше → Все одно запустити**.

## Встановлення на macOS (постійний самопідписаний сертифікат, без Apple Developer ID)

1. Відкрийте `VilnoDesk-0.2.6-macos-arm64.dmg` і перетягніть **VilnoDesk.app** у папку **Applications**.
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
