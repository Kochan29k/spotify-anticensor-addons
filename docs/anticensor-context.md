# AntiCensor — рабочий контекст

## Назначение и архитектура

AntiCensor Add-ons — форк расширения Spicetify для Spotify Desktop. Основной runtime — `extensions/AntiCensor.js`; расширение находит аудиозамену сначала по точному Spotify ID, затем по нормализованным названию и исполнителю. Неоднозначные совпадения не выбираются наугад. При поиске по названию учитываются маркеры версий (`remix`, `live`, `acoustic`, `instrumental`, `remaster`, `radio edit` и другие) и предпочтение основному исполнителю. ISRC и длительность исходных записей в базах FcCensor отсутствуют, поэтому автоматически не сравниваются. Подмена воспроизводит аудио из базы источников, синхронизируя её с прогрессом Spotify.

Основные данные и файлы:

- `data/merged.json` — собранный индекс источников замен; в записях используются исходный ID, название, исполнители и URL аудио.
- `data/spotify-matches.json` — рабочие проверенные связи Spotify ID (`spotify_id`) с исходным ID записи базы (`yandex_id`), включая метаданные/статус.
- `extensions/AntiCensor.js` — runtime расширения и встроенные при сборке данные.
- `extensions/AntiCensorBadges.js` — исходный код отметок, включаемый при сборке.
- `extensions/AntiCensorIntegration.js` — обмен очередью и решениями с Track Review; вставляется в собранный `AntiCensor.js` через `tools/refresh.ps1`.
- `tools/rebuild.ps1` — построение индексов; `tools/refresh.ps1` — обновление/установка; `tools/install.ps1` и `install.bat` — установка.
- `docs/spotify-track-review.md` — схема обмена данными с API-чеккером и ручным Track Review.
- `docs/integration-contract.md` — канонический контракт обмена (approved v1).

## Решения и осторожность

- Автоматическая оценка кандидата, в том числе `confidence: high`, не является ручным подтверждением. Не переносить автоматически результаты API-чеккера в рабочую таблицу.
- Ошибочная связь `spotify_id` → исходный ID может направить runtime на неверное аудио или версию трека. Проверять ID, исходную запись и аудиозамену.
- `spotify-partner-extension.json` и `spotify-track-decisions.json` — не формат `data/spotify-matches.json`; преобразование и применение выполняются отдельно, с проверкой конфликтов.
- При конфликте одного Spotify ID с несколькими исходными ID сначала требуется ручное разрешение. Региональная доступность не гарантирует воспроизведение для всех пользователей.
- Не публиковать `.env`, локальные credentials, checkpoint, пользовательские решения или приватные данные без отдельного разрешения.
- Локальные решения Track Review хранятся в браузерном `localStorage` отдельно от онлайн-каталога и Git. Изменение `replacement_url` или новый кандидат после `no_spotify_match` требуют повторной проверки; автоматически к новой замене они не применяются.
- Локальные решения можно выгрузить и восстановить отдельным файлом (`anticensor-local-decisions`), просмотреть списком и удалить по одному. Импорт не смешивает их с публичной таблицей и не удаляет существующие записи молча.
- Экспорт очереди и импорт решений ничего не пишут в `data/spotify-matches.json` и файлы проекта. Применение выполняется только локально и требует явного подтверждения.

## Команды

Из корня проекта в Windows PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\rebuild.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

Установка для Windows описана в `INSTALL.md`; `install.bat` — обёртка установки. Для Track Review запускайте отдельный чеккер из его собственного checkout и передавайте AntiCensor через `-AntiCensorPath`; не переносите checker output напрямую в рабочую таблицу.

## Связь с Track Review

Spotify Track Review — отдельное локальное браузерное приложение. API-чеккер читает `data/merged.json` и `data/spotify-matches.json` для поиска кандидатов и создаёт локальные результаты `review.jsonl` в Track Review. Ручная проверка хранится в браузерном `localStorage` и экспортируется отдельно. Track Review не редактирует файлы AntiCensor. Для интеграции нужно вручную сверить `source_id` с `yandex_id`, проверить `replacement_url`, Spotify ID, версию и конфликты, затем сформировать кандидат изменений и проверить его до применения.

В AntiCensor добавлен раздел «Обмен с Track Review»: экспорт очереди в JSONL по контракту v1 и импорт решений в режиме сверки. Импорт принимает контрактный JSONL, `spotify-track-decisions.json` и `spotify-partner-extension.json`, показывает конфликты и устаревшие ссылки, а применяет решения только локально. Публикация в `data/spotify-matches.json` остаётся отдельным ручным действием.

«Треки для диагностики» — отдельный список проблемных случаев. Его можно экспортировать в Track Review целиком или по одному треку; уже проверенные пары пропускаются, а изменившиеся ссылки требуют повторной проверки. Импорт диагностического файла возвращает записи только в этот список. «Резервная копия баз» заменяет снимок базы целиком и не является обменом с Track Review.

Подробная схема процесса: [`spotify-track-review.md`](spotify-track-review.md). Канонический формат обмена: [`integration-contract.md`](integration-contract.md). Канонический соседний проект Track Review: отдельный checkout [spotify-track-review](https://github.com/Kochan29k/spotify-track-review).
