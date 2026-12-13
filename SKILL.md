---
name: marketplace-prices
description: "Поиск и сравнение цен на Avito, Ozon, Wildberries, Ситилинк и Яндекс Маркете через Playwright (patchright): сбор карточек по запросу, статистика цен (min/median/max, выбросы), сравнение площадок, городов, продавцов, состояния и моделей. Использовать, когда нужно найти товар и сравнить цены сразу на нескольких маркетплейсах или выбрать самое выгодное предложение."
disable-model-invocation: false
---

# Маркетплейсы: поиск и сравнение цен

Скилл собирает предложения с **Avito, Ozon, Wildberries, Ситилинка и Яндекс Маркета**
одним запуском, приводит их к общему формату и сравнивает: медиана, квартили,
выбросы, цены по площадкам/городам/состоянию/моделям, таблица самых выгодных
предложений.

Площадки защищаются от ботов (hCaptcha, SmartCaptcha, TLS/CDP-фингерпринты,
429/403/498), поэтому сбор идёт через настоящий Chromium под управлением
Playwright (форк **patchright**, убирающий признаки автоматизации). **Не используйте
`curl`/`fetch` для поиска** — прямые HTTP-запросы блокируются.

Скрипты находятся в `scripts/` этого скилла. Работайте из директории скилла:

```bash
cd ~/.agents/skills/marketplace-prices
```

## 1. Поддерживаемые площадки

| `--site` | Площадка | Как собираем | Регион |
|---|---|---|---|
| `avito` | Авито | DOM `data-marker` + JSON-LD | `--region`, `--local` |
| `ozon` | Ozon | DOM `[data-widget="tileGridDesktop"]` (HTTP 403 — норма) | онлайн |
| `wb` | Wildberries | DOM `article.product-card` (HTTP 498 — норма) | онлайн |
| `citilink` | Ситилинк | GraphQL `citilink.ru/graphql/` из браузера | онлайн |
| `yandex` | Яндекс Маркет | `data-zone-data` JSON карточки | онлайн |
| `all` | все пять | по очереди в одном браузере | — |

Алиасы: `wildberries`, `ситилинк`, `yandex-market`, `маркет`, `озон`, `авито`.
`--site all` — значение по умолчанию.

## 2. Подготовка (один раз)

```bash
cd ~/.agents/skills/marketplace-prices && npm install
```

- Нужен Node >= 18 и Chromium для Playwright: `npx patchright install chromium`
  (если в `~/.cache/ms-playwright` нет `chromium-*`).
- **Headless почти всегда блокируется.** По умолчанию используется headed Chromium,
  если есть дисплей (`DISPLAY`/`WAYLAND_DISPLAY`, WSLg). Без дисплея: увеличивайте
  `--delay`, уменьшайте `--pages`, при необходимости задайте `PRICES_PROXY`
  (или `AVITO_PROXY` / `PROXY_URL`) с резидентным/RU IP.
- Cookies сохраняются в `assets/marketplace-state.json` и переиспользуются.

## 3. Поиск (сбор предложений)

```bash
# все пять площадок, по одной странице
node scripts/prices.mjs search --query "SSD 1TB" --site all --pages 1 --out assets/ssd.json

# только Ozon + Wildberries
node scripts/prices.mjs search --query "MacBook Air M2" --site ozon,wb --pages 1 --out assets/macbook.json

# Авито с регионом и фильтром «только этот регион»
node scripts/prices.mjs search --query "MacBook Air M1" --site avito --region moskva --local --pages 2 --out assets/m1.json

# только Ситилинк
node scripts/prices.mjs search --query "Kingston NV3 1TB" --site citilink --pages 1 --out assets/kingston.json
```

Параметры:

| Флаг | Значение |
|---|---|
| `--query` | текстовый запрос (обязателен) |
| `--site` | `all` (по умолчанию) или список: `avito,ozon,wb,citilink,yandex` |
| `--pages` | страниц **на каждую площадку** (1–10, по умолчанию 2; для `all` лучше 1–3) |
| `--delay` | пауза между страницами, ms (по умолчанию 2500, минимум 2000) |
| `--region` | регион Авито: `moskva`, `sankt-peterburg`, `habarovsk`, `all`… |
| `--local` | Авито: включить «Только этот регион» и отбросить объявления из других городов |
| `--category` | категория Авито (например `noutbuki`, `avto`) |
| `--min` / `--max` | фильтр цены (локальный, после сбора) |
| `--condition` | `new` / `used` / `any` — фильтр состояния |
| `--must` / `--must-not` | регулярка для названия/атрибутов |
| `--capacity` | ёмкость в ГБ (`32`, `2x16` тоже даёт 32; `1 ТБ` → 1000) |
| `--min-rating` | минимальный рейтинг продавца/товара |
| `--reliable` | только продавцы с бейджами доверия и рейтингом >= 4 |
| `--details N` | открыть N самых дешёвых карточек Авито (макс. 8); для остальных площадок данные берутся из выдачи |
| `--out` | путь к JSON (по умолчанию `assets/search-<ts>.json`) |
| `--dump` | сохранить HTML и скриншоты страниц в `assets/` (отладка селекторов) |
| `--verbose` | логи попыток, блокировок и ошибок |
| `--waitForHuman` | в headed-режиме ждать (по умолчанию 45 с), пока человек пройдёт капчу; отключить: `--noWaitForHuman` |
| `--headless` | `--headless` / `--headless=false`; по умолчанию headed при наличии дисплея |
| `--tries` | число попыток навигации с backoff (по умолчанию 3) |
| `--state` | путь к storage state (по умолчанию `assets/marketplace-state.json`) |

