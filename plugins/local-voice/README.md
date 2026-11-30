# Локальный голосовой ввод для bb

Сервис распознавания речи для микрофона в поле ввода bb. Работает на этом компьютере через faster-whisper (модель `small`, процессор, int8): без входа в bb cloud или Codex и без отправки звука в интернет.

## Установка

Нужен `uv`: он сам ставит Python 3.12 и faster-whisper при первом запуске.

```powershell
winget install astral-sh.uv                                    # Windows
# curl -LsSf https://astral.sh/uv/install.sh | sh              # macOS и Linux
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin local-voice --yes
bb settings ai-services set voice local-whisper
```

Если `uv` поставили уже после плагина, выполните `bb plugin reload local-voice`.

## Как устроен

При запуске плагин поднимает через `uv` процесс Python с моделью и держит его в памяти (около 0,5 ГБ), потому что bb ждет распознавание не дольше 10 с, а загрузка модели занимает 15-60 с. Первый запуск скачивает модель (около 0,5 ГБ).

Звук сохраняется во временный файл в `bb-voice` и сразу удаляется, модель кэшируется в `hf_cache`. Обе папки лежат во временной папке системы. Чтобы держать их в другом месте, например на диске, где больше свободного места, задайте переменную окружения `BB_LOCAL_VOICE_DIR` и перезапустите bb.

Скорость на i5-4460: фраза 13 с распознается за 4-6 с. Фраза длиннее примерно 25-30 с может не уложиться в 10 с ожидания bb – говорите частями.

Проверка без микрофона: `bb voice transcribe <файл.wav>`.

## Разработка

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test                      # живой тест: $env:VOICE_LIVE = 'путь\к\фразе.wav'
npm run build
bb plugin reload local-voice
```
