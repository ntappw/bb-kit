# Внешний вид для bb

bb ограничивает ленту диалога и поле ввода шириной 760 px, даже когда окно намного шире. Плагин раздвигает их до заданной ширины и делает вставки кода в тексте ответов заметнее: подложка и текст в цвете акцента темы, тонкая рамка. Работает с любой цветовой темой bb.

## Настройки

Settings → плагин «Внешний вид» или из командной строки:

| Настройка | Что задает | По умолчанию |
|---|---|---|
| `chatWidth` | Ширина ленты диалога и поля ввода, px. `0` – на всю ширину окна, иначе от 600 до 4000. Стандарт bb – 760. | `1200` |
| `inlineCode` | Код внутри текста: `standard` – как в bb, `soft` – мягкая подсветка, `bright` – яркая. | `bright` |

```powershell
bb plugin config chat-layout set chatWidth 1400
bb plugin config chat-layout set inlineCode soft
```

Изменения применяются сразу во всех окнах bb.

## Установка

```powershell
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin chat-layout --yes
```

## Ограничения

Плагин переопределяет внутренние классы интерфейса bb 0.50: `max-w-[760px]` (лента и поле ввода) и `bg-muted/70` у элемента `code` (код в тексте). Если в новой версии bb разметка изменится, настройки перестанут действовать, пока селекторы в `styles.ts` не обновят.

## Разработка

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
bb plugin reload chat-layout
```

Стили подключаются элементом `style` из слота `app.slots.experimental_appOverlay` (Plugin SDK 0.6.157) и следуют за настройками через `useSettings`. CSS собирает `styles.ts`, настройки объявлены в `server.ts`.
