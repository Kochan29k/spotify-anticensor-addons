# Spotify API checkup

> **Связанные проекты:** этот скрипт готовит кандидатов для ручной проверки. Для просмотра очереди и фиксации решений используйте [Spotify Track Review](https://github.com/Kochan29k/spotify-track-review). Назначение расширения AntiCensor, его рабочие данные и общий порядок проверки описаны в [`docs/spotify-track-review.md`](../../docs/spotify-track-review.md).

Историческая локальная копия checker. Каноническая переносимая версия и актуальная инструкция опубликованы в [Spotify Track Review](https://github.com/Kochan29k/spotify-track-review/tree/main/tools/spotify-api-checkup). Она запускается из checkout Track Review с параметром `-AntiCensorPath`, читает `.env` из указанного AntiCensor и пишет результаты/checkpoint только в локальную папку Track Review `tools/spotify-api-checkup/results/`.

Существующие рабочие связи и файлы очереди AntiCensor скрипт не меняет.
Даже результат `high` — только сильный кандидат для чеккера, не подтверждённая связь.

## Связь с AntiCensor и Track Review

AntiCensor использует `data/spotify-matches.json` для сопоставления Spotify track ID с ID исходного трека в базе замен. Эта таблица встраивается в `extensions/AntiCensor.js`, и runtime может использовать найденный Spotify ID напрямую. Поэтому ошибочное подтверждение способно направить воспроизведение на неподходящую замену.

Поток проверки разделён на три шага:

1. Этот API-чеккер предлагает кандидатов; его `high` — автоматическая оценка, а не подтверждение.
2. Spotify Track Review импортирует `review.jsonl`; человек сравнивает трек Spotify с исходной аудиозаменой, записывает решение и экспортирует журнал/интеграционный файл.
3. Только после проверки результата человеком подтверждённые Spotify ID можно вручную перенести в `data/spotify-matches.json` в схеме проекта. Экспорт `spotify-partner-extension.json` не является прямой заменой этого файла: у него другая структура и ключи.

Ни чеккер, ни Track Review не изменяют рабочие соответствия автоматически. Не импортируйте весь список `high` без проверки версии аудио (edit, remix, live, remaster), артиста и региональной доступности. См. также документацию Track Review: https://github.com/Kochan29k/spotify-track-review#readme.

## Исторический запуск

Команда ниже относится к исходной локальной версии скрипта и не соответствует актуальной переносимой версии:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/check.ps1
```

В legacy-скрипте по умолчанию проверяются первые 30 несвязанных треков. Для выборки другого
размера:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/check.ps1 -Limit 100
```

Для полного прохода legacy-скриптом по всем текущим несвязанным трекам:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/check.ps1 -All
```

Скрипт сохраняет checkpoint после каждых 25 записей; интервал можно изменить
через `-CheckpointEvery 10`.

Если legacy-запуск `-All` прервался, для продолжения используйте ID папки из вывода
предыдущего запуска:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/check.ps1 -All -ResumeRunId 20261214-184236-900
```

В этой локальной копии остаётся известный дефект resume: `retry` считается завершённым. Не используйте её для новых запусков; обновляйте/продолжайте проход переносимой версией из Track Review.

В legacy-скрипте результаты каждого запуска получают отдельную папку по времени запуска. В ней:

- `results.json` — полные ответы, ранжированные кандидаты и ошибки;
- `review.jsonl` — записи для импорта в Spotify Track Review;
- `summary.json` — количество проверенных треков, кандидатов и ошибок.

В legacy-`review.jsonl` есть и `id`, и `source_id`: чеккер использует `id` как
идентификатор карточки, а `source_id` сохраняет явную связь с Яндекс-базой.

Запрос legacy-версии идёт в Spotify Web API с `market=US`. При пустом результате скрипт
повторяет поиск только по названию. При HTTP 429 скрипт сохраняет checkpoint и
останавливается, не ожидая часами и не повторяя запросы автоматически. После
времени `Retry-After` обычный запуск можно продолжить с тем же `-ResumeRunId`,
но для строк со статусом `retry` действует ограничение, описанное выше.

## Историческая справка: ISRC и регионы лучшего кандидата

Для старого локального запуска можно запросить подробности Spotify только для первого
кандидата каждой записи. Legacy-скрипт добавит к нему ISRC и `available_markets`, не
запрашивая эти поля у остальных девяти кандидатов:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/spotify-api-checkup/enrich-best-candidates.ps1 -RunId 20261214-184236-900
```

Если Spotify вернул `QUOTA_EXCEEDED`, результаты сохраняются. После времени из
`Retry-After` ту же команду можно запустить снова: уже обогащённые записи будут
пропущены.

ISRC из источника Яндекса можно будет сопоставлять с ISRC лучшего Spotify-кандидата.
Точное совпадение — сильный сигнал, что найден тот же мастер-записи, и уменьшит
ручную проверку. Оно не заменяет проверку подходящей версии аудио: edit, remix,
live или remaster могут иметь другой ISRC.
