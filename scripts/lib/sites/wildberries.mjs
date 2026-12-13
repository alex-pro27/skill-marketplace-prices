/**
 * lib/sites/wildberries.mjs — Wildberries adapter.
 *
 * Search page: https://www.wildberries.ru/catalog/0/search.aspx?search=...
 * Wildberries often answers 498 (anti-bot) while still rendering product cards.
 * Card anchors:
 *   article.product-card[data-nm-id]
 *   a[data-testid="product-card-link"]
 *   text block: current price, crossed-out old price, brand / title, rating.
 */
import { detectGenericBlock } from "../browser.mjs";
import { firstPriceText, priceNumber, parseRatingAndReviews, stripQuery } from "./common.mjs";

const ORIGIN = "https://www.wildberries.ru";

export default {
  id: "wb",
  title: "Wildberries",
  origin: ORIGIN,
  needsBrowser: true,
  supportsRegion: false,
  pagination: "number",

  buildSearchUrl({ query, page = 1 } = {}) {
    const u = new URL("/catalog/0/search.aspx", ORIGIN);
    u.searchParams.set("search", query);
    u.searchParams.set("sort", "popular");
    if (page > 1) u.searchParams.set("page", String(page));
    return u.toString();
  },

  resultSelectors: ["article.product-card"],
  checkPage(page) {
    return detectGenericBlock(page, {
      resultSelectors: this.resultSelectors,
      blockMarkers: ["доступ ограничен", "проверка браузера", "challenge", "antibot"],
      minHtmlLength: 15000,
    });
  },

  async waitForResults(page) {
    await page.waitForSelector("article.product-card", { timeout: 20000 }).catch(() => {});
    await page.evaluate(() => window.scrollBy(0, 1000)).catch(() => {});
    await page.waitForTimeout(1200);
  },

  async extractOffers(page) {
    const raw = await page.evaluate(() => {
      const clean = (t) =>
        (t || "")
          .replace(/\u00a0/g, " ")
          .replace(/[\u2009\u202f\u2060]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      return [...document.querySelectorAll("article.product-card")].map((el) => {
        const link = el.querySelector('a[data-testid="product-card-link"], a.j-card-link, a[href*="/catalog/"]');
        const text = clean(el.innerText);
        return {
          id: el.getAttribute("data-nm-id") || (el.id || "").replace(/^c/, ""),
          href: link ? link.getAttribute("href") : "",
          title: link ? clean(link.getAttribute("aria-label") || link.getAttribute("title") || "") : "",
          text,
          lines: (el.innerText || "").split(/\n+/).map(clean).filter(Boolean),
          image: (el.querySelector("img") || {}).src || null,
        };
      });
    });

    return raw
      .filter((r) => r.href)
      .map((r) => {
        const url = stripQuery(
          r.href.startsWith("http") ? r.href : `${ORIGIN}${r.href.startsWith("/") ? "" : "/"}${r.href}`
        );
        const prices = [...r.text.matchAll(/(\d[\d\s\u00a0]*)\s*₽/g)].map((m) => m[1].replace(/\s/g, ""));
        const priceRaw = firstPriceText(r.text);
        const { rating, reviews } = parseRatingAndReviews(r.text);
        // WB card text: "<brand> / <title>"; brand is the line right before "/"
        const slash = r.lines.findIndex((l) => l === "/");
        const brand = slash > 0 ? r.lines[slash - 1] : "";
        const badges = r.lines.filter((l) => /хорошая цена|распродажа|скидка|оригинал|новинка|хит/i.test(l)).slice(0, 5);
        return {
          id: r.id || url,
          site: "wb",
          url,
          title: r.title || r.lines.find((l) => l.length > 15) || "",
          price: priceNumber(priceRaw),
          priceRaw: priceRaw ? `${priceRaw} ₽` : null,
          oldPrice: prices[1] ? Number(prices[1]) : null,
          location: "Wildberries",
          seller: brand || "Wildberries",
          rating,
          reviews: reviews ?? null,
          badges,
          attributes: r.lines.slice(0, 12),
          image: r.image,
          conditionHint: /б\/у|used|уценк/i.test(r.text) ? "used" : "new",
          source: "dom",
        };
      });
  },

  /**
   * Product detail. WB product pages carry NO JSON-LD and no itemprop/og price
   * meta — the price lives only in the rendered DOM text, and dead/geo-blocked
   * products redirect to the homepage shell (generic og:title, no price).
   * So: detect the shell first, then parse title/price/rating from DOM text.
   */
  async extractDetail(page) {
    const data = await page.evaluate(() => {
      const clean = (t) =>
        (t || "")
          .replace(/\u00a0/g, " ")
          .replace(/[\u2009\u202f\u2060]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      return {
        title: clean(document.title),
        ogTitle: clean(document.querySelector('meta[property="og:title"]')?.getAttribute("content") || ""),
        ogType: (document.querySelector('meta[property="og:type"]')?.getAttribute("content") || "").toLowerCase(),
        h1: clean(document.querySelector("h1")?.textContent || ""),
        body: clean(document.body ? document.body.innerText : "").slice(0, 5000),
      };
    });

    const url = page.url().split("?")[0];
    const nm = (url.match(/catalog\/(\d+)/) || [])[1] || null;

    // Homepage shell = product not rendered (dead listing, geo-block, soft block).
    const isShell =
      /широкий ассортимент товаров|скидки каждый день/i.test(data.title) ||
      (data.ogType === "website" && !/(\d[\d\s]{2,12})\s*₽/.test(data.body));
    if (isShell) {
      return {
        id: nm,
        url,
        title: null,
        price: null,
        priceRaw: null,
        description: "",
        seller: null,
        rating: null,
        reviews: null,
        location: null,
        views: null,
        warning: "страница товара не отрендерилась (главная заглушка: товар снят с продажи или защищён)",
        characteristics: [],
        availability: null,
        unavailable: true,
      };
    }

    // Title: og:title is the clean product name (h1 is usually empty on WB).
    let title = data.ogTitle || data.h1;
    if (!title) title = data.title.replace(/\s*\d+\s*купить за\s*[\d\s]*₽.*$/i, "").trim() || data.title;

    // Price: document.title carries "купить за 86 550 ₽"; body text is the fallback.
    let priceRaw = (data.title.match(/купить за\s*([\d\s\u00a0]*)\s*₽/i) || [])[1]?.trim() || null;
    if (!priceRaw) {
      const m = [...data.body.matchAll(/(\d[\d\s\u00a0]*)\s*₽/g)].find((x) => Number(x[1].replace(/\s/g, "")) >= 10);
      priceRaw = m ? m[1].replace(/\s/g, "") : null;
    }
    if (priceRaw) priceRaw = priceRaw.replace(/\s/g, "");

    const { rating, reviews } = parseRatingAndReviews(data.body);
    // WB layout: "<Brand> / <product name>" right after the "Корзина" nav item.
    const seller = (data.body.match(/Корзина\s+([^/]{2,40}?)\s*\//) || [])[1]?.trim() || null;
    const availability = /товара нет в наличии|нет в наличии/i.test(data.body)
      ? "out-of-stock"
      : /купить|в корзину/i.test(data.body)
        ? "in-stock"
        : null;

    return {
      id: nm,
      url,
      title,
      price: priceNumber(priceRaw),
      priceRaw: priceRaw ? `${Number(priceRaw).toLocaleString("ru-RU")} ₽` : null,
      description: "",
      seller,
      rating: rating || null,
      reviews: reviews ?? null,
      location: "Wildberries",
      views: null,
      warning: null,
      characteristics: [],
      availability,
      source: "dom",
    };
  },
};
