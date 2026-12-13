/**
 * lib/sites/ozon.mjs — Ozon adapter.
 *
 * Ozon's internal JSON API (/api/composer-api.bx) answers 403 + captcha for
 * scripted requests, but the server-rendered search grid is present in the DOM
 * even when the document status is 403. So we parse the DOM and never trust the
 * HTTP status alone.
 *
 * Stable anchors (Ozon hashes CSS class names):
 *   [data-widget="tileGridDesktop"] [data-index]  — result tile
 *   a[href*="/product/"]                          — product link
 *   span.tsHeadline500Medium                      — current price
 *   span.tsBody500Medium                          — product title
 */
import { detectGenericBlock } from "../browser.mjs";
import { firstPriceText, absoluteUrl, priceNumber, stripQuery } from "./common.mjs";

const ORIGIN = "https://www.ozon.ru";

export default {
  id: "ozon",
  title: "Ozon",
  origin: ORIGIN,
  needsBrowser: true,
  supportsRegion: false,
  pagination: "number",

  buildSearchUrl({ query, page = 1 } = {}) {
    const u = new URL("/search/", ORIGIN);
    u.searchParams.set("text", query);
    u.searchParams.set("from_global", "true");
    if (page > 1) u.searchParams.set("page", String(page));
    return u.toString();
  },

  resultSelectors: ['[data-widget="tileGridDesktop"] [data-index] a[href*="/product/"]'],
  checkPage(page) {
    return detectGenericBlock(page, {
      resultSelectors: this.resultSelectors,
      blockMarkers: ["доступ ограничен", "antibot", "challenge"],
      minHtmlLength: 12000,
    });
  },

  async waitForResults(page) {
    await page
      .waitForSelector('[data-widget="tileGridDesktop"] [data-index] a[href*="/product/"]', { timeout: 20000 })
      .catch(() => {});
    // Ozon renders the grid lazily; a few viewport scrolls pull in more rows.
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollBy(0, Math.round(window.innerHeight * 1.4))).catch(() => {});
      await page.waitForTimeout(900 + Math.round(Math.random() * 500));
    }
  },

  async extractOffers(page) {
    const raw = await page.evaluate(() => {
      const clean = (t) =>
        (t || "")
          .replace(/\u00a0/g, " ")
          .replace(/[\u2009\u202f\u2060]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const tiles = [...document.querySelectorAll('[data-widget="tileGridDesktop"] [data-index]')];
      const out = [];
      for (const el of tiles) {
        const link = el.querySelector('a[href*="/product/"]');
        if (!link) continue;
        const href = link.getAttribute("href") || "";
        if (!/\/product\//.test(href)) continue;
        const lines = (el.innerText || "").split(/\n+/).map(clean).filter(Boolean);
        const text = clean(el.innerText);
        const spans = [...el.querySelectorAll("span")]
          .map((s) => clean(s.textContent))
          .filter((t) => t.length > 18 && !/₽|отзыв|осталось|распродажа|бренд проверен/i.test(t));
        spans.sort((a, b) => b.length - a.length);
        const title = spans[0] || clean(link.getAttribute("aria-label") || link.getAttribute("title") || "");
        const allSpanText = [...el.querySelectorAll("span")].map((s) => clean(s.textContent));
        const ratingText = allSpanText.find((t) => /^\d[.,]\d$/.test(t)) || "";
        const reviewsText = allSpanText.find((t) => /\d[\d\s]*\s*(?:отзыв|оцен)/i.test(t)) || "";
        out.push({
          href,
          title,
          text,
          lines,
          ratingText,
          reviewsText,
          image: (el.querySelector("img") || {}).src || null,
        });
      }
      return out;
    });

    return raw.map((r) => {
      const url = stripQuery(absoluteUrl(r.href, ORIGIN));
      const priceRaw = firstPriceText(r.text);
      const prices = [...r.text.matchAll(/(\d[\d\s\u00a0]*)\s*₽/g)].map((m) => m[1].replace(/\s/g, ""));
      const rating = r.ratingText ? r.ratingText.replace(",", ".") : "";
      const reviewsMatch = String(r.reviewsText || "").match(/(\d[\d\s]*)\s*(?:отзыв|оцен)/i);
      const reviews = reviewsMatch ? Number(reviewsMatch[1].replace(/\s/g, "")) : null;
      const badges = r.lines.filter((l) => /распродажа|вау-цен|хорошая цена|бренд проверен|осталось|хит|скидка/i.test(l)).slice(0, 5);
      return {
        id: (url.match(/-(\d{6,})\/?$/) || [])[1] || url,
        site: "ozon",
        url,
        title: r.title,
        price: priceNumber(priceRaw),
        priceRaw: priceRaw ? `${priceRaw} ₽` : null,
        oldPrice: prices[1] ? Number(prices[1]) : null,
        location: "Ozon",
        seller: "Ozon",
        rating,
        reviews: reviews ?? null,
        badges,
        attributes: r.lines.slice(0, 12),
        image: r.image,
        conditionHint: /уценк|б\/у|used/i.test(r.text) ? "used" : "new",
        source: "dom",
      };
    });
  },
};
