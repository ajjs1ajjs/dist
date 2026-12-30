# VilnoDesk — P2P віддалений робочий стіл без серверів

Швидкий комерційний застосунок віддаленого доступу для **Windows** та **macOS** на чистому Rust (`iroh` QUIC P2P + `egui`/`wgpu` + `OpenH264`). Відеотрафік іде напряму між ПК (9-значний ID як в AnyDesk, до 60 FPS, LAN mDNS + інтернет DHT/hole punching; резервний E2EE-relay вимикається перемикачем «Тільки пряме P2P»).

**7 днів безкоштовного тріалу** без реєстрації; далі — **450 ₴/міс** або **4 200 ₴/рік** (-22%) (прив’язка HWID через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=vilnodesk)
- **Windows 10/11 (x64 portable, `v0.2.2`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.2/VilnoDesk-0.2.2-windows-x64-portable.zip`
- **macOS Apple Silicon (`v0.2.2`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.2/VilnoDesk-0.2.2-macos-arm64.dmg`

## Перевірка цілісності (SHA-256)

```bash
# macOS
shasum -a 256 VilnoDesk-0.2.2-macos-arm64.dmg

# Windows (PowerShell)
Get-FileHash .\VilnoDesk-0.2.2-windows-x64-portable.zip -Algorithm SHA256
```

Контрольні суми з [SHA256SUMS.txt](https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.2.2/SHA256SUMS.txt)

```text
c1ae21c42d2387bb7727cd8bf2acbcfa23a19294ca55955911f9afb417f5a0a9  VilnoDesk-0.2.2-macos-arm64.dmg
db01b341c21f7b9890279d8f91d5438a6cced267b3a75ef2989004f51fc5cb77  VilnoDesk-0.2.2-macos-arm64.dmg.sig
f442192a42fbe0ef2b985d25f5b70ec6b1eaf7057f7a1f5d63d14c2a1b14ee15  VilnoDesk-0.2.2-windows-x64-portable.zip
d9a925e0b7e79eafd7a653bdf6b67714dc3c5ba2a5084499756cae0a31435a2c  VilnoDesk-0.2.2-windows-x64-portable.zip.sig
```

## Оновлення

У v0.2.0 відкрийте **Налаштування → Оновлення програми** й натисніть **Оновити і перезапустити**.

Починаючи з v0.2.1 VilnoDesk перевіряє наявність оновлень під час запуску і кожні 30 хвилин. Натисніть системне сповіщення або **Оновити і перезапустити** вгорі вікна. Якщо триває сеанс, завершіть його й натисніть кнопку. Для ручної перевірки відкрийте налаштування.

Якщо пряме з’єднання встановлюється, але зображення не з’являється, спочатку оновіть до v0.2.2 ПК, який транслює екран. У цій версії хост використовує резервний знімок, якщо нативне захоплення затримує перший кадр. Під навантаженням роздільність зменшується, щоб зберегти плавність.

Маніфест автооновлень (Ed25519): `https://ajjs1ajjs.github.io/dist/apps/vilnodesk/latest.json`

## Встановлення на Windows 10/11 (x64 portable)

1. Завантажте `VilnoDesk-0.2.1-windows-x64-portable.zip` і розпакуйте `VilnoDesk.exe` у зручну папку.
2. Запустіть `VilnoDesk.exe` — 7-денний тріал стартує автоматично. Якщо Windows SmartScreen покаже попередження (без EV-сертифіката), натисніть **Докладніше → Все одно запустити**.

## Встановлення на macOS (постійний самопідписаний сертифікат, без Apple Developer ID)

1. Відкрийте `VilnoDesk-0.2.1-macos-arm64.dmg` і перетягніть **VilnoDesk.app** у папку **Applications**.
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
