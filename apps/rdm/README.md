# RDM Manager — завантаження

Remote Connection Manager — SSH, RDP і SFTP (Tauri 2 + Rust + React + SQLite).
**Windows 10/11 (x64) · macOS Apple Silicon (ARM64, M1–M4).**

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=rdm)
- **Windows (x64):** `RDM.Manager_<версія>_x64-setup.exe` — NSIS-інсталятор (встановлення в `%LOCALAPPDATA%`, ярлик у «Пуск», коректне видалення)
- **macOS (Apple Silicon ARM64):** `RDM.Manager_<версія>_aarch64.dmg` — перетягніть **RDM Manager** у `Applications` (для RDP встановіть безкоштовний **Windows App** із Mac App Store; для непідписаної збірки при першому запуску виконайте `xattr -cr "/Applications/RDM Manager.app"`)

Поруч — `SHA256SUMS.txt` для перевірки цілісності.

## Оновлення

Застосунок перевіряє оновлення при старті та встановлює їх на місці — вручну качати не треба.
Джерело — [`latest.json`](latest.json) у цій теці (`windows-x86_64` та `darwin-aarch64`), самі артефакти —
у релізах `rdm-v*`. Оновлення приймається лише з валідним **minisign**-підписом (публічний
ключ вбудовано в застосунок), тож підміна файлу не пройде.

Вихідний код — у приватному репозиторії.
