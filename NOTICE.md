# Авторство и лицензии

## Этот репозиторий

Это неофициальный форк [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor) (апстрим заархивирован 17 июня 2026, issues отключены). Форк не связан с автором апстрима; все претензии по доработкам — сюда, по исходной логике — к апстриму.

Код аддонов, сборка индекса, отладка и тексты — **DeepSeek V4.1 Flash 1017** (OpenCode) по заданию **Kochan29k** ([Telegram](https://t.me/Kochan29k)), 3 декабря 2026. Владелец проекта и приёмка — Kochan29k.

Соавторы данных и исходной логики перечислены в [README.md](README.md#авторство): авторы баз fcensor-data и Hazzz895, автор апстрима vvertax.

Исходный код репозитория (всё, что не является чужими файлами ниже) — MIT, см. `LICENSE`.

## Чужие файлы

### vvertax/AntiCensor

`extensions/AntiCensor.js` — изменённая сборка [vvertax/AntiCensor](https://github.com/vvertax/AntiCensor): вшит индекс, добавлен резервный поиск по названию и исполнителю, убрано обнуление громкости. Лицензия в апстриме не указана; права принадлежат автору. При расхождении поведения ориентируйтесь на апстрим.

### Базы замен

- [fcensor-data/FkCensorData](https://github.com/fcensor-data/FkCensorData) и хранилища `FkCensorData_01…18`
- [Hazzz895/FckCensorData](https://github.com/Hazzz895/FckCensorData)

Данные и ссылки на файлы принадлежат авторам баз. Лицензии в апстримах не указаны. В репозитории лежит только производный индекс (`data/merged.json`), собранный из публичных манифестов.

### Spicetify

[Spicetify](https://spicetify.app) распространяется под MIT. Здесь он не используется как код, только как платформа.

### Отдельная реализация для iOS

[EeveeAntiCensor](https://github.com/Roylax1337/EeveeAntiCensor) — самостоятельный нативный проект для Spotify на iOS, автор и разработчик — [Roylax1337](https://github.com/Roylax1337). Проект использует каталог AntiCensor Add-ons; его код, установка, поддерживаемые версии и лицензии относятся к репозиторию EeveeAntiCensor и не входят в этот проект.

## Аудио

Файлы замен хостятся на `raw.githubusercontent.com` в репозиториях баз. Репозиторий не хранит аудио и не претендует на права на него.
