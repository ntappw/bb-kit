# Внешний вид для bb

bb ограничивает ленту диалога и поле ввода шириной 760 px, даже когда окно намного шире, имя проекта под полем ввода открытого треда обрезает до 160 px, а список проектов делает шириной 208 px. Плагин раздвигает их до заданной ширины или на все доступное место и делает вставки кода в тексте ответов заметнее: подложка и текст в цвете акцента темы, тонкая рамка. Работает с любой цветовой темой bb.

## Настройки

Settings → плагин «Внешний вид» или из командной строки:

| Настройка | Что задает | По умолчанию |
|---|---|---|
| `chatWidthMode` | Ширина ленты диалога и поля ввода: `auto` – на всю ширину окна, `standard` – как в bb (760 px), `custom` – по `chatWidth`. | `custom` |
| `chatWidth` | Своя ширина ленты, px: от 600 до 4000, `0` – на всю ширину окна. | `1200` |
| `projectChipMode` | Плашка с именем проекта под полем ввода открытого треда: `auto` – по длине имени, пока хватает места в строке, `standard` – как в bb (160 px), `custom` – по `projectChipWidth`. | `auto` |
| `projectChipWidth` | Своя ширина плашки проекта, px: от 100 до 1000, `0` – без ограничения. | `300` |
| `projectMenuMode` | Выпадающий список проектов на экране нового треда: `auto` – по самому длинному имени, но не шире 40rem и края окна, `standard` – как в bb (208 px), `custom` – по `projectMenuWidth`. | `auto` |
| `projectMenuWidth` | Своя ширина списка проектов, px: от 150 до 800, `0` – по самому длинному имени. | `400` |
| `inlineCode` | Код внутри текста: `standard` – как в bb, `soft` – мягкая подсветка, `bright` – яркая. | `bright` |

```powershell
bb plugin config chat-layout set chatWidthMode auto
bb plugin config chat-layout set chatWidthMode custom
bb plugin config chat-layout set chatWidth 1400
bb plugin config chat-layout set projectChipMode auto
bb plugin config chat-layout set inlineCode soft
```

Изменения применяются сразу во всех окнах bb.

## Установка

```powershell
bb plugin install git:https://github.com/ntappw/bb-kit.git@main --plugin chat-layout --yes
```

## Ограничения

Плагин переопределяет внутренние классы интерфейса bb 0.50: `max-w-[760px]` (лента и поле ввода), `h-6 min-w-0 max-w-[10rem] shrink` (плашка проекта под полем ввода открытого треда), `bg-popover w-52` с поиском `cmdk` внутри (список проектов) и `bg-muted/70` у элемента `code` (код в тексте). Если в новой версии bb разметка изменится, настройки перестанут действовать, пока селекторы в `styles.ts` не обновят.

## Разработка

```powershell
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
bb plugin reload chat-layout
```

Стили подключаются элементом `style` из слота `app.slots.experimental_appOverlay` (Plugin SDK 0.6.157) и следуют за настройками через `useSettings`. CSS собирает `styles.ts`, настройки объявлены в `server.ts`.
