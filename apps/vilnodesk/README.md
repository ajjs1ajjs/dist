# VilnoDesk — P2P віддалений робочий стіл без серверів

Швидкий комерційний застосунок віддаленого доступу для **Windows** та **macOS** на чистому Rust (`iroh` QUIC P2P + `egui`/`wgpu` + `OpenH264`). Відеотрафік іде напряму між ПК (9-значний ID як в AnyDesk, LAN mDNS + інтернет DHT/hole punching; резервний E2EE-relay вимикається перемикачем «Тільки пряме P2P»).

**7 днів безкоштовного тріалу** без реєстрації; далі — **450 ₴/міс** або **4 200 ₴/рік** (-22%) (прив’язка HWID через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=vilnodesk)
- **Windows 10/11 (x64 portable, `v0.1.0`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.1.0/VilnoDesk-0.1.0-windows-x64-portable.zip`
- **macOS Apple Silicon (`v0.1.0`):**
  `https://github.com/ajjs1ajjs/dist/releases/download/vilnodesk-v0.1.0/VilnoDesk-0.1.0-macos-arm64.dmg`

## Перевірка цілісності (SHA-256)

```bash
# macOS
shasum -a 256 VilnoDesk-0.1.0-macos-arm64.dmg

# Windows (PowerShell)
Get-FileHash .\VilnoDesk-0.1.0-windows-x64-portable.zip -Algorithm SHA256
```

Очікувані хеші (`SHA256SUMS.txt`):
- `VilnoDesk-0.1.0-macos-arm64.dmg`: `ad35e78da60fc19fa721f978b7807b0ce455dbec048dac71027d7d7d6c4aa874`
- `VilnoDesk-0.1.0-macos-arm64.dmg.sig`: `0130a91fc8d336070d3aef65350fe2f1813e087125c359ec22e0abb413c21414`
- `VilnoDesk-0.1.0-windows-x64-portable.zip`: `f85efd85094582d1831cbb2865dc1a7a305b28d52377f29b18c78a91ee1fc0b0`
- `VilnoDesk-0.1.0-windows-x64-portable.zip.sig`: `b95214ccc2b09b911dc7977a636a5843f9bfb86085a9369008d0cd705e9d22da`

Маніфест автооновлень (Ed25519): `https://ajjs1ajjs.github.io/dist/apps/vilnodesk/latest.json`

## Встановлення на Windows 10/11 (x64 portable)

1. Завантажте `VilnoDesk-0.1.0-windows-x64-portable.zip` і розпакуйте `VilnoDesk.exe` у зручну папку.
2. Запустіть `VilnoDesk.exe` — 7-денний тріал стартує автоматично. Якщо Windows SmartScreen покаже попередження (без EV-сертифіката), натисніть **Докладніше → Все одно запустити**.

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

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/vilnodesk/](https://andreichuk.dev/p/vilnodesk/) або відкрийте вікно ліцензії у програмі (доступні плани **Помісячно** та **На рік -22%**).
2. Впишіть email і перейдіть до оплати Monobank (коментар `VilnoDesk` + ваш email).
3. Ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ (Ctrl/Cmd+V або права кнопка → **Вставити**) у вікні ліцензії VilnoDesk та натисніть **Активувати**.
