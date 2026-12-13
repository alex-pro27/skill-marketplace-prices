# Устойчивые селекторы и источники данных (проверено 2026-12-13)

Все площадки перерисовывают классы, поэтому селекторы по CSS-классам ненадёжны.
Ниже — только стабильные атрибуты, data-* узлы и встроенный JSON.

## Avito

Классы хэшируются (`price-_357387c3f9a65016`), надёжны `data-marker` и JSON-LD.

| Элемент | Селектор |
|---|---|
| Карточка | `[data-marker="item"]` (`data-item-id`) |
| Название + ссылка | `[data-marker="item-title"]` |
| Цена | `[data-marker="item-price-value"]` / `[data-marker="item-price"]` |
| Локация | `[data-marker="item-location"]` |
| Продавец | `[data-marker="seller-info"]` |
| Рейтинг | `[data-marker="seller-rating/score"]` |
| Бейджи | `[data-marker^="badge-title"]` |
| Атрибуты | `[data-marker="item-line"]` |
| Следующая страница | `[data-marker="pagination-button/nextPage"]` |
| Переключатель региона | `[data-marker="filters/localPriority/localPriority"]` |

JSON-LD: `@graph` c `Product`/`Offer` (`price`, `url`, `validFrom`, `availability`).
Карточка объявления защищена hCaptcha сильнее поиска.

## Ozon

Классы хэшируются (`c36_0_0-a1`), но структура плитки стабильна:

| Элемент | Селектор |
|---|---|
| Плитка результатов | `[data-widget="tileGridDesktop"] [data-index]` |
| Ссылка товара | `a[href*="/product/"]` |
| Цена | `span.tsHeadline500Medium` (текст `113 763 ₽`) |
| Старая цена | следующий `₽` в тексте плитки |
| Название | `span.tsBody500Medium` |
| Рейтинг | `span.tsBodyControl300XSmall` с текстом `5.0` |
| Отзывы | `span.tsBodyControl300XSmall` с текстом `185 отзывов` |
| Изображение | `img` в плитке |

`data-index` есть только у товарных плиток; рекламные вставки без него.
Ozon может ответить 403 и всё равно отдать полный HTML с плиткой.

## Wildberries

| Элемент | Селектор |
|---|---|
| Карточка | `article.product-card` (`data-nm-id`, `id="c<id>"`) |
| Ссылка | `a[data-testid="product-card-link"]`, `a.j-card-link` |
| Название | `aria-label` ссылки, fallback `title` |
| Цена | первый `₽` в тексте карточки; второй — старая |
| Рейтинг | текст `5 · 2 оценки` |
| Бренд | строка перед `/` в тексте карточки |
| Изображение | `img.j-thumbnail` |

HTTP 498 — нормальный анти-бот статус Wildberries, карточки при этом в DOM.

## Ситилинк

DOM рендерится client-side, поэтому источник данных — GraphQL:

```http
POST https://www.citilink.ru/graphql/
content-type: application/json
```

Поля товара: `id`, `name`, `slug`, `isAvailable`, `price.current`,
`price.old`, `rating`, `counters.reviews`, `brand.name`, `labels[].title`,
`images.citilink[].sources[].{url,size}`, `pageInfo`.

URL карточки: `/product/{slug}-{id}/`. HTML-страница поиска может быть 429;
GraphQL из браузера с той же сессией отвечает 200.

## Яндекс Маркет

| Элемент | Селектор |
|---|---|
| Карточка | `[data-zone-name="productSnippet"]` |
| JSON карточки | атрибут `data-zone-data` |
| Ссылка | `a[href*="/card/"]` |
| Рейтинг | JSON `rating.rating`, `rating.numReviews` |
| Магазин | JSON `signals[]` с `type: "shop"` |
| Бейджи | JSON `featureBadges[].badgeTitle` |

Пример `data-zone-data`:

```json
{
  "type": "offer",
  "marketSku": "103596670029",
  "price": 225873,
  "title": "MacBook Air M2 ...",
  "signals": [{ "type": "shop", "title": "AppStore24" }],
  "rating": { "rating": "5.0", "numReviews": "64" },
  "featureBadges": [{ "badgeTitle": "Оригинал" }],
  "isAvailable": true
}
```

## Как проверить селекторы после редизайна

```bash
node scripts/prices.mjs probe --site ozon --query "ssd 1tb" --dump --verbose
node scripts/prices.mjs probe --site yandex --query "ssd 1tb" --dump --verbose
```

`probe` печатает sample-объект и сохраняет HTML в `assets/probe-<site>-<ts>.html`.
Для Ozon/WB/Yandex откройте сохранённый HTML и проверьте, что селектор из таблицы
всё ещё присутствует. Для Ситилинка проверьте GraphQL-ответ (`extractOffers`).
