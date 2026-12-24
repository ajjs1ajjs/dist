# Nocturne — Smart Dark Mode (Chrome / Chromium MV3)

Zero-flash, перцепційний темний режим для Chrome, Edge, Brave, Opera та Vivaldi.  
**7 днів безкоштовного тріалу** без реєстрації та телеметрії; далі — разова оплата **250 ₴ (~$6, Visa/Mastercard)** за довічну ліцензію (активація через `https://license-api.yaroslav-andreichuk.workers.dev`).

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=nocturne)
- Пряме посилання на версію `v0.2.1`:
  `https://github.com/ajjs1ajjs/dist/releases/download/nocturne-v0.2.1/Nocturne-v0.2.1.zip`

## Перевірка цілісності (SHA-256)

Кожен реліз містить `SHA256SUMS.txt`. Перевірка у PowerShell:

```powershell
Get-FileHash .\Nocturne-v0.2.1.zip -Algorithm SHA256
```

Порівняйте хеш із файлом `SHA256SUMS.txt` у релізі (`f3296c066047b91bcd96be9ae429eb35dfc81388ce0b50750424b86b36a95511`).

## Встановлення в Chrome / Chromium

1. Завантажте `Nocturne-v0.2.1.zip` і розпакуйте в окрему папку (наприклад, `C:\Tools\Nocturne`).
2. Відкрийте `chrome://extensions` (або `edge://extensions`) і увімкніть **Developer mode** (Режим розробника).
3. Натисніть **Load unpacked** (Завантажити розпаковане розширення) і оберіть розпаковану папку (де лежить `manifest.json`).
4. Закріпіть іконку **Nocturne** на панелі браузера — 7-денний безкоштовний тріал стартує одразу.
5. Гарячі клавіші: `Alt+Shift+D` (увімкнути/вимкнути глобально), `Alt+Shift+S` (поточний сайт).

## Активація ліцензії (250 ₴ / ~$6 разово)

1. Натисніть **Купити ліцензію** на [andreichuk.dev/p/nocturne/](https://andreichuk.dev/p/nocturne/) або відкрийте попап розширення й натисніть **Buy Lifetime — 250 UAH (~$6)**.
2. У коментарі до платежу Monobank вкажіть **ваш email і слово `Nocturne`**, наприклад: `user@example.com Nocturne`.
3. Після підтвердження платежу ключ `AK-XXXX-XXXX-XXXX` надійде на email автоматично.
4. Вставте ключ у вікні розширення **Nocturne** та натисніть **Activate License**.
