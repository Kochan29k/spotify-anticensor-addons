# Установка

Всё делается на свой риск: расширения лезут в воспроизведение и громкость.

## macOS

Установка расширения на macOS через Spicetify Marketplace проверена:

1. Установите Spotify Desktop и настройте [Spicetify](https://spicetify.app/docs/advanced-usage/installation/).
2. Откройте Spicetify Marketplace → **Extensions**.
3. Найдите **AntiCensor** и нажмите **Install**.
4. Перезапустите Spotify, если Marketplace попросит применить изменения.

`install.bat` и PowerShell-установщик ниже предназначены для Windows и на macOS не используются.

## Быстро: один батник

1. Скачайте [install.bat](https://github.com/Kochan29k/spotify-anticensor-addons/raw/main/install.bat).
2. Запустите двойным щелчком. Установщик работает в текущей учётной записи без обязательного повышения прав.
3. Дождитесь окна «Установка завершена».

Что делает скрипт:

- скачивает обычный Spotify с `download.scdn.co`, проверяет Authenticode-подпись и только после этого заменяет версию из Microsoft Store;
- ставит Spicetify с закреплённого и проверяемого по SHA-256 официального установщика (резерв — winget);
- бэкапит конфиг, прописывает `spotify_path`, `prefs_path` и `extensions`, удаляет из конфигурации и каталога старые отдельные `AntiCensorBadges.js` и `AntiCensorVolume.js`;
- сначала собирает и проверяет расширение во временной папке, затем сохраняет предыдущую версию и устанавливает новую;
- выполняет `spicetify apply` и запускает Spotify.

Нужны Windows 10/11 x64 и интернет. Установщик работает от текущего пользователя без обязательного UAC. Если удаление Store-версии запрещено Windows, установка останавливается и сообщает об ошибке, не удаляя Store-приложение. Конфиг сохраняется в `config-xpui.ini.bak-installer`; повторный запуск создаёт отдельную копию с меткой времени.

Отладочные ключи (запуск из PowerShell): `-SkipSpotify`, `-SkipSpicetify`, `-NoLaunch`, `-NoApply`, `-NoPause`.

## Установка из локального проекта

Если у вас есть полная рабочая копия AntiCensor, откройте PowerShell в её корне и запустите

```powershell
.\install.bat -LocalSource
```

Этот режим позволяет установить версию до публикации тега. Скрипт копирует во временную папку только файлы сборки, лицензии и локальные базы. Исходная папка остаётся без изменений. Расширение собирается с `-UseExistingIndex`. Интернет нужен для получения закреплённого исходника AntiCensor и установки зависимостей. Используйте только доверенную рабочую копию.

Обычный запуск `install.bat` без этого ключа загружает опубликованный релиз. Для отдельного батника и архива используется один тег. Проверка SHA-256 требует точного совпадения байтов `tools/install.ps1`. Файл хранится в UTF-8 с BOM и переносами LF, которые закреплены в `.gitattributes`.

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

1. скачивает манифесты баз, проверяет URL источников и собирает `data/merged.json` + `data/index.json` через временные файлы;
2. скачивает закреплённую по commit и SHA-256 версию AntiCensor, вшивает индекс как сериализованный JSON и добавляет клиентское обновление из источников FcCensor;
3. проверяет данные и целостность сборки, затем записывает новый `AntiCensor.js`;
4. копирует его в `%LOCALAPPDATA%\spicetify\Extensions`;
5. вызывает `spicetify apply` и проверяет код завершения. В Spotify при появлении новых данных показывается постоянный запрос с выбором обновить базу или оставить текущую.

Только пересобрать индекс без установки:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\refresh.ps1 -NoInstall
```

Синтаксис JavaScript проверяется через `node --check`, а если Node.js нет — в headless Chromium (Microsoft Edge/Chrome). Если ни одна среда не установлена, сборка выводит предупреждение и продолжает остальные проверки.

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
