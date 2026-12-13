# marketplace-prices

CLI для поиска и сравнения цен на **Avito, Ozon, Wildberries, Ситилинке и Яндекс Маркете**.  
Собирает карточки товаров через настоящий Chromium (Playwright / [patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright)), приводит их к единому формату и считает статистику: медиану, квартили, выбросы и медианы по каждой площадке.

> Проект создан как скилл для OpenCode, но CLI можно использовать и отдельно.

## Возможности

- Один запуск — сбор с пяти маркетплейсов.
- Единый JSON для всех площадок.
- Сравнение цен: `min`, `p25`, медиана, `p75`, `max`, усечённая медиана.
- Группировка по площадке, городу, продавцу, состоянию и дате.
- Сравнение моделей/версий через фасеты (`M2`, `256`, `1TB`, `2020`…).
- Флаги риска: подозрительно дешёвые и завышенные предложения.
- Экспорт в CSV и markdown-таблицу.
- Офлайн-анализ уже собранного JSON — без повторных запросов к сайтам.
- Частичный результат: если одна площадка заблокирована, остальные продолжают собираться.
- Сохранение cookies между запусками.

## Поддерживаемые площадки

| `--site` | Площадка | Источник данных | Регион |
|---|---|---|---|
| `avito` | Авито | DOM `data-marker` + JSON-LD | `--region`, `--local` |
| `ozon` | Ozon | DOM `[data-widget="tileGridDesktop"]` | онлайн |
| `wb` | Wildberries | DOM `article.product-card` | онлайн |
| `citilink` | Ситилинк | GraphQL `citilink.ru/graphql/` | онлайн |
| `yandex` | Яндекс Маркет | JSON из `data-zone-data` | онлайн |
| `all` | все пять | по очереди в одном браузере | — |

Алиасы: `wildberries`, `ситилинк`, `yandex-market`, `маркет`, `озон`, `авито`.

## Требования

- Node.js >= 18
- Chromium для Playwright
- Дисплей для headed-режима (рекомендуется): `DISPLAY` / `WAYLAND_DISPLAY`
- Опционально: резидентный/RU-прокси, если IP заблокирован

Headless Chromium чаще упирается в капчу. По умолчанию скрипт запускает headed-браузер, если есть дисплей.

## Установка

```bash
git clone <repo-url> marketplace-prices
cd marketplace-prices
npm install
npx patchright install chromium
```

Проверка:

```bash
node scripts/selftest.mjs
```

## Быстрый старт

```bash
# все площадки, по одной странице
node scripts/prices.mjs search --query "SSD 1TB" --site all --pages 1 --out assets/ssd.json

# сравнение площадок
node scripts/prices.mjs compare --in assets/ssd.json --group-by site --top 10
```

Пример вывода `compare`:

```text
=== Цены: "SSD 1TB" @ avito+ozon+wb+citilink+yandex ===
offers: 216  (from 216 scraped)
min 1 200 ₽ | p25 6 759 ₽ | median 12 225 ₽ | p75 17 990 ₽ | max 150 990 ₽
market estimate (trimmed median): 12 282 ₽

--- by site ---
Wildberries: 59 offers, median 10 560 ₽ (min 1559, max 65090)
Авито: 50 offers, median 8 250 ₽ (min 1200, max 26500)
Ozon: 40 offers, median 10 114 ₽ (min 2190, max 60239)
Ситилинк: 36 offers, median 17 490 ₽ (min 11990, max 66590)
Яндекс Маркет: 31 offers, median 19 780 ₽ (min 1236, max 150990)
```

## Команды

| Команда | Назначение |
|---|---|
| `search` | собрать предложения по запросу |
| `compare` | сравнить сохранённые JSON-файлы (без сети) |
| `detail` | открыть карточку товара и вытащить описание |
| `probe` | проверить селекторы/доступность площадки |
| `sites` | показать список id площадок |
| `selftest` | офлайн-проверка парсинга и статистики |

## `search`

```bash
node scripts/prices.mjs search --query "MacBook Air M2" --site all --pages 1 --out assets/macbook.json
```

| Флаг | Описание |
|---|---|
| `--query` | поисковый запрос (обязателен) |
| `--site` | `all` или список: `avito,ozon,wb,citilink,yandex` |
| `--pages` | страниц **на каждую площадку** (1–10, по умолчанию 2) |
| `--delay` | пауза между страницами, мс (по умолчанию 2500, минимум 2000) |
| `--region` | регион Авито: `moskva`, `sankt-peterburg`, `habarovsk`, `all`… |
| `--local` | Авито: «Только этот регион» + локальная фильтрация |
| `--category` | категория Авито (`noutbuki`, `avto`, `kvartiry`…) |
| `--min` / `--max` | фильтр цены после сбора |
| `--condition` | `new` / `used` / `any` |
| `--must` / `--must-not` | регулярка по названию/атрибутам |
| `--capacity` | ёмкость в ГБ (`32`, `2x16`; `1 ТБ` → 1000) |
| `--min-rating` | минимальный рейтинг |
| `--reliable` | только продавцы с бейджами доверия |
| `--details N` | открыть N самых дешёвых карточек Авито (макс. 8) |
| `--out` | путь к JSON |
| `--dump` | сохранить HTML и скриншоты страниц |
| `--verbose` | подробные логи |
| `--waitForHuman` | ждать прохождения капчи в headed-режиме (по умолчанию 45 с) |
| `--noWaitForHuman` | не ждать капчу |
| `--headless` | принудительно headless (`--headless=false` — headed) |
| `--tries` | число попыток навигации |
| `--state` | путь к storage state (cookies) |

