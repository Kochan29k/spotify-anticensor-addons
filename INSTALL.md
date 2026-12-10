# Установка

Всё делается на свой риск: расширения лезут в воспроизведение и громкость.

## Быстро: один батник

1. Скачайте [install.bat](https://github.com/Kochan29k/spotify-anticensor-addons/raw/main/install.bat).
2. Запустите двойным щелчком и подтвердите UAC.
3. Дождитесь окна «Установка завершена».

Что делает скрипт:

- ставит обычный Spotify с `download.scdn.co` (или через winget), версию из Microsoft Store удаляет — Spicetify её не поддерживает;
- ставит Spicetify с официального установщика (резерв — winget);
- бэкапит конфиг, прописывает `spotify_path`, `prefs_path` и `extensions`, удаляет из конфигурации и каталога старые отдельные `AntiCensorBadges.js` и `AntiCensorVolume.js`;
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
3. проверяет, что индекс не пустой и расширение собрано полностью;`n4. копирует `AntiCensor.js` в `%LOCALAPPDATA%\spicetify\Extensions`;
5. вызывает `spicetify apply`.

Только пересобрать индекс без установки:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall
```

### 4. Конфиг

В `%APPDATA%\spicetify\config-xpui.ini`:

```ini
extensions = AntiCensor.js
```

Файлы разделяются вертикальной чертой. Сохраните другие свои расширения. При ручной установке уберите из строки старые `AntiCensorBadges.js` и `AntiCensorVolume.js`.

Если старые Badges и Volume были установлены через Marketplace, удалите их отдельно или установите только объединённый AntiCensor.

### 5. Перезапуск

Полностью закройте Spotify (включая трей) и запустите снова. Расширения подхватываются только при старте.

## Проверка

- В плейлисте у треков с заменой появляется красная обводка Explicit.
- При запуске такого трека оригинал замолкает, а штатный ползунок управляет громкостью замены.
- Кнопка EXPLT переключает версию трека.`n- При быстром переходе между треками предыдущая замена останавливается, а громкость и mute возвращаются к состоянию Spotify.

## Обновление базы

Автоматически: раз в час при запущенном клиенте. Вручную:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1
```

## Откат

Удалите `AntiCensor.js` из `%LOCALAPPDATA%\spicetify\Extensions`, уберите его из `extensions` в конфиге и выполните `spicetify apply`. Вернуть конфиг из бэкапа: `config-xpui.ini.bak-installer`.

## Если что-то сломалось

- Значков нет: проверьте `window.__AC_INDEX.length` в консоли клиента (DevTools через `--remote-debugging-port=9222`). Ноль — индекс не вшился, повторите `refresh.ps1`.
- Если громкость или звук работают некорректно, проверьте версию Spotify и сообщите о проблеме в issues.
- «Spicetify не видит Spotify»: если стоит версия из Microsoft Store, удалите её и поставьте с spotify.com.

Не помогло — напишите в [Telegram](https://t.me/Kochan29k) или в [issues](https://github.com/Kochan29k/spotify-anticensor-addons/issues) с версией Spotify и текстом ошибки.
