# Spotify ID checker, Track Review и расширение AntiCensor

Этот документ описывает, как соотносятся три части процесса: расширение AntiCensor, API-чеккер кандидатов и браузерный инструмент Spotify Track Review.

## Проекты и назначение

### AntiCensor Add-ons

Репозиторий [spotify-anticensor-addons](https://github.com/Kochan29k/spotify-anticensor-addons) — расширение Spicetify для Spotify. Оно находит аудиозамену в объединённом индексе и подменяет воспроизведение, показывает отметки, управляет громкостью и позволяет переключать версии. Основные данные:

- `data/merged.json` — индекс записей источников замен: исходный/Yandex ID, название `t`, исполнители `a`, URL файла `url`.
- `data/spotify-matches.json` — соответствия Spotify ID (`spotify_id`) и исходного ID базы (`yandex_id`), которые расширение использует для точного поиска.
- `extensions/AntiCensor.js` — собранный runtime; индекс и Spotify-связи встраиваются при сборке.
- `tools/rebuild.ps1` и `tools/refresh.ps1` — получение/сборка индекса и расширения.

Привязка Spotify ID в runtime важна: если её подтвердить ошибочно, расширение может выбрать аудиозамену для другого исходного трека или неподходящей версии. Не добавляйте автоматические результаты только на основании оценки `high`.

### Spotify API checkup

`tools/spotify-api-checkup/check.ps1` — локальный PowerShell-инструмент. Он читает `data/merged.json`, пропускает исходные ID, уже присутствующие в `data/spotify-matches.json`, ищет кандидатов через Spotify Web API и сохраняет результаты в `tools/spotify-api-checkup/results/<run-id>/`.

- `results.json` — checkpoint и подробные кандидаты;
- `review.jsonl` — очередь, которую можно импортировать в Spotify Track Review;
- `summary.json` — сводка прохода;
- `enrich-best-candidates.ps1` — отдельный этап для ISRC и регионов лучшего кандидата.

Чеккер берёт credentials из локального `.env`; секреты нельзя добавлять в Git. Он не редактирует `data/spotify-matches.json`. Значение `confidence: high` — автоматическая оценка по метаданным, не человеческая верификация. Поиск зависит от рынка Spotify, а версия записи (remix/live/edit/remaster) требует отдельной проверки.

### Spotify Track Review

[Spotify Track Review](https://github.com/Kochan29k/spotify-track-review) — отдельное локальное браузерное приложение для ручной сверки. Оно импортирует JSON/JSONL, показывает исходную аудиозамену и Spotify-кандидатов, позволяет слушать/открывать кандидатов и фиксировать решение. Решения сохраняются в `localStorage` браузера; приложение не вызывает Spotify Web API и не записывает результаты в AntiCensor.

Репозиторий Track Review содержит образцы реальной проверки:

- `data/spotify-review-before.jsonl` — входная очередь;
- `data/spotify-review-after-decisions.json` — полный журнал решений;
- `data/spotify-review-after-partner-extension.json` — пример интеграционного экспорта подтверждённых соответствий.

Эти файлы демонстрируют структуру и ранее проверенный набор. Они не синхронизируются с текущими `data/merged.json`/`data/spotify-matches.json` автоматически.

## Рабочий процесс

1. **Подготовить кандидатов.** Запустить API-чеккер для несвязанных исходных ID. Для короткого теста используйте ограничение `-Limit`; полный проход запускается с `-All`. Перед долгим проходом учитывайте квоту Spotify и `Retry-After`.
2. **Импортировать очередь.** В Track Review нажать «Импорт JSON» и выбрать `review.jsonl` конкретного запуска. В каждой записи `id`/`source_id` связывают карточку с исходным ID; `replacement_url` ведёт к аудиозамене.
3. **Проверить вручную.** Сравнить Spotify-кандидатов, исполнителей, название, длительность/версию и саму аудиозамену. Выбрать подтверждение, несовпадение, другую версию, спорный результат, ручной Spotify-трек или региональную недоступность. Не считать статус Spotify availability гарантией доступности для каждого пользователя.
4. **Экспортировать.** «Экспорт решений» создаёт полный журнал `spotify-track-decisions.json`; «Экспорт для базы» создаёт `spotify-partner-extension.json` формата `spotify-track-extension-v1`, сгруппированный по исходному ID и способный содержать несколько Spotify tracks.
5. **Отдельно интегрировать.** Сверить подтверждённый экспорт с текущей версией данных AntiCensor и вручную сформировать записи `data/spotify-matches.json`. После этого выполнить проверку ID/статусов/конфликтов и сборку расширения в отдельной рабочей копии.

### Форматы не взаимозаменяемы

Запись `review.jsonl` от API-чеккера содержит поля вроде `source_id`, `title`, `artists`, `replacement_url`, `confidence`, `auto_candidate`, `candidates`. Track Review понимает этот вход.

`spotify-track-decisions.json` — журнал с состояниями ручной проверки. `spotify-partner-extension.json` — групповой интеграционный пример; его `source_id` и `spotify_tracks[]` не совпадают со схемой рабочей таблицы AntiCensor. Рабочая таблица AntiCensor — массив объектов с `spotify_id`, `yandex_id`, метаданными и статусом. Поэтому простое копирование/переименование файла экспорта не является корректным импортом.

Ключ сопоставления нужно сверять с текущими данными проекта: в checker/review это `source_id`, в AntiCensor — `yandex_id`. `replacement_url` полезен как дополнительная проверка того, что карточка относится к той же аудиозамене. При конфликте одного Spotify ID с несколькими исходными ID сначала разрешите конфликт вручную; Track Review исключает конфликтующие Spotify IDs из партнёрского экспорта.

## Предупреждения по текущему состоянию чеккера

На момент аудита локальный checkpoint `20261214-184236-900` содержал 1 326 из 2 806 треков: 887 `high`, 438 `review`, 1 `retry`; запрос остановился на HTTP 429 с `Retry-After: 85900`. Результаты прохода не были внесены в рабочие соответствия.

В проверенном локальном коде есть дефект resume: строки `retry` считаются завершёнными при `-ResumeRunId`, поэтому повторный запуск может их пропустить. Исправьте/обработайте retry до продолжения такого запуска. Старый параллельный сканер также использует короткие фиксированные повторы 429 и не подходит для продолжения прохода при квотном ограничении.

Это замечание относится к локальным скриптам чеккера, которые на момент аудита не входили в GitHub-коммит AntiCensor. Проверьте, что версия в рабочем checkout соответствует коду, который запускаете.

## Где смотреть

- AntiCensor README: https://github.com/Kochan29k/spotify-anticensor-addons#readme
- API checker README: [`../tools/spotify-api-checkup/README.md`](../tools/spotify-api-checkup/README.md)
- Spotify Track Review README: https://github.com/Kochan29k/spotify-track-review#readme
- Формат/статусы связей AntiCensor: `data/spotify-matches.json`
- Локальный конфиг credentials: `.env` (не публиковать)
