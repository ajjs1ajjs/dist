# KubeLens — завантаження

Kubernetes desktop IDE (Tauri 2 + Rust + React). **Windows 10/11 (x64) · macOS Apple Silicon (ARM64, M1–M4).**

## Завантажити

- [Усі релізи](https://github.com/ajjs1ajjs/dist/releases?q=kubelens)
- **Windows (x64):** `https://github.com/ajjs1ajjs/dist/releases/download/kubelens-vX.Y.Z/KubeLens_X.Y.Z_x64-setup.exe`
- **macOS (Apple Silicon ARM64):** `https://github.com/ajjs1ajjs/dist/releases/download/kubelens-vX.Y.Z/KubeLens_X.Y.Z_aarch64.dmg`
  (перетягніть **KubeLens** у `Applications`; якщо збірка без платного Apple-нотаризування, при першому запуску виконайте `xattr -cr "/Applications/KubeLens.app"`)

## Оновлення

Застосунок перевіряє оновлення при старті та встановлює їх на місці — вручну качати не треба.
Джерело — [`latest.json`](latest.json) у цій теці (`windows-x86_64` та `darwin-aarch64`), а самі артефакти
лежать у релізах `kubelens-v*`. Оновлення приймається лише з валідним **minisign**-підписом
(публічний ключ вбудовано в застосунок), тож підміна файлу не пройде.

## Перевірка цілісності

Поруч з інсталятором лежить `.sig` (minisign-підпис) і `SHA256SUMS.txt`. Вихідний код — у приватному репозиторії.
