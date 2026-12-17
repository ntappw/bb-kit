# bb-kit

Плагины и настройки рабочей среды для [bb](https://getbb.app): русский интерфейс, вкладки диалогов, подсказка следующего сообщения, настройка внешнего вида, управление компьютером, локальный голосовой ввод, канбан задач с отчётом за день, уведомления в Telegram. Ставится выборочно: дайте агенту ссылку на репозиторий, и он предложит список компонентов.

## Что внутри

| Компонент | Что делает | По умолчанию | Что нужно |
|---|---|---|---|
| Русский интерфейс (`ru`) | Переводит меню, настройки, ленту действий агента и служебные подписи bb на русский. Команды, код и переписка не меняются. | да | – |
| Вкладки диалогов (`thread-tabs`) | Открытые диалоги вкладками над перепиской, как в VS Code. | да | – |
| Подсказка следующего сообщения (`next-prompt`) | Агент в конце ответа предлагает ваше следующее сообщение, Tab вставляет его в поле ввода. | да | – |
| Внешний вид (`chat-layout`) | Раздвигает ленту диалога шире 760 px, показывает имя проекта под полем ввода целиком и делает вставки кода в тексте ответов заметнее. Ширина и стиль меняются в настройках плагина. | нет | – |
| Давность тредов (`thread-age`) | Бледное «5м», «3ч», «2д» в списке тредов справа, на месте индикатора bb: сколько прошло с последней активности, как в Claude Code. | нет | – |
| Лимиты в сайдбаре (`pinned-usage`) | При запуске открывает штатные лимиты bb как сворачиваемый раздел боковой панели. | нет | – |
| Проект по разделу (`section-project`) | При создании треда выбирает папку проекта, которая чаще всего встречается в этом разделе. | нет | – |
| Название треда из задачи (`task-title`) | Берёт точное название из первого сообщения после метки «Задача:», «Название задачи:» или «Наименование задачи:». | нет | – |
| Управление компьютером | Агенты работают с окнами приложений и браузером в фоне: плагин [Desktop & Browser Agent](https://github.com/qwadrox/bb-plugin-desktop-browser-agent) из каталога bb-community и Cua Driver. Телеметрия Cua выключается. | да | интернет при установке; на macOS – доступ к Accessibility и Screen Recording |
| Локальный голосовой ввод (`local-voice`) | Распознавание речи для микрофона bb на самом компьютере, без отправки звука в интернет. Две модели на выбор: GigaAM-v4 от Сбера (точнее для русского) и Whisper small (легче). | нет | [uv](https://docs.astral.sh/uv/); для GigaAM-v4 около 1 ГБ на диске и 1,6 ГБ памяти, для Whisper около 0,5 ГБ |
| Задачи и отчёт за день (`task-board`) | Канбан по Markdown-файлам задач и отчёт за день: что агенты сделали по каждой задаче и проекту и сколько это заняло, для табеля. Файлы задач агенты ведут сами по скиллу плагина. | нет | для описаний в отчёте - Claude Code или Codex |
| Уведомления в Telegram (`telegram-notify`) | Сообщение в Telegram, когда агент закончил, задал вопрос, ждёт разрешения или упал с ошибкой. Если вы за компьютером и сами видите тред, не пишет. | нет | бот Telegram и chat id ([как настроить](plugins/telegram-notify/README.md)) |

Нужен bb 0.50 или новее и git.

## Установка через агента

Откройте в bb новый диалог и напишите:

> Установи bb-kit из https://github.com/ntappw/bb-kit – предложи мне список компонентов

Агент прочитает [INSTALL.md](INSTALL.md), покажет список с отметками по умолчанию, поставит выбранное и проверит результат.

## Установка вручную

Плагины из этого репозитория ставятся по одному:

```sh
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin ru --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin thread-tabs --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin next-prompt --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin chat-layout --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin thread-age --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin pinned-usage --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin section-project --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin task-title --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin task-board --yes
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin telegram-notify --yes
```

Управление компьютером:

```sh
bb plugin install desktop-browser-agent@bb-community --yes
bb cua install --yes
cua-driver telemetry disable
```

Локальный голосовой ввод (сначала поставьте uv: `winget install astral-sh.uv` на Windows, `curl -LsSf https://astral.sh/uv/install.sh | sh` на macOS и Linux):

```sh
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin local-voice --yes
bb settings ai-services set voice local-gigaam    # или local-whisper
```

Плагины этого репозитория можно ставить и из магазина bb. Подключите каталог командой `bb marketplace add git:https://github.com/ntappw/bb-kit.git@main`, после этого они появятся в разделе плагинов.

## Обновление и удаление

```sh
bb plugin outdated             # что можно обновить
bb plugin update --all --yes   # обновить всё
bb plugin remove <id>          # удалить плагин
```

## Что сюда не входит

Личные настройки bb (вид боковой панели, сочетания клавиш, адреса серверов), MCP-серверы и навыки агентов, аккаунты и токены. Набор описывает только среду, в которой работают агенты.

## Устройство репозитория

- `plugins/<id>/` – исходники плагинов. У каждого свой README и тесты.
- `.bb/plugins.json` – индекс плагинов для `bb plugin install … --plugin <id>`.
- `marketplace.json` – каталог для магазина bb.
- `kit.json` – состав набора и команды установки для агента.
- `INSTALL.md` – порядок установки для агента.

## Разработка

```sh
cd plugins/ru
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
bb plugin install path:../.. --plugin ru   # поставить из локального клона
```

При установке из git bb сам ставит зависимости и собирает плагин, поэтому папки `dist/` и `node_modules/` в репозиторий не попадают.

## Лицензия

MIT, см. [LICENSE](LICENSE).
