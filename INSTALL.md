# Установка

Всё делается на свой риск: расширения лезут в воспроизведение и громкость.

## 1. Spicetify

Нужен установленный [Spicetify](https://spicetify.app) с рабочим `spicetify apply` и Spotify, к которому он уже применяется. Если `spicetify --version` не отвечает, сначала настройте Spicetify.

## 2. Файлы

```powershell
git clone https://github.com/kiril/spotify-anticensor-addons
cd spotify-anticensor-addons
```

Без git можно скачать ZIP и распаковать.

## 3. Сборка и установка

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

Скрипт:

1. скачивает манифесты баз и собирает `data/merged.json`;
2. скачивает актуальный AntiCensor, вшивает индекс и убирает обнуление громкости;
3. копирует `AntiCensor.js`, `AntiCensorBadges.js`, `AntiCensorVolume.js` в `%LOCALAPPDATA%\spicetify\Extensions`;
4. вызывает `spicetify apply`.

Только пересобрать индекс без установки:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall
```

## 4. Конфиг

В `%APPDATA%\spicetify\config-xpui.ini`:

```ini
extensions = AntiCensor.js|AntiCensorBadges.js|AntiCensorVolume.js
```

Файлы разделяются вертикальной чертой. Если строка уже есть, добавьте недостающие имена.

## 5. Перезапуск

Полностью закройте Spotify (включая трей) и запустите снова. Расширения подхватываются только при старте.

## Проверка

- В плейлисте у треков с заменой появляется красная обводка Explicit.
- При запуске такого трека под основным ползунком появляется второй, а оригинал замолкает.
- Кнопка-динамик слева от второго ползунка возвращает звук оригинала.
- На треке без замены второго ползунка нет, звук обычный.

## Откат

Удалите три файла из `%LOCALAPPDATA%\spicetify\Extensions`, уберите их из `extensions` в конфиге и выполните `spicetify apply`.

## Если что-то сломалось

- Значков нет: проверьте `window.__AC_INDEX.length` в консоли клиента (DevTools через `--remote-debugging-port=9222`). Ноль — индекс не вшился, повторите `refresh.ps1`.
- Ползунок не появляется: в текущем клиенте мог смениться `[data-testid="volume-bar"]`, правьте селектор в `extensions/AntiCensorVolume.js`.
- Звук не вернулся: нажмите штатный динамик или кнопку слева от второго ползунка; состояние восстановится на следующем треке в любом случае.
