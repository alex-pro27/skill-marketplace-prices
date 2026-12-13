# URL-параметры площадок (проверено 2026-12-13)

Фильтры цены/состояния почти везде применяются **локально** после сбора
(`filterOffers` в `scripts/lib/compare.mjs`): у площадок они закодированы
opaque-токенами и меняются без предупреждения.

## Avito

```
https://www.avito.ru/{region}/{category}?q={query}&p={page}
```

- `{region}` — slug города/региона: `moskva`, `sankt-peterburg`, `habarovsk`,
  `moskovskaya_oblast`, `all`.
- Категория не обязательна: Avito сам редиректит в нужную (`/noutbuki`, `/avto`).
- `p` — страница, но фильтры Avito кодирует opaque-токенами `context=...` и
  `sqp=...`; надёжная пагинация — ссылка `[data-marker="pagination-button/nextPage"]`.
- «Только этот регион» — DOM-переключатель `filters/localPriority`, не URL-параметр.

### Транслитерация регионов

Avito передаёт «Х» как `h`: `/habarovsk`, а не `/khabarovsk` (последний — 404).
`regionCandidates()` перебирает `khabarovsk` → `habarovsk`, `-` ↔ `_` и fallback
на `/all`. Другие проверенные slug'и: `/blagoveshchensk`, `/yakutsk`,
`/magadan`, `/petropavlovsk-kamchatsky`, `/komsomolsk-na-amure`.

## Ozon

```
https://www.ozon.ru/search/?text={query}&from_global=true&page={page}
```

- `from_global=true` — искать по всему каталогу, а не только в текущей категории.
- Ozon редиректит в `/category/{slug}-{id}/?text=...`; это нормально.
- `page` — номер страницы; работает и на категорийном URL.
- Внутренний API `/api/composer-api.bx/...` не используется (403 + captcha).

## Wildberries

```
https://www.wildberries.ru/catalog/0/search.aspx?search={query}&sort=popular&page={page}
```

- `sort=popular` — по популярности; альтернативы: `priceup`, `pricedown`, `rate`.
- `page` — номер страницы.
- Прямой API `search.wb.ru/exactmatch/...` отдаёт 403 без браузерной сессии,
  поэтому сбор идёт из DOM.

## Ситилинк

```
https://www.citilink.ru/search/?text={query}&p={page}
```

HTML может ответить 429; данные забираются GraphQL-запросом:

```
POST https://www.citilink.ru/graphql/
```

```json
{
  "variables": {
    "fullSearchProductsFilterInput": {
      "categoryId": "0",
      "pagination": { "page": 1, "perPage": 36 },
      "conditions": [],
      "sorting": { "id": "", "direction": "SORT_DIRECTION_DESC" },
      "searchText": "ssd 1tb",
      "popularitySegmentId": "THREE"
    }
  }
}
```

`sorting.id`: `""` (релевантность), `"price"` (цена), `"rating"`, `"opinions"`,
`"reviews"`, `"discount"`. `direction`: `SORT_DIRECTION_ASC` / `SORT_DIRECTION_DESC`.

## Яндекс Маркет

```
https://market.yandex.ru/search?text={query}&page={page}
```

- Регион Маркет определяет по cookies/геолокации; в URL есть `lr`/`rs`, но
  конструировать их вручную не нужно.
- `page` — номер страницы.
- Цена, магазин, рейтинг и бейджи лежат в `data-zone-data` карточки, а не в URL.

## Общие правила пагинации

- `--pages` — число страниц **на каждую площадку**, не суммарно.
- Ozon/WB/Яндекс/Ситилинк используют числовой `page`/`p`.
- Avito — только ссылка из DOM (opaque context).
- Для `--site all` начинайте с `--pages 1`: это 5 сетевых сессий, а не одна.
- Пустая страница или отсутствие карточек — повод остановиться, а не листать дальше.

## Что доступно из выдачи без открытия карточки

`id`, `url`, `title`, `price`, `priceRaw`, `oldPrice`, `rating`, `reviews`,
`badges`, `seller`/бренд, `image`, `available`, `conditionHint`.
Этого достаточно для сравнения цен. `detail` нужен только для описания и
характеристик; карточки Ozon/Авито часто закрыты капчей.
