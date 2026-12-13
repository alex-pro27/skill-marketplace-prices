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
};
