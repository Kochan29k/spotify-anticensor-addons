# AntiCensor Add-ons для Spotify

Форк [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor) для Spicetify: замена треков версиями из баз сообществ, красная отметка доступных замен и регулировка громкости штатным фейдером Spotify.

Windows, Spicetify, Spotify 1.2.x.

Объединённая база, кнопка EXPLT, красный интерфейс замены и калибровка громкости. История изменений — [CHANGELOG.md](CHANGELOG.md).

[![Spicetify](https://img.shields.io/badge/Spicetify-extension-1ed760)](https://spicetify.app) [![Windows](https://img.shields.io/badge/platform-Windows-0078d4)](#установка) [![Telegram](https://img.shields.io/badge/Telegram-@Kochan29k-26A5E4?logo=telegram&logoColor=white)](https://t.me/Kochan29k) [![Поддержать проект](https://img.shields.io/badge/Donate-Поддержать-ff5b5b)](https://web.tribute.tg/d/WxQ)

![AntiCensor Add-ons](docs/hero.jpg)

## Что внутри

| Файл | Назначение |
|---|---|
| `extensions/AntiCensor.js` | AntiCensor со встроенным объединённым индексом и поиском по названию и исполнителю |
| `extensions/AntiCensorBadges.js` | Исходный код отметок, включаемый в расширение при сборке |
| `tools/index-runtime.js` | Поиск и обновление индекса в клиенте |
| `data/spotify-matches.json` | Проверенные по метаданным соответствия Spotify ID и ID треков из базы источников |
| `tools/rebuild.ps1` | Сборка индекса из баз-источников в `data/merged.json` и `data/index.json` |
| `tools/refresh.ps1` | Пересборка индекса, патч AntiCensor, установка в Spicetify |
| `tools/install.ps1` | Установщик: Spotify, Spicetify, расширения, конфиг |
| `install.bat` | Обёртка установщика для запуска в один клик |
| `tools/spotify-api-checkup/` | Необязательный исследовательский скрипт Spotify Web API: собирает кандидатов и очередь для ручной проверки; сам не меняет рабочие связи |

Для установки используется одно расширение `AntiCensor.js`. Файлы `AntiCensorBadges.js` и `AntiCensorVolume.js` — исходники компонентов; отдельно подключать их не нужно.

## Возможности

- Подмена зацензуренного трека на нецензурированный: сначала по точному Spotify ID, затем по названию и исполнителю; для названий со звёздочками используется однозначное совпадение.
- Блок-лист «удалить замену» имеет приоритет над любыми совпадениями. Свои ссылки — через `anticensor_overrides`.
- Красная обводка стоит только у треков, для которых в базе реально есть замена. Если Explicit у трека нет, но замена есть, рисуется маленькая «E» в красной рамке.
- Слайдер управляет громкостью оригинала или замены. Во время замены оригинальный поток заглушён; кнопка EXPLT переключает версию.
- Громкость замены откалибрована по измерениям относительно Spotify; рядом со слайдером показывается текущий процент громкости.
- Кнопка RMS открывает общую и индивидуальную поправку для заменённых треков от `−12` до `+12 dB`, включая дробные значения.
- Оригинальный и красный слайдеры используют сопоставимый кастомный вид.
- На смене трека mute и громкость восстанавливаются даже если аудио удаляется с задержкой.
- Отдельная кнопка Ex рядом с управлением треком отключает или снова включает автоматическую замену именно для текущего трека. Настройка сохраняется локально; те же действия доступны через контекстное меню.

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
4. соберёт свежий индекс и установит расширение;
5. пропишет `extensions` в конфиг и выполнит `spicetify apply`.

Нужны Windows 10/11 x64, интернет и ~400 МБ на диске. Уже установленный Spotify не переставляется, если это не Store-версия.

Ручной путь и откат — в [INSTALL.md](INSTALL.md).

### Через Marketplace

В [Spicetify Marketplace](https://github.com/spicetify/marketplace): вкладка Extensions → поиск «AntiCensor» → установить **AntiCensor**.

## Обновление базы

Расширение проверяет исходные базы при запуске и затем раз в час, собирает индекс и сохраняет последнюю успешную версию в `localStorage`. При подозрительно неполном ответе обновление отклоняется; ранее найденные записи сохраняются, даже если исчезли из источника. Для воспроизведения замен нужен интернет.

Пересобрать вручную:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

`data/merged.json` — снимок индекса на момент сборки. Отдельная таблица `data/spotify-matches.json` содержит подтверждённые соответствия Spotify ID, включая ручные аналоги и регионально недоступные записи; при сборке она встраивается в расширение. Аудио каждой замены требует отдельной проверки.

### Поиск и ручная проверка Spotify ID

Для поиска возможных соответствий используется переносимый PowerShell-чеккер из [Spotify Track Review](https://github.com/Kochan29k/spotify-track-review/tree/main/tools/spotify-api-checkup). Он читает несвязанные треки из локального checkout AntiCensor, ищет кандидатов в Spotify Web API и сохраняет checkpoint/`review.jsonl` в checkout Track Review. Запуск и параметры описаны в [инструкции](https://github.com/Kochan29k/spotify-track-review/blob/main/tools/spotify-api-checkup/README.md). Чеккер — исследовательский инструмент: оценки `high`, `review` и результат API не являются подтверждёнными связями и не меняют `data/spotify-matches.json`.

Для просмотра и ручной проверки очереди используется отдельное браузерное приложение [Spotify Track Review](https://github.com/Kochan29k/spotify-track-review). Из него можно подтвердить подходящую версию, указать другой Spotify ID, отметить региональную недоступность, сохранить заметки и экспортировать журнал решений. Само приложение не вызывает Spotify API и не загружает изменения в этот репозиторий.

Рекомендуемый поток: подготовить кандидатов чеккером → импортировать `review.jsonl` в Track Review → вручную проверить Spotify-кандидата и соответствующую аудиозамену → экспортировать решения → отдельно проверить и преобразовать подтверждённые записи в формат `data/spotify-matches.json`. Форматы экспорта Track Review и рабочей таблицы расширения различаются; автоматическое слияние не выполняется. Подробности и схема полей — в [`docs/spotify-track-review.md`](docs/spotify-track-review.md).

## Как это работает

- `tools/rebuild.ps1` читает `README.md` и `list_v2.json` из баз-источников, сопоставляет треки по ID и собирает `{t, a, u}`: нормализованное название, исполнители, прямая ссылка на файл.
- `AntiCensor.js` получает индекс в `window.__AC_INDEX` и ищет замену: точный ID из официальной базы и локальных overrides, затем нормализованное название и исполнитель. Блок-лист проверяется первым.
- Подмена — отдельный `audio` с `raw.githubusercontent.com`, синхронизированный с прогрессом. Основной поток заглушается на время замены.
- Значок ищет треки по React-пропсам (`__reactProps$*`, поле `uri`), а не по `a[href*="/track/"]`: в текущем клиенте таких ссылок в списках нет.

## Ограничения

- Работает только там, где есть совпадение в базе. Треки вне баз не трогаются.
- Некоторые файлы баз лежат на чужих серверах и иногда отдают 404 или таймаут — расширение тогда играет оригинал.
- Разметка Spotify меняется. Если значки или ползунок пропали, скорее всего поменялись селекторы — см. `extensions/*.js`.
- При ошибке обновления используется последний успешный индекс; доступность отдельных файлов источников не гарантирована.
- При недоступности источника или подозрительно неполном ответе обновление не применяется: сохраняется последняя успешная база.

## Если форкаете

- Замените `Kochan29k/spotify-anticensor-addons` в `install.bat`, `tools/install.ps1` и в `git clone` из [INSTALL.md](INSTALL.md).
- Автообновление клиентского индекса использует адреса источников в `tools/index-runtime.js`.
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