Фильтры применяются после сбора: `--min`, `--max`, `--condition`, `--must`,
`--must-not` не уменьшают число скачанных страниц, а отбирают предложения уже
из собранного JSON.

Результат — единый JSON:

```json
{
  "query": "SSD 1TB",
  "sites": ["avito", "ozon", "wb", "citilink", "yandex"],
  "generatedAt": "2026-12-13T...",
  "region": "all",
  "requestedPages": 1,
  "totalFound": 216,
  "totalAfterFilter": 216,
  "siteResults": {
    "avito": { "pagesScraped": 1, "totalFound": 50, "totalAfterFilter": 50, "error": null },
    "ozon":  { "pagesScraped": 1, "totalFound": 40, "totalAfterFilter": 40, "error": null },
    "wb":    { "pagesScraped": 1, "totalFound": 59, "totalAfterFilter": 59, "error": null },
    "citilink": { "pagesScraped": 1, "totalFound": 36, "totalAfterFilter": 36, "error": null },
    "yandex":   { "pagesScraped": 1, "totalFound": 31, "totalAfterFilter": 31, "error": null }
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
      "pricePerGB": 4,
      "source": "dom"
    }
  ]
}
```

Если площадка не ответила, остальные всё равно собираются: в `siteResults.<site>.error`
будет причина, в логах — `blocked`/`failed`. Частичный результат — нормальный режим.

## 4. Авито: регион и «только этот регион»

Avito транслитерирует города по-своему, чаще всего **«Х» → «h»**: Хабаровск —
`https://www.avito.ru/habarovsk`, а `/khabarovsk` даёт жёсткий 404. В
`scripts/lib/urls.mjs` есть алиасы и `regionCandidates()`, которые перебирают
варианты (`khabarovsk` → `habarovsk`, дефис/подчёркивание) и fallback на `/all`.

Перед сравнением «местных» цен используйте `--local`: без него Авито подмешивает
объявления из других городов «с доставкой». Флаг кликает переключатель
`filters/localPriority` и дополнительно фильтрует карточки по городу в URL/названии.
Ozon/WB/Ситилинк/Яндекс Маркет — онлайн-площадки, для них `--local` не применяется.

## 5. Сравнение цен (без сети)

```bash
node scripts/prices.mjs compare --in assets/ssd.json --group-by site --top 10
node scripts/prices.mjs compare --in assets/ssd.json --group-by site --facets "1tb,samsung,kingston" --top 15 --csv assets/ssd.csv
node scripts/prices.mjs compare --in assets/ssd.json --min 5000 --max 20000 --must "1\s*ТБ|1TB|1000GB"
node scripts/prices.mjs compare --in assets/ram.json --sort pergb --top 10
```

`--sort`: `price` (по умолчанию), `price-desc`, `pergb` (₽/ГБ), `rating`, `trust`, `date`.
`--site` в `compare` фильтрует уже собранные предложения по площадке.

Вывод:
- общая статистика: count, min / p25 / медиана / p75 / max и «рыночная оценка»
  (обрезанная медиана);
- **автоматически — медианы по площадкам**, если в выборке больше одной;
- группы по `--group-by` (`site`, `city`, `region`, `seller`, `condition`, `risk`, `date`);
- фасеты (`--facets "M2,M3,256"` или `--facets auto`) — сравнение моделей/версий;
- markdown-таблица самых дешёвых предложений с площадкой, городом, продавцом,
  рейтингом, отклонением от медианы и ссылкой;
- флаги риска: `very-cheap (check before buying)` — ниже 60% нижнего квартиля
  (осторожно: мошенники/другая комплектация), `above-market` — выше 160% верхнего.

Полезные фильтры перед сравнением:

