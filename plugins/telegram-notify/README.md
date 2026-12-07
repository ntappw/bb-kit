# Уведомления в Telegram

Пишет в Telegram, когда агент в треде bb закончил, задал вопрос, просит утвердить
план, ждёт разрешения или упал с ошибкой.

Если вы за компьютером, сообщение не отправляется: оно ждёт `delaySeconds`
(по умолчанию 120 секунд) и уходит, только если за это время вы ничего не делали
в bb - не открывали треды и не отправляли сообщения. Открыли сам тред - его
уведомление отменяется сразу. Выключается настройкой `skipWhenActive`.

## Настройка

```sh
bb plugin config telegram-notify set chatId <chat id>
bb plugin config telegram-notify set botToken <токен бота>
bb telegram-notify test
```

Бота создайте у @BotFather, напишите ему что-нибудь, а chat id возьмите из
`https://api.telegram.org/bot<токен>/getUpdates` (поле `chat.id`). Токен
хранится как секретная настройка: на сервере bb, не в базе и не в браузере.

Остальные настройки: `enabled`, `delaySeconds`, `finished`, `questions`,
`permissions`, `errors`, `childThreads` (дочерние треды, по умолчанию выкл),
`summaryLength`.
