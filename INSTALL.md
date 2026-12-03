# Установка

Всё делается на свой риск: расширения лезут в воспроизведение и громкость.

## Быстро: один батник

1. Скачайте [install.bat](https://github.com/Kochan29k/spotify-anticensor-addons/raw/main/install.bat).
2. Запустите двойным щелчком и подтвердите UAC.
3. Дождитесь окна «Установка завершена».

Что делает скрипт:

- ставит обычный Spotify с `download.scdn.co` (или через winget), версию из Microsoft Store удаляет — Spicetify её не поддерживает;
- ставит Spicetify с официального установщика (резерв — winget);
- бэкапит конфиг и прописывает `spotify_path`, `prefs_path` и `extensions`;
- качает репозиторий в `%LOCALAPPDATA%\AntiCensorAddons`, собирает свежий индекс, копирует расширения;
- выполняет `spicetify apply` и запускает Spotify.

Нужны Windows 10/11 x64, интернет, права администратора. Старый конфиг остаётся в `config-xpui.ini.bak-installer`.

Отладочные ключи (запуск из PowerShell): `-SkipSpotify`, `-SkipSpicetify`, `-NoLaunch`, `-NoApply`, `-NoPause`.

## Вручную

### 1. Spicetify

Нужен установленный [Spicetify](https://spicetify.app) с рабочим `spicetify apply` и Spotify, к которому он уже применяется (не из Microsoft Store). Если `spicetify --version` не отвечает, сначала настройте Spicetify.

### 2. Файлы

```powershell
git clone https://github.com/Kochan29k/spotify-anticensor-addons
cd spotify-anticensor-addons
```

Без git можно скачать ZIP и распаковать.

### 3. Сборка и установка

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

Скрипт:

1. скачивает манифесты баз и собирает `data/merged.json` + `data/index.json`;
2. скачивает актуальный AntiCensor, вшивает индекс, добавляет автообновление базы и убирает обнуление громкости;
3. копирует `AntiCensor.js`, `AntiCensorBadges.js`, `AntiCensorVolume.js` в `%LOCALAPPDATA%\spicetify\Extensions`;
4. вызывает `spicetify apply`.

Только пересобрать индекс без установки:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall
```

### 4. Конфиг

В `%APPDATA%\spicetify\config-xpui.ini`:

```ini
extensions = AntiCensor.js|AntiCensorBadges.js|AntiCensorVolume.js
```

Файлы разделяются вертикальной чертой. Если строка уже есть, добавьте недостающие имена.

### 5. Перезапуск

Полностью закройте Spotify (включая трей) и запустите снова. Расширения подхватываются только при старте.

## Проверка

- В плейлисте у треков с заменой появляется красная обводка Explicit.
- При запуске такого трека под основным ползунком появляется второй, а оригинал замолкает.
- Кнопка-динамик слева от второго ползунка возвращает звук оригинала.
- На треке без замены второго ползунка нет, звук обычный.

## Обновление базы

Автоматически: раз в час при запущенном клиенте. Вручную:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

## Откат

Удалите три файла из `%LOCALAPPDATA%\spicetify\Extensions`, уберите их из `extensions` в конфиге и выполните `spicetify apply`. Вернуть конфиг из бэкапа: `config-xpui.ini.bak-installer`.

## Если что-то сломалось

- Значков нет: проверьте `window.__AC_INDEX.length` в консоли клиента (DevTools через `--remote-debugging-port=9222`). Ноль — индекс не вшился, повторите `refresh.ps1`.
- Ползунок не появляется: в текущем клиенте мог смениться `[data-testid="volume-bar"]`, правьте селектор в `extensions/AntiCensorVolume.js`.
- Звук не вернулся: нажмите штатный динамик или кнопку слева от второго ползунка; состояние восстановится на следующем треке в любом случае.
- «Spicetify не видит Spotify»: если стоит версия из Microsoft Store, удалите её и поставьте с spotify.com.

Не помогло — напишите в [Telegram](https://t.me/Kochan29k) или в [issues](https://github.com/Kochan29k/spotify-anticensor-addons/issues) с версией Spotify и текстом ошибки.
