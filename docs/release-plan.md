# Как выпустить AntiCensor v1.3.3

[Руководство агента](maintainer.md) · [Пользователю](guide.md) · [Планы](../ROADMAP.md) · [Изменения](../CHANGELOG.md)

**Статус — локальный кандидат.** Это инструкция для будущего выпуска. Выполняй команды по разделам из корня MyAntiCensor в PowerShell. Сверяй вывод и код завершения каждой команды. При ошибке остановись до следующего действия. Разрешения владельца на состав пакета, отправку в GitHub и публикацию постов проверяются отдельно.

При уже подготовленном индексе проверь git diff --cached и git write-tree. Если дерево совпадает с проверенным, повторное добавление не требуется. Удаления старых иллюстраций должны входить в тот же коммит, что и новая галерея.

## 1. Установи исходную точку

Локально при передаче HEAD d7b0ebe, последний локальный тег v1.3.2. Это не проверка состояния GitHub. Цель — [Kochan29k/spotify-anticensor-addons](https://github.com/Kochan29k/spotify-anticensor-addons), ветка main, тег **v1.3.3**, вложение **AntiCensor-1.3.3.zip**. Согласовать конкретный снимок правил и состав установщика до коммита.

~~~powershell
git status -sb
git remote get-url origin
git diff --cached --name-status
git fetch origin --tags
git rev-list --left-right --count origin/main...HEAD
git log --oneline v1.3.2..HEAD
git tag --list v1.3.3
git ls-remote --tags origin refs/tags/v1.3.3 'refs/tags/v1.3.3^{}'
~~~

Ожидается правильный origin, понятный состав локальных правок и отсутствие чужих staged-файлов. Первое число rev-list — коммиты только на сервере. Если оно больше нуля, сравнить изменения с владельцем и интегрировать отдельно. Существующий тег сравнить с нужным коммитом. При совпадении перейти к недостающей стадии, при расхождении выбрать новую версию. Не переименовывать опубликованные версии. Не применять reset --hard, clean, push --force или push --tags.

## 2. Подготовь содержимое

- Сверить README, INSTALL, CHANGELOG, manifest.json, docs/readme-anticensor.md, guide и author-mode. В описании разделить обычное расширение и локальные инструменты владельца на Windows. Подготовить кадры по [плану](screenshots.md).
- Эталон текущего снимка — 3 463 источника, 418 правил, 417 положительных Spotify ID для 389 источников, один запрет. Это разные показатели. Проверь каждое добавление, удаление и переназначение по ID. Отдельно проверить версию замены, URL, длительность и подтверждение. Не повторять перенос старой партии из 218 правил. Результаты Desktop Search не являются одобрениями.
- Версия должна совпасть в tools/refresh.ps1, готовом window.__AC_VERSION, tools/install.ps1 и адресе в install.bat. Сохрани закреплённый upstream. Проверить состав файлов у tools/author/install.cjs и tools/install.ps1. Сверить SHA-256 tools/install.ps1 после LF-нормализации. Изменённый установщик требует пересчёта EXPECTED_SHA256 и повторных тестов.
- На чистой копии с теми же исходниками выполнить сборку ниже. Она обращается за закреплённым исходником. Обычный refresh без флагов меняет больше и может перезапустить клиент.

~~~powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/refresh.ps1 -NoInstall -UseExistingIndex
node --check extensions/AntiCensor.js
node --test tests/release.test.cjs
node -e "const a=require('./data/spotify-matches.json'),p=a.filter(r=>r.status!=='Не совпадает');console.log(require('./data/merged.json').length,a.length,p.length,new Set(p.map(r=>r.yandex_id)).size)"
node --test tests/*.test.cjs
git diff --check
git ls-files --others --exclude-standard
~~~

При передаче было 92 успешных тестов. Используй Node.js 24. Для полного каталожного теста укажи AC_CATALOG_FIXTURES на проверенную локальную копию исходных каталогов, см. tests/catalog.test.cjs. Пропуск явно отрази в отчёте.

## 3. Собери индекс по именам

Это пример для текущего состава. Перед выполнением вычеркни неподготовленное, проверь каждый новый файл. Не добавляй рабочую папку целиком. Новые картинки добавляй отдельным git add по точному пути после просмотра. Не используй -f для черновиков.

~~~powershell
git add -- manifest.json docs/anticensor-player-1.3.3.png docs/anticensor-panel-1.3.3.png docs/anticensor-appearance-1.3.3.png
git add -- .gitignore AGENTS.md README.md CHANGELOG.md ROADMAP.md
git add -- docs/guide.md docs/maintainer.md docs/release-plan.md docs/screenshots.md
git add -- .gitattributes INSTALL.md install.bat AntiCensor-Review.cmd Desktop-Search.cmd review-scanner.cmd
git add -- docs/author-mode.md docs/anticensor-context.md docs/spotify-track-review.md docs/joint-work.md
git add -- tools/index-runtime.js tools/index-updater.js tools/install.ps1 tools/rebuild.ps1 tools/refresh.ps1 tools/playback.js tools/panel.js
git add -- tools/author/main.cjs tools/author/queue.cjs tools/author/store.cjs tools/author/offline.cjs tools/author/install.cjs tools/author/start.ps1
git add -- tools/scanner/README.md tools/scanner/capture.cjs tools/scanner/engine.js tools/scanner/match.cjs tools/scanner/prepare-rules.cjs tools/scanner/review.cjs tools/scanner/sources.ps1
git add -- tools/scanner/desktop-search.cjs tools/scanner/desktop-search.js tools/scanner/desktop-search.ps1
git add -- tools/scanner/review/app.js tools/scanner/review/index.html tools/scanner/review/names.js tools/scanner/review/style.css
git add -- extensions/AntiCensor.js extensions/AntiCensorBadges.js extensions/AntiCensorIntegration.js extensions/AntiCensorScanner.js
# Только после сверки и согласования набора правил
git add -- data/index.json data/merged.json data/spotify-matches.json
git add -- tests/media-error.html
git add -- 'tests/*.test.cjs'
git diff --cached --check
git diff --cached --stat
git diff --cached --name-status
git diff --cached
git ls-files | Select-String '(^|/)(results|backups?|publication)/|\.env|\.sqlite|\.pin$|\.zip$|review-real-|work-plan|SESSION_CONTEXT|opencode.json'
~~~

Проверить все совпадения, включая уже отслеживаемые файлы. Исключить ключи, токены, частные отчёты и локальные пути. Для случайно подготовленного собственного файла использовать git restore --staged -- с его точным именем. Изменения на диске сохранятся. Личные материалы docs/work-plan.md, 4pda-post*, boosty-texts*, SESSION_CONTEXT*, снимки очередей, служебные handoff и старый release-1.3.3.md не входят в список. Проверить, что все ссылки в общедоступных файлах имеют адресата.

Проверь именно индекс Git, а не только рабочий файл.

~~~powershell
node -e "const g=require('node:child_process').execFileSync,h=require('node:crypto').createHash('sha256').update(g('git',['show',':tools/install.ps1'])).digest('hex').toUpperCase();if(!g('git',['show',':install.bat']).toString().includes('EXPECTED_SHA256='+h))throw Error(h);console.log(h)"
~~~

## 4. Проверь коммит и ZIP до отправки

После согласования состава создай коммит. Сохрани ZIP в новом временном каталоге, вне исходников. В команды упаковки включены только пути из коммита. Убедись, что ранее отслеживаемые изображения, примеры и инструкции можно показывать публике.

~~~powershell
git commit -m "Release AntiCensor 1.3.3"
git show -1 --stat
$rev = git rev-parse HEAD
$out = Join-Path $env:TEMP ('MyAntiCensor-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $out
$zip = Join-Path $out 'AntiCensor-1.3.3.zip'
git archive --format=zip --prefix=MyAntiCensor/ -o $zip $rev -- README.md CHANGELOG.md ROADMAP.md INSTALL.md LICENSE NOTICE.md manifest.json install.bat AntiCensor-Review.cmd Desktop-Search.cmd review-scanner.cmd data/index.json data/merged.json data/spotify-matches.json extensions tools tests docs
Expand-Archive -LiteralPath $zip -DestinationPath $out
Get-FileHash -LiteralPath $zip -Algorithm SHA256
Push-Location (Join-Path $out 'MyAntiCensor')
try { node --test tests/*.test.cjs } finally { Pop-Location }
~~~

Просмотри архив, проверь загрузку JS, стили, документацию и лицензию. Папки MyAntiCensor и SpotifyTrackReview должны оказаться рядом при распаковке обоих пользовательских ZIP. Автоматические Source code архивы GitHub имеют другие имена папок. При изменении SHA коммита пересобери и повтори проверку.

## 5. Push и тег только по разрешению

Сначала убедись, что HEAD — проверенный коммит, удалённая main не изменилась и тег свободен. Для прямой отправки в разрешённую main:

~~~powershell
git tag -a v1.3.3 -m "AntiCensor 1.3.3" $rev
git rev-parse HEAD 'v1.3.3^{}'
git push --dry-run --atomic origin HEAD:refs/heads/main refs/tags/v1.3.3
git push --atomic origin HEAD:refs/heads/main refs/tags/v1.3.3
git ls-remote origin refs/heads/main refs/tags/v1.3.3 'refs/tags/v1.3.3^{}'
~~~

Если main защищена, вместо прямого маршрута до создания тега отправь разрешённую ветку через `git push -u origin HEAD:refs/heads/release/1.3.3`, открой PR, дождись проверок и слияния. Получи новую origin/main, повтори тесты и упаковку на фактическом коммите слияния. Создай аннотированный тег на этом SHA и отправь только `git push origin refs/tags/v1.3.3`. Сравни разыменованный тег с проверенным SHA. При частичном сбое проверь сервер, не выполняй команды вслепую второй раз.

## 6. GitHub Release и контроль

1. Подготовь оба черновика. Для совместного объявления сначала выпусти проверенную версию Review, затем AC. Не ставь общему комплекту один номер. Дождись готовности обеих ссылок перед анонсом.
2. Открой [создание релиза](https://github.com/Kochan29k/spotify-anticensor-addons/releases/new), выбери уже существующий v1.3.3, заголовок «AntiCensor 1.3.3». Вставь текст из локального редакционного пакета или собери его из CHANGELOG. Приложи AntiCensor-1.3.3.zip, укажи фактический SHA-256. Если прикладываешь install.bat отдельно, бери его из этого же коммита. Сверь скачанный по тегу tools/install.ps1 и EXPECTED_SHA256.
3. Сначала сохрани черновик. После разрешения выпусти стабильный релиз, убери prerelease и проверь статус Latest. Открой [ссылку версии](https://github.com/Kochan29k/spotify-anticensor-addons/releases/tag/v1.3.3) и [latest](https://github.com/Kochan29k/spotify-anticensor-addons/releases/latest) без авторизации. Скачай вложение, сравни SHA и проверь запуск. Убедись, что «Версия» видит новый стабильный GitHub Release. Один тег этого не гарантирует.
4. Запиши commit, tag, URL, SHA вложения, число тестов, результат ручной приёмки и оставшиеся проблемы. Только после этого переходи к постам.

## Если что-то пошло не так

До push исправить рабочую копию, повторно проверить состав и тесты. После push не перемещать опубликованный тег. При дефекте уведомить владельца, остановить анонсы, подготовить исправление отдельным коммитом и новой версией. Если нужно вернуть main, согласовать git revert конкретного коммита. При откате локальной установки вернуть проверенный JS, выполнить Spicetify apply, сравнить три копии. Резервные правила восстанавливать отдельно после сравнения, чтобы не потерять новые решения.
