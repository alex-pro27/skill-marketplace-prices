/**
 * lib/sites/yandex-market.mjs — Yandex Market adapter.
 *
 * Search page: https://market.yandex.ru/search?text=...
 * Market puts a complete product JSON into `data-zone-data` on every
 * [data-zone-name="productSnippet"] node (price, title, shop, rating, badges).
 * This is much more stable than the hashed CSS classes around it.
 *
 * SmartCaptcha marker: "Подтвердите, что запросы отправляли вы" / "Ой!".
 */
import { detectGenericBlock, sleep } from "../browser.mjs";
import { cleanText, priceNumber, productId, stripQuery } from "./common.mjs";

const ORIGIN = "https://market.yandex.ru";

export default {
  id: "yandex",
  title: "Яндекс Маркет",
  origin: ORIGIN,
  needsBrowser: true,
  supportsRegion: false,
  pagination: "number",

  buildSearchUrl({ query, page = 1 } = {}) {
    const u = new URL("/search", ORIGIN);
    u.searchParams.set("text", query);
    if (page > 1) u.searchParams.set("page", String(page));
    return u.toString();
  },

  resultSelectors: ['[data-zone-name="productSnippet"]', '[data-auto="searchOrganic"]'],
  checkPage(page) {
    return detectGenericBlock(page, {
      resultSelectors: this.resultSelectors,
      blockMarkers: ["подтвердите, что запросы отправляли вы", "smartcaptcha", "ой!", "капча", "не робот"],
      minHtmlLength: 15000,
    });
  },

  async waitForResults(page) {
    for (let i = 0; i < 10; i++) {
      const n = await page.evaluate(() => document.querySelectorAll('[data-zone-name="productSnippet"]').length).catch(() => 0);
      if (n > 0) break;
      await sleep(2500);
      if (i === 3) await page.evaluate(() => window.scrollBy(0, 700)).catch(() => {});
    }
    await page.evaluate(() => window.scrollBy(0, 500)).catch(() => {});
    await page.waitForTimeout(800);
  },

  async extractOffers(page) {
    const raw = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-zone-name="productSnippet"]')];
      return nodes.map((el) => {
        let data = null;
        try {
          data = JSON.parse(el.getAttribute("data-zone-data") || "null");
        } catch {}
        const link = el.querySelector('a[href*="/card/"]');
        const text = (el.innerText || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        return {
          href: link ? link.getAttribute("href") : "",
          data,
          text,
        };
      });
    });

    return raw
      .filter((r) => r.data || r.href)
      .map((r) => {
        const d = r.data || {};
        const url = r.href ? stripQuery(new URL(r.href, ORIGIN).toString()) : "";
        const price = typeof d.price === "number" ? d.price : priceNumber(d.price);
        const shop = (d.signals || []).filter((s) => s && s.type === "shop").map((s) => s.title).filter(Boolean)[0] || "";
        const badges = (d.featureBadges || []).map((b) => b.badgeTitle).filter(Boolean);
        const rating = d.rating && d.rating.rating ? String(d.rating.rating).replace(",", ".") : "";
        const reviews = d.rating && d.rating.numReviews != null ? Number(d.rating.numReviews) : null;
        const used = /resale_goods=resale_resale|уценк|б\/у/i.test(`${r.href} ${r.text} ${shop}`);
        return {
          id: String(d.marketSku || d.wareId || productId(url) || url),
          site: "yandex",
          url,
          title: cleanText(d.title || r.text),
          price,
          priceRaw: price != null ? `${price.toLocaleString("ru-RU")} ₽` : null,
          oldPrice: null,
          location: "Яндекс Маркет",
          seller: shop || "Яндекс Маркет",
          rating,
          reviews,
          badges,
          attributes: (badges || []).slice(0, 8),
          image: null,
          conditionHint: used ? "used" : "new",
          available: d.isAvailable !== false,
          source: "data-zone-data",
        };
      })
      .filter((o) => o.price != null && o.price > 0);
  },
};
