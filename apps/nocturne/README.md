# Nocturne — Smart Dark Mode (Chrome / Chromium MV3)

Zero-flash, перцепційний темний режим для Chrome, Edge, Brave, Opera та Vivaldi.  
**7 днів безкоштовного тріалу** без реєстрації та телеметрії; далі — разова оплата **250 ₴ (~$6, Visa/Mastercard)** за довічну ліцензію (активація через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=nocturne)
- Пряме посилання на версію `v0.3.0`:
  `https://github.com/ajjs1ajjs/dist/releases/download/nocturne-v0.3.0/Nocturne-v0.3.0.zip`

## Перевірка цілісності (SHA-256)

Кожен реліз містить `SHA256SUMS.txt`. Перевірка у PowerShell:

```powershell
Get-FileHash .\Nocturne-v0.3.0.zip -Algorithm SHA256
```

Порівняйте хеш із файлом `SHA256SUMS.txt` у релізі (`c4d87b444947ce1811a41ee5cb6ff45d7d39c0734c72646037d4535cf2de6d13`).

## Встановлення в Chrome / Chromium

Потрібен браузер на Chromium 120 або новішому.

1. Завантажте `Nocturne-v0.3.0.zip` і розпакуйте в окрему папку (наприклад, `C:\Tools\Nocturne`).
2. Відкрийте `chrome://extensions` (або `edge://extensions`) і увімкніть **Developer mode** (Режим розробника).
3. Натисніть **Load unpacked** (Завантажити розпаковане розширення) і оберіть розпаковану папку (де лежить `manifest.json`).
4. Закріпіть іконку **Nocturne** на панелі браузера — 7-денний безкоштовний тріал стартує одразу.
5. Гарячі клавіші: `Alt+Shift+D` (увімкнути/вимкнути глобально), `Alt+Shift+S` (поточний сайт).

## Активація ліцензії (250 ₴ / ~$6 разово)

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/nocturne/](https://andreichuk.dev/p/nocturne/) або відкрийте попап розширення й натисніть **Buy Lifetime — 250 UAH (~$6)**.
2. Впишіть **email** і натисніть кнопку купівлі: Monobank відкриється з готовими сумою й коментарем. Не змінюйте їх. Якщо коментар порожній (або у вас старіша версія), впишіть `Nocturne` і свій email.
3. Після підтвердження платежу ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ у вікні розширення **Nocturne** та натисніть **Activate License**.
