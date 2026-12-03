# AntiCensor Add-ons для Spotify

Форк [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor) (апстрим заархивирован) для Spicetify: замена цензурированных треков нецензурированными версиями из сообществ-баз, красная обводка штатной иконки Explicit у треков с заменой и второй ползунок громкости для подменного аудио.

Windows, Spicetify, Spotify 1.2.x.

[![Spicetify](https://img.shields.io/badge/Spicetify-extension-1ed760)](https://spicetify.app) [![Windows](https://img.shields.io/badge/platform-Windows-0078d4)](#установка)

![AntiCensor Add-ons](docs/hero.jpg)

## Что внутри

| Файл | Назначение |
|---|---|
| `extensions/AntiCensor.js` | AntiCensor с встроенным объединённым индексом (1067 записей) и резервным поиском по названию и исполнителю |
| `extensions/AntiCensorBadges.js` | Красная обводка штатной иконки Explicit, если у трека есть замена. Иконка не клонируется |
| `extensions/AntiCensorVolume.js` | Второй ползунок под основным: управляет громкостью подмены, оригинал глушится |
| `tools/rebuild.ps1` | Сборка индекса из баз-источников в `data/merged.json` |
| `tools/refresh.ps1` | Пересборка индекса, патч AntiCensor, установка в Spicetify |

Три расширения независимы. Пересборка базы обновляет только `AntiCensor.js`.

## Возможности

- Подмена зацензуренного трека на нецензурированный: сначала по точному Spotify ID, затем по нормализованным названию и исполнителю.
- Блок-лист «удалить замену» имеет приоритет над любыми совпадениями. Свои ссылки — через `anticensor_overrides`.
- Красная обводка стоит только у треков, для которых в базе реально есть замена. Если Explicit у трека нет, но замена есть, рисуется маленькая «E» в красной рамке.
- Второй ползунок появляется только на время подмены. Основной звук уходит в mute, громкость при этом не теряется.
- Вернуть оригинал можно тремя способами: потянуть основной ползунок, нажать штатный динамик или кнопку-динамик слева от второго ползунка. Значение запоминается как новое и держится до конца трека.
- На смене трека mute и громкость восстанавливаются даже если аудио удаляется с задержкой.

## Скриншоты

![обводка Explicit и второй ползунок](docs/preview-work.png)

![обводка на иконке Explicit](docs/preview-badge.png)

![второй ползунок](docs/preview-volume.png)

## Установка

Кратко (подробно — в [INSTALL.md](INSTALL.md)):

```powershell
git clone https://github.com/Kochan29k/spotify-anticensor-addons
cd spotify-anticensor-addons
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

Скрипт соберёт индекс, пропатчит AntiCensor, положит все три расширения в `%LOCALAPPDATA%\spicetify\Extensions` и выполнит `spicetify apply`.

Дальше в `%APPDATA%\spicetify\config-xpui.ini` в `extensions` должны быть все три файла:

```ini
extensions = AntiCensor.js|AntiCensorBadges.js|AntiCensorVolume.js
```

и перезапустить Spotify.

## Обновление баз

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

`data/merged.json` — снимок индекса на момент сборки, его можно править вручную. `refresh.ps1` перезаписывает его результатом `rebuild.ps1`.

## Как это работает

- `tools/rebuild.ps1` читает `README.md` и `list_v2.json` из баз-источников, сопоставляет треки по ID и собирает `{t, a, u}`: нормализованное название, исполнители, прямая ссылка на файл.
- `AntiCensor.js` получает индекс в `window.__AC_INDEX` и ищет замену: точный ID из официальной базы и локальных overrides, затем нормализованное название и исполнитель. Блок-лист проверяется первым.
- Подмена — отдельный `audio` с `raw.githubusercontent.com`, синхронизированный с прогрессом. Основной звук при этом гасится аддоном громкости, а не обнулением громкости.
- Значок ищет треки по React-пропсам (`__reactProps$*`, поле `uri`), а не по `a[href*="/track/"]`: в текущем клиенте таких ссылок в списках нет.

## Ограничения

- Работает только там, где есть совпадение в базе. Треки вне баз не трогаются.
- Некоторые файлы баз лежат на чужих серверах и иногда отдают 404 или таймаут — расширение тогда играет оригинал.
- Разметка Spotify меняется. Если значки или ползунок пропали, скорее всего поменялись селекторы — см. `extensions/*.js`.
- AntiCensor без этих аддонов ничего не глушит: mute и громкость живут в `AntiCensorVolume.js`.

## Ссылки, которые надо добавить

Перед публикацией подставьте своё:

- URL репозитория в бейджи и `git clone` (сейчас `kiril/spotify-anticensor-addons`).
- Ссылку на апстрим в первом абзаце (сейчас `vvertax/AntiCensor`) и на родственный проект в «Источниках».
- Issues: https://github.com/Kochan29k/spotify-anticensor-addons/issues
- Ссылку на донат или профиль, если нужно.
- При появлении новых баз — их URL в `tools/rebuild.ps1` (функции `LoadUrls` и блок чтения README) и в раздел «Источники».

## Проблемы

Пишите в [issues](https://github.com/Kochan29k/spotify-anticensor-addons/issues): версия Spotify, шаги воспроизведения и текст ошибок из консоли.

## Источники

- [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor) — апстрим, форком которого является этот репозиторий: базовое расширение и формат базы.
- [S4YN3X/F_ckCensor](https://github.com/S4YN3X/F_ckCensor) — родственный проект для Яндекс Музыки с той же идеей.
- [fcensor-data/FkCensorData](https://github.com/fcensor-data/FkCensorData) и хранилища `FkCensorData_01…18` — база замен.
- [Hazzz895/FckCensorData](https://github.com/Hazzz895/FckCensorData) — вторая база замен.
- [Spicetify](https://spicetify.app) — платформа расширений.

Подробности по авторству и лицензиям — в [NOTICE.md](NOTICE.md).

## Авторство

Идея, требования и приёмка — kiril.

Код аддонов, сборка индекса, отладка в живом клиенте и тексты — **DeepSeek V4.1 Flash 1017** (OpenCode), 3 декабря 2026.

Коммиты помечены трейлером `Co-authored-by: DeepSeek V4.1 Flash 1017 (OpenCode)`.
