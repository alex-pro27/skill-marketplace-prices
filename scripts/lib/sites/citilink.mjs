/**
 * lib/sites/citilink.mjs — Citilink adapter.
 *
 * The Citilink HTML shell often answers HTTP 429 with a JS loader. However the
 * browser gets a valid session and the site's own GraphQL endpoint works from
 * inside the page:
 *
 *   POST https://www.citilink.ru/graphql/
 *   query GetFullSearchProductsFilter(...) { fullSearchFilter(filter: $input) { ... } }
 *
 * We reuse the same operation (trimmed to the fields we need) instead of parsing
 * the Next.js DOM, which is rendered client-side and changes often.
 */
import { priceNumber, cleanText } from "./common.mjs";

const ORIGIN = "https://www.citilink.ru";

const SEARCH_QUERY = `query GetFullSearchProductsFilter($fullSearchProductsFilterInput:CatalogFilter_FullSearchFilterInput!){
  fullSearchFilter(filter:$fullSearchProductsFilterInput){
    record{
      __typename
      ... on CatalogFilter_ProductsFilter{
        products{
          id
          name
          slug
          isAvailable
          price{current old}
          rating
          counters{opinions reviews}
          brand{name}
          labels{title type}
          images{citilink{sources{url size}}}
        }
        pageInfo{page perPage totalItems totalPages hasNextPage}
      }
    }
    error{
      __typename
      ... on CatalogFilter_ProductsFilterInternalError{message}
      ... on CatalogFilter_ProductsFilterIncorrectArgumentsError{message}
    }
  }
}`;

function imageUrl(product) {
  const sets = product.images && product.images.citilink;
  if (!Array.isArray(sets) || !sets.length) return null;
  const sources = sets[0].sources || [];
  return (sources.find((s) => s.size === "ML") || sources.find((s) => s.size === "MD") || sources[0] || {}).url || null;
}

export default {
  id: "citilink",
  title: "Ситилинк",
  origin: ORIGIN,
  needsBrowser: true,
  supportsRegion: false,
  pagination: "number",
  warmupUrl: `${ORIGIN}/`,

  buildSearchUrl({ query, page = 1 } = {}) {
    const u = new URL("/search/", ORIGIN);
    u.searchParams.set("text", query);
    if (page > 1) u.searchParams.set("p", String(page));
    return u.toString();
  },

  async checkPage(page) {
    const info = await page
      .evaluate(() => ({
        title: document.title,
        text: (document.body ? document.body.innerText : "").slice(0, 1500),
        hasNextData: Boolean(document.querySelector("#__NEXT_DATA__")),
        size: document.documentElement.outerHTML.length,
      }))
      .catch(() => ({ title: "", text: "", hasNextData: false, size: 0 }));
    const hay = `${info.title}\n${info.text}`.toLowerCase();
    if (/captcha|подтвердите, что вы не робот|доступ ограничен|antibot/.test(hay) && !/результаты для/.test(hay)) {
      return { blocked: true, reason: "captcha" };
    }
    if (info.hasNextData || /результаты для|каталог товаров/i.test(hay) || info.size > 12000) {
      return { blocked: false, hasCards: true };
    }
    return { blocked: true, reason: "empty/challenge page" };
  },

  async waitForResults(page) {
    // GraphQL is called from extractOffers, so no result cards are required here.
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    await page.waitForTimeout(1500);
  },

  async extractOffers(page, { query, page: pageNo = 1 } = {}) {
    const result = await page.evaluate(
      async ({ gql, text, pageNumber }) => {
        try {
          const resp = await fetch("/graphql/", {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({
              query: gql,
              variables: {
                fullSearchProductsFilterInput: {
                  categoryId: "0",
                  pagination: { page: pageNumber, perPage: 36 },
                  conditions: [],
                  sorting: { id: "", direction: "SORT_DIRECTION_DESC" },
                  searchText: text,
                  popularitySegmentId: "THREE",
                },
              },
              extensions: {
                tracing: [
                  {
                    source: "browser",
                    page_route: "Catalog_SearchPage",
                    request_phase: "initialization",
                    traffic_type: "real",
                    state_auth: "anon",
                  },
                ],
              },
            }),
          });
          const raw = await resp.text();
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {}
          return { status: resp.status, json, rawHead: raw.slice(0, 400) };
        } catch (e) {
          return { error: e.message };
        }
      },
      { gql: SEARCH_QUERY, text: query, pageNumber: pageNo }
    );

    if (result.error) throw new Error(`citilink graphql: ${result.error}`);
    if (result.status !== 200) throw new Error(`citilink graphql HTTP ${result.status}: ${result.rawHead}`);
    if (result.json && result.json.errors) throw new Error(`citilink graphql: ${JSON.stringify(result.json.errors).slice(0, 400)}`);

    const record = result.json?.data?.fullSearchFilter?.record;
    const filterError = result.json?.data?.fullSearchFilter?.error;
    if (filterError) throw new Error(`citilink filter error: ${JSON.stringify(filterError)}`);
    const products = record?.products || [];
    const pageInfo = record?.pageInfo || {};

    const offers = products
      .map((p) => {
        const price = priceNumber(p.price && p.price.current);
        const oldPrice = priceNumber(p.price && p.price.old);
        const labels = (p.labels || []).map((l) => l.title).filter(Boolean);
        return {
          id: String(p.id),
          site: "citilink",
          url: `${ORIGIN}/product/${p.slug}-${p.id}/`,
          title: cleanText(p.name),
          price,
          priceRaw: price != null ? `${price.toLocaleString("ru-RU")} ₽` : null,
          oldPrice,
          location: "Ситилинк",
          seller: (p.brand && p.brand.name) || "Ситилинк",
          rating: p.rating && p.rating !== "0.0" ? p.rating : "",
          reviews: p.counters ? Number(p.counters.reviews ?? p.counters.opinions ?? 0) : null,
          badges: labels,
          attributes: labels,
          image: imageUrl(p),
          available: p.isAvailable !== false,
          conditionHint: "new",
          source: "graphql",
        };
      })
      .filter((o) => o.price != null && o.price > 0);

    return {
      offers,
      totalPages: Number(pageInfo.totalPages) || null,
      totalItems: Number(pageInfo.totalItems) || null,
      pageInfo,
    };
  },
};
