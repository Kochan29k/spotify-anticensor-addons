# AntiCensor

Заменяет цензурированные треки в Spotify на нецензурированные версии из открытых баз сообществ. Сначала ищет по Spotify ID, затем по нормализованным названию и исполнителю.

- Красная обводка штатной иконки Explicit у треков, для которых есть замена. Если Explicit нет — маленькая «E» в красной рамке (это делает расширение AntiCensor Badges).
- Блок-лист «удалить замену» важнее любых совпадений, свои ссылки — через `anticensor_overrides`.
- База обновляется сама раз в час. Без сети играет последняя скачанная версия.

## Установка

Spicetify Marketplace → Extensions → найти **AntiCensor** → Install. Затем поставьте **AntiCensor Volume** — без него подмена играет одновременно с оригиналом. **AntiCensor Badges** — по желанию.

Полный установщик со Spotify, Spicetify и аддонами в один файл — в [README](https://github.com/Kochan29k/spotify-anticensor-addons#установка).

## Ограничения

Работает только там, где в базе есть совпадение. Разметка Spotify меняется, селекторы живут в `extensions/`.

Лицензия MIT, кредиты и лицензии источников — в [NOTICE](https://github.com/Kochan29k/spotify-anticensor-addons/blob/main/NOTICE.md).