Результат — единый JSON:

```json
{
  "query": "SSD 1TB",
  "sites": ["avito", "ozon", "wb", "citilink", "yandex"],
  "generatedAt": "2026-12-13T...",
  "totalFound": 216,
  "totalAfterFilter": 216,
  "siteResults": {
    "avito": { "pagesScraped": 1, "totalFound": 50, "totalAfterFilter": 50, "error": null },
    "ozon":  { "pagesScraped": 1, "totalFound": 40, "totalAfterFilter": 40, "error": null }
  },
  "offers": [
    {
      "id": "6632499639",
      "site": "ozon",
      "siteName": "Ozon",
      "url": "https://www.ozon.ru/product/...-6632499639/",
      "title": "1 ТБ Внутренний SSD-диск ...",
      "price": 4494,
      "priceRaw": "4494 ₽",
      "oldPrice": 30000,
      "city": "онлайн",
      "seller": "Ozon",
      "rating": "5.0",
      "reviews": 185,
      "condition": "new",
      "capacityGB": 1000,
      "pricePerGB": 4
    }
  ]
}
```

## `compare`

```bash
# медианы по площадкам
node scripts/prices.mjs compare --in assets/ssd.json --group-by site --top 10

# только две площадки
node scripts/prices.mjs compare --in assets/ssd.json --site ozon,wb

# фасеты: модели/версии
node scripts/prices.mjs compare --in assets/macbook.json --facets "M2,M3,256,512"

# цена за гигабайт (ОЗУ/SSD)
node scripts/prices.mjs compare --in assets/ram.json --sort pergb --top 10

# CSV
node scripts/prices.mjs compare --in assets/ssd.json --csv assets/ssd.csv
```

| Флаг | Описание |
|---|---|
| `--in` | один или несколько JSON через запятую |
| `--group-by` | `site`, `city`, `region`, `seller`, `condition`, `risk`, `date` |
| `--facets` | регулярки через запятую или `auto` |
| `--site` | фильтр по площадкам |
| `--min` / `--max` | фильтр цены |
| `--condition` | `new` / `used` |
| `--must` / `--must-not` | регулярка по названию |
| `--capacity` | ёмкость в ГБ |
| `--sort` | `price`, `price-desc`, `pergb`, `rating`, `trust`, `date` |
| `--top` | число строк в таблице |
| `--csv` | сохранить CSV |
| `--out` | сохранить отфильтрованный JSON |

## `detail` и `probe`

```bash
node scripts/prices.mjs detail "https://www.ozon.ru/product/...-6632499639/"

node scripts/prices.mjs probe --site citilink --query "ssd 1tb" --verbose
node scripts/prices.mjs probe --site ozon --query "ssd 1tb" --dump
```

`probe` печатает число найденных карточек и sample-объект, сохраняет HTML в `assets/`.
`detail` открывает карточку товара; Ozon/Авито могут показать капчу. У Wildberries цена
берётся из DOM-текста (в meta/JSON-LD её нет); снятые или защищённые товары помечаются
как `unavailable`, а не возвращают пустую карточку.

## Архитектура

```text
scripts/
├── prices.mjs              # CLI: search / compare / detail / probe / sites
├── selftest.mjs            # офлайн-тесты
└── lib/
    ├── browser.mjs         # patchright-сессия, ретраи, детект блокировок
    ├── compare.mjs         # нормализация, статистика, фасеты, CSV/markdown
    ├── extract.mjs         # общий парсинг цен и JSON-LD
    ├── urls.mjs            # регионы и URL Avito
    └── sites/
        ├── index.mjs       # реестр площадок и алиасов
        ├── common.mjs      # общие парсеры/хелперы
        ├── avito.mjs
        ├── ozon.mjs
        ├── wildberries.mjs
        ├── citilink.mjs
        └── yandex-market.mjs
```

Подробности по площадкам, селекторам, URL-параметрам и анти-боту:

- [`references/sites.md`](references/sites.md)
- [`references/selectors.md`](references/selectors.md)
- [`references/params.md`](references/params.md)
- [`references/anti-bot.md`](references/anti-bot.md)

## Анти-бот и ограничения

- **Avito** — hCaptcha, HTTP 429/439, «Доступ ограничен: проблема с IP».
- **Ozon** — HTTP 403 при загрузке, но DOM с товарами обычно есть.
- **Wildberries** — HTTP 498, карточки при этом присутствуют.
- **Ситилинк** — HTML может отвечать 429, данные забираются через GraphQL из браузера.
- **Яндекс Маркет** — SmartCaptcha «Подтвердите, что запросы отправляли вы».

Практические правила:

- Используйте headed-режим, если есть дисплей.
- Начинайте с `--pages 1`, не более 3–5 страниц на площадку за запуск.
- Не уменьшайте `--delay` ниже 2000 мс.
- Капчу проходит человек вручную; автоматического обхода нет.
- При блокировке IP задайте прокси:

```bash
PRICES_PROXY=http://user:pass@host:port node scripts/prices.mjs search ...
```

Если площадка недоступна, в `siteResults.<site>.error` будет причина, а остальные
площадки продолжат работу.

## Разработка

```bash
npm run selftest
node scripts/prices.mjs sites
node scripts/prices.mjs probe --site avito --query "ssd 1tb" --verbose
```

Сгенерированные файлы (`assets/`, `*.log`, `node_modules/`) не коммитятся — см. `.gitignore`.

## Дисклеймер

Проект предназначен для личного анализа цен. Соблюдайте условия использования
маркетплейсов и законодательство вашей юрисдикции. Автор не гарантирует
доступность сайтов и не несёт ответственности за использование собранных данных.