```bash
# убрать прокат/аренду
node scripts/prices.mjs compare --in assets/phones.json --must-not "аренд|прокат|снять"
# только новый товар
node scripts/prices.mjs compare --in assets/phones.json --condition new --group-by site
# сравнить только две площадки
node scripts/prices.mjs compare --in assets/phones.json --site ozon,wb --group-by city
```

Сравнение нескольких файлов/выборок:

```bash
node scripts/prices.mjs compare --in assets/moskva.json,assets/spb.json --group-by region --top 10
```

## 6. Отдельное объявление

```bash
node scripts/prices.mjs detail "https://www.avito.ru/moskva/noutbuki/..._8418867372"
node scripts/prices.mjs detail "https://www.ozon.ru/product/...-6632499639/"
```

Для Авито — его разметка и JSON-LD; для Ozon/Яндекс/Ситилинк — JSON-LD/OpenGraph.
У Wildberries цены нет ни в meta, ни в JSON-LD, поэтому карточка парсится из DOM-текста;
снятый или защищённый товар (заглушка главной страницы) помечается как `unavailable`, а не
возвращает пустые данные.
Страницы карточек защищены сильнее поиска: Ozon/Авито часто показывают капчу.
Данных из поисковой выдачи обычно достаточно для сравнения цен — `detail`
открывайте только при необходимости.

## 7. Что выдавать пользователю

1. Краткий итог: сколько предложений, медианная цена, диапазон (min–max), дата сбора.
2. Таблицу 5–10 самых выгодных: цена, площадка, название, город/онлайн, продавец, ссылка.
3. Сравнение площадок: медиана и диапазон по каждой (Ozon/WB/Ситилинк/Яндекс/Авито).
4. Для комплектующих (ОЗУ, SSD) — **₽/ГБ**, а не абсолютную цену: `--sort pergb`.
   «2×32 ГБ = 64 ГБ» за 28 990 ₽ (453 ₽/ГБ) выгоднее двух одиночных 32 ГБ по 22 000 ₽ (687 ₽/ГБ).
5. Предупреждения о подозрительно дешёвых предложениях (приманки, «8/16/32 GB»,
   другая ёмкость/комплектация, серые продавцы). В таблице это флаг `very-cheap`.
6. Цены быстро устаревают — не повторяйте сбор чаще, чем раз в 1–2 часа.

## 8. Если площадка блокирует

- Скрипт ретраит с экспоненциальной паузой (10/20/30 с) и сохраняет скриншот
  стены в `assets/blocked-<site>-<ts>.png`.
- Если окно браузера закрыли, скрипт открывает новую страницу и продолжает.
- **Ozon** часто отдаёт HTTP 403, **Wildberries** — 498, но карточки в DOM есть:
  скрипт считает страницу успешной по наличию карточек, а не по статусу.
- **Citilink** отдаёт 429 на HTML, но GraphQL из браузера работает — не пугайтесь
  логов `warm-up ok` и статуса 429.
- **Яндекс Маркет** может показать SmartCaptcha («Подтвердите, что запросы
  отправляли вы»). В headed-режиме пройдите её вручную, скрипт подождёт 45 с.
- **Авито** — hCaptcha «Доступ ограничен: проблема с IP»; ждите 20–60 минут,
  уменьшайте `--pages`, используйте `--waitForHuman` или `PRICES_PROXY`.
- Не блокируйте аналитику (`--blockResources` есть, но по умолчанию выключен):
  challenge-скрипты грузятся с этих доменов.
- Избегайте частых запросов: для `--site all` начинайте с `--pages 1`, не более
  3–5 страниц на площадку за запуск.

Подробности: `references/sites.md`, `references/selectors.md`,
`references/params.md`, `references/anti-bot.md`.

## 9. Быстрая проверка

```bash
node scripts/selftest.mjs                              # офлайн: парсинг, статистика, площадки
node scripts/prices.mjs sites                          # список id площадок
node scripts/prices.mjs probe --site ozon --query "ssd 1tb" --verbose
node scripts/prices.mjs probe --site citilink --query "ssd 1tb" --verbose
```

`probe` печатает `offers extracted: N`, сохраняет HTML в `assets/probe-<site>-*.html`
и показывает sample-объект. Если `BLOCKED` — IP временно заблокирован (см. раздел 8).

Старый CLI `node scripts/avito.mjs ...` оставлен как shim: для `search`/`probe`
без `--site` он ведёт себя как `--site avito`.

## 10. Правила

- Не ускоряйте сбор: `--delay` не ниже 2000 ms, не больше 3–5 страниц на площадку.
- Не обходите капчу автоматически — в headed-режиме её проходит человек.
- Данные только для личного анализа цен; соблюдайте условия использования площадок.
