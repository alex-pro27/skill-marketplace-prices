# Площадки и адаптеры (проверено 2026-12-13)

Скилл `marketplace-prices` — один CLI и общий формат офферов для пяти площадок.
Каждая площадка описана адаптером в `scripts/lib/sites/`:

| Файл | `site` | Метод | Пагинация |
|---|---|---|---|
| `avito.mjs` | `avito` | DOM `data-marker` + JSON-LD | ссылка «следующая» из DOM |
| `ozon.mjs` | `ozon` | DOM `tileGridDesktop` | `?page=N` |
| `wildberries.mjs` | `wb` | DOM `article.product-card` | `?page=N` |
| `citilink.mjs` | `citilink` | GraphQL из браузера | GraphQL `page` |
| `yandex-market.mjs` | `yandex` | JSON из `data-zone-data` | `?page=N` |

Общий контракт адаптера:

```js
{
  id, title, origin, needsBrowser: true,
  supportsRegion, pagination: "link" | "number",
  buildSearchUrl({ query, region, category, page }),
  checkPage(page),              // { blocked, reason }
  waitForResults(page),
  extractOffers(page, { query, page, region }), // массив или { offers, totalPages, totalItems }
  getMeta?(page),
  getNextPageUrl?(page),
  preparePage?(page, { local, region }),
  postProcess?(offers, { local, region }),
  extractDetail?(page),
  warmupUrl?                    // Ситилинк: сначала главная
}
```

`extractOffers` может вернуть `{ offers, totalPages, totalItems, pageInfo }` —
так делает Ситилинк: пагинация живёт в GraphQL, а не в URL.

## Avito

- Поиск: `https://www.avito.ru/{region}/{category}?q=...&p=N`.
- Регион — сегмент пути, а не query-параметр. `--local` включает DOM-переключатель
  «Только этот регион» (`filters/localPriority`).
- Данные: `data-marker`, `data-item-id`, JSON-LD `Product/Offer`.
- Карточки объявлений защищены hCaptcha сильнее поиска.

## Ozon

- Поиск: `https://www.ozon.ru/search/?text=...&from_global=true&page=N`.
- Ozon редиректит в категорию (`/category/.../?text=...`) — это нормально.
- HTTP 403 — обычное дело; серверный HTML всё равно содержит плитку товаров.
- Внутренний API `/api/composer-api.bx/...` отдаёт 403 + captcha, поэтому не используется.
- Карточка: `[data-widget="tileGridDesktop"] [data-index]`,
  ссылка `a[href*="/product/"]`, цена `span.tsHeadline500Medium`, название
  `span.tsBody500Medium`.
- Ленивая подгрузка: адаптер делает 3 скролла, иначе в DOM только ~16 карточек.

## Wildberries

- Поиск: `https://www.wildberries.ru/catalog/0/search.aspx?search=...&page=N`.
- HTTP 498 — анти-бот статус, но DOM с `article.product-card` присутствует.
- Карточка: `article.product-card[data-nm-id]`, ссылка
  `a[data-testid="product-card-link"]`, название — `aria-label` ссылки.
- Бренд продавца — строка перед `/` во внутреннем тексте карточки.
- API `search.wb.ru` напрямую блокируется (403), поэтому используется DOM.

## Ситилинк

- Поиск: `https://www.citilink.ru/search/?text=...`.
- HTML часто отвечает 429 и рендерится client-side, поэтому адаптер сначала
  открывает главную (`warmupUrl`), затем вызывает same-origin GraphQL:

```http
POST https://www.citilink.ru/graphql/
```

```graphql
query GetFullSearchProductsFilter($fullSearchProductsFilterInput:CatalogFilter_FullSearchFilterInput!){
  fullSearchFilter(filter:$fullSearchProductsFilterInput){
    record{ ... on CatalogFilter_ProductsFilter {
      products{ id name slug isAvailable price{current old} rating
                counters{opinions reviews} brand{name} labels{title type}
                images{citilink{sources{url size}}} }
      pageInfo{page perPage totalItems totalPages hasNextPage}
    }}
    error{ ... }
  }
}
```

- `variables.fullSearchProductsFilterInput`: `categoryId: "0"`, `pagination.page`,
  `perPage: 36`, `searchText`, `popularitySegmentId: "THREE"`.
- Цена приходит строкой в `price.current`; пустая строка = нет в наличии.
- URL товара: `https://www.citilink.ru/product/{slug}-{id}/`.

## Яндекс Маркет

- Поиск: `https://market.yandex.ru/search?text=...&page=N`.
- На каждой карточке `[data-zone-name="productSnippet"]` есть атрибут
  `data-zone-data` с JSON: `price`, `title`, `signals` (магазин), `rating`,
  `featureBadges`, `isAvailable`, `marketSku`.
- Это надёжнее hashed CSS-классов; адаптер парсит JSON, ссылку берёт из
  `a[href*="/card/"]`.
- SmartCaptcha: «Подтвердите, что запросы отправляли вы» / «Ой!». Иногда выдача
  рендерится через 5–20 секунд, поэтому `waitForResults` ждёт до ~25 с.

## Как добавить новую площадку

1. Создать `scripts/lib/sites/<name>.mjs` по контракту выше.
2. Зарегистрировать id и алиасы в `scripts/lib/sites/index.mjs` (`SITES`).
3. Добавить id в `DEFAULT_SITE_IDS`, если площадка должна входить в `--site all`.
4. Добавить метку в `SITE_LABELS` (`scripts/lib/sites/common.mjs`).
5. Обновить `references/selectors.md`, `references/params.md` и `SKILL.md`.
6. Проверить: `node scripts/prices.mjs search --site <name> --query ... --pages 1`.
