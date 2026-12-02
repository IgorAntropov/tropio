# Каталог эмоджи

Каталог содержит все 3944 полностью квалифицированные последовательности Emoji 17.0, включая составные варианты. Отдельные модификаторы включены в готовые последовательности. Для названий и поиска используются русские и английские аннотации CLDR 48. Каталог загружается при открытии панели. Система отрисовывает символы доступным шрифтом устройства.

Сохранённые в браузере недавние эмоджи используют только значения из этого каталога. Список ограничен 24 символами.

## Обновление

Сохрани исходные файлы в одну папку под именами ниже и запусти `python3 frontend/src/shared/ui/emoji/generate-catalog.py ПАПКА`. Проверь соответствие версии Emoji поддержке `RGI_Emoji` в версии Node проекта. После обновления запусти `pnpm --filter @tropio/frontend exec vitest run test/emoji-picker.test.ts`.

| Имя файла | Источник |
| --- | --- |
| `emoji-test.txt` | [Unicode Emoji 17.0](https://www.unicode.org/Public/17.0.0/emoji/emoji-test.txt) |
| `cldr-annotations-full-ru.json` | [CLDR 48, русские аннотации](https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-annotations-full/annotations/ru/annotations.json) |
| `cldr-annotations-full-en.json` | [CLDR 48, английские аннотации](https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-annotations-full/annotations/en/annotations.json) |
| `cldr-annotations-derived-full-ru.json` | [CLDR 48, производные русские аннотации](https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-annotations-derived-full/annotationsDerived/ru/annotations.json) |
| `cldr-annotations-derived-full-en.json` | [CLDR 48, производные английские аннотации](https://raw.githubusercontent.com/unicode-org/cldr-json/48.0.0/cldr-json/cldr-annotations-derived-full/annotationsDerived/en/annotations.json) |

Данные распространяются по [Unicode License v3](../../../../public/licenses/unicode-emoji.txt). Unicode и логотип Unicode являются товарными знаками Unicode, Inc. в США и других странах.
