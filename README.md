# AntiCensor Add-ons для Spotify

Форк [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor) (апстрим заархивирован) для Spicetify: замена цензурированных треков нецензурированными версиями из сообществ-баз, красная обводка штатной иконки Explicit у треков с заменой и второй ползунок громкости для подменного аудио.

Windows, Spicetify, Spotify 1.2.x.

**Версия 1.1** — объединённая база на 2315 треков, кнопка EXPLT и красный интерфейс замены. История изменений — [CHANGELOG.md](CHANGELOG.md).

[![Spicetify](https://img.shields.io/badge/Spicetify-extension-1ed760)](https://spicetify.app) [![Windows](https://img.shields.io/badge/platform-Windows-0078d4)](#установка) [![Telegram](https://img.shields.io/badge/Telegram-@Kochan29k-26A5E4?logo=telegram&logoColor=white)](https://t.me/Kochan29k)

![AntiCensor Add-ons](docs/hero.jpg)

## Что внутри

| Файл | Назначение |
|---|---|
| `extensions/AntiCensor.js` | AntiCensor с встроенным объединённым индексом (2315 записей) и резервным поиском по названию и исполнителю |
| `extensions/AntiCensorBadges.js` | Красная обводка штатной иконки Explicit, если у трека есть замена. Иконка не клонируется |
| `extensions/AntiCensorVolume.js` | Второй ползунок под основным: управляет громкостью подмены, оригинал глушится |
| `tools/rebuild.ps1` | Сборка индекса из баз-источников в `data/merged.json` и `data/index.json` |
| `tools/refresh.ps1` | Пересборка индекса, патч AntiCensor, установка в Spicetify |
| `tools/install.ps1` | Установщик: Spotify, Spicetify, расширения, конфиг |
| `install.bat` | Обёртка установщика для запуска в один клик |

Три расширения независимы. Пересборка базы обновляет только `AntiCensor.js`.

## Возможности

- Подмена зацензуренного трека на нецензурированный: сначала по точному Spotify ID, затем по нормализованным названию и исполнителю.
- Блок-лист «удалить замену» имеет приоритет над любыми совпадениями. Свои ссылки — через `anticensor_overrides`.
- Красная обводка стоит только у треков, для которых в базе реально есть замена. Если Explicit у трека нет, но замена есть, рисуется маленькая «E» в красной рамке.
- Второй ползунок появляется только на время подмены. Основной звук уходит в mute, громкость при этом не теряется.
- Вернуть оригинал можно тремя способами: потянуть основной ползунок, нажать штатный динамик или кнопку-динамик слева от второго ползунка. Значение запоминается как новое и держится до конца трека.
- На смене трека mute и громкость восстанавливаются даже если аудио удаляется с задержкой.

## Скриншоты

**Очередь и отметки замен**

![Очередь и отметки замен](docs/preview-queue.jpg)

![обводка на иконке Explicit](docs/preview-badge.png)

**Громкость и переключение EXPLT**

![Громкость и переключение EXPLT](docs/preview-volume.png)

**Недавно прослушано**

![Отметки замен в истории прослушивания](docs/preview-history.png)

**Нецензурированная и цензурированная версии**

![Нецензурированная версия](docs/preview-explicit.png)

![Цензурированная версия](docs/preview-clean.png)

## Установка

Скачайте **[install.bat](https://github.com/Kochan29k/spotify-anticensor-addons/raw/main/install.bat)** и запустите двойным щелчком. Подтвердите запрос прав администратора.

Батник сам:

1. поставит обычный Spotify (версию из Microsoft Store заменит на десктопную — Spicetify с Store-версией не работает);
2. поставит Spicetify;
3. скачает репозиторий в `%LOCALAPPDATA%\AntiCensorAddons`;
4. соберёт свежий индекс и разложит три расширения;
5. пропишет `extensions` в конфиг и выполнит `spicetify apply`.

Нужны Windows 10/11 x64, интернет и ~400 МБ на диске. Уже установленный Spotify не переставляется, если это не Store-версия.

Ручной путь и откат — в [INSTALL.md](INSTALL.md).

### Через Marketplace

Расширение есть в [Spicetify Marketplace](https://github.com/spicetify/marketplace): вкладка Extensions → поиск «AntiCensor» → установить **AntiCensor** и **AntiCensor Volume**, значки — по желанию. Marketplace раскладывает файлы сам, полный установщик для этого не нужен.

## Обновление базы

База обновляется сама: расширение раз в час тихо проверяет [манифест версии](data/index.json) у репозитория и подтягивает свежий индекс. Кэш лежит в `localStorage`, так что без интернета запускается последняя скачанная версия. Обновления из форка — через параметр `-RepoUrl` в `tools/refresh.ps1`.

Пересобрать вручную:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

`data/merged.json` — снимок индекса на момент сборки, его можно править вручную.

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

## Если форкаете

- Замените `Kochan29k/spotify-anticensor-addons` в `install.bat`, `tools/install.ps1` и в `git clone` из [INSTALL.md](INSTALL.md).
- Передайте свой адрес в параметр `-RepoUrl` у `tools/refresh.ps1`: без этого автообновление тянет базу из этого репозитория.
- Новые базы — в `tools/rebuild.ps1` (функция `LoadUrls` и блок разбора README) и в «Источники».
- Своё имя в `LICENSE` и разделе «Авторство».
- Карточки Marketplace — в отдельном служебном репозитории: поиск GitHub не показывает форки, поэтому в Marketplace попадает только он, а ссылки на файлы ведут сюда.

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

Владелец и автор проекта — **Kochan29k** ([Telegram](https://t.me/Kochan29k)): идея, требования, приёмка, публикация.

Соавторы:

- **DeepSeek V4.1 Flash 1017** (OpenCode) — код аддонов, сборка индекса, отладка в живом клиенте, тексты;
- авторы баз [fcensor-data](https://github.com/fcensor-data) и [Hazzz895](https://github.com/Hazzz895) — данные замен, без них индекс пустой;
- [vvertax](https://github.com/vvertax) — исходное расширение AntiCensor, с которого сделан форк.

Коммиты помечены трейлером `Co-authored-by: DeepSeek V4.1 Flash 1017 (OpenCode)`.

Связь: [@Kochan29k](https://t.me/Kochan29k), баги — в [issues](https://github.com/Kochan29k/spotify-anticensor-addons/issues).
