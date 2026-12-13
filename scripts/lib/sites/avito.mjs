/**
 * lib/sites/avito.mjs — Avito adapter.
 *
 * Avito-specific URL construction and extraction lives in ../urls.mjs and
 * ../extract.mjs (data-marker attributes + JSON-LD, never hashed CSS classes).
 */
import { buildSearchUrl, regionCandidates, parseSearchMeta, isLocalOffer } from "../urls.mjs";
import { extractOffers, extractDetail, extractLdDescription, getNextPageUrl } from "../extract.mjs";
import { sleep, jitter } from "../browser.mjs";

const BLOCK_MARKERS = [
  "доступ ограничен",
  "проблема с ip",
  "подтвердите, что вы не робот",
  "вы не робот",
  "hcaptcha",
  "captcha",
  "bot-verification",
  "unusual traffic",
  "access denied",
  "страница не найдена",
  "ошибка 404",
];

/** Detect the Avito bot wall, a rate-limit page, or a "redirect to homepage" soft-block. */
async function checkPage(page) {
  const html = await page.content().catch(() => "");
  const title = await page.title().catch(() => "");
  const url = page.url();
  const haystack = `${title} ${html}`.toLowerCase();

  for (const marker of BLOCK_MARKERS) {
    if (haystack.includes(marker)) {
      const real = await page.evaluate(() => document.querySelectorAll('[data-marker="item-title"]').length > 0);
      if (real) return { blocked: false, hasCards: true, html, url };
      const reason = marker === "страница не найдена" || marker === "ошибка 404" ? "not-found" : marker;
      return { blocked: true, reason, html, url };
    }
  }

  const hasCards = await page.evaluate(
    () =>
      document.querySelectorAll('[data-marker="item"]').length > 0 ||
      document.querySelectorAll('[data-marker="item-title"]').length > 0 ||
      Boolean(document.querySelector('script[type="application/ld+json"]'))
  );
  // Avito often answers with HTTP 429/439 while still serving the real results page.
  if (hasCards) return { blocked: false, hasCards: true, html, url };
  // Avito sends you to the bare homepage when it does not trust the client.
  if (!hasCards && /^https:\/\/(www\.)?avito\.ru\/(index\.html)?\/?$/.test(url)) {
    return { blocked: true, reason: "redirect to homepage (soft block)", html, url };
  }
  if (!hasCards && /ничего не найдено|не найдено по вашему запросу|по запросу не найдено/i.test(haystack)) {
    return { blocked: false, hasCards: false, reason: "no-results", html, url };
  }
  if (!hasCards) {
    if (/^https:\/\/www\.avito\.ru\/[^?]*\?(q=|context=)/i.test(url) && /объявления на сайте авито/i.test(title)) {
      return { blocked: true, reason: "soft block (redirect to homepage)", html, url };
    }
    if (html.length < 12000) return { blocked: true, reason: "empty/challenge page", html, url };
    return { blocked: true, reason: "no offer cards rendered", html, url };
  }
  return { blocked: false, hasCards: true, html, url };
}

export default {
  id: "avito",
  title: "Авито",
  origin: "https://www.avito.ru",
  needsBrowser: true,
  supportsRegion: true,
  supportsLocal: true,
  pagination: "link",

  buildSearchUrl,
  regionCandidates,
  checkPage,
  resultSelectors: ['[data-marker="item-title"]'],

  async waitForResults(page) {
    await page.waitForSelector('[data-marker="item-title"]', { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => window.scrollBy(0, 600)).catch(() => {});
  },

  /**
   * Avito's "Только этот регион" filter is a DOM switch (localPriority), it cannot
   * be requested through a plain URL param — the redirect drops it.
   */
  async preparePage(page, { local, region } = {}) {
    if (!local || !region || region === "all") return;
    try {
      const sw = page.locator('[data-marker="filters/localPriority/localPriority"]');
      if ((await sw.count()) && (await sw.first().getAttribute("aria-checked")) !== "true") {
        await sw.first().click();
        console.log(`[avito] switched on "only this region" -> ${page.url()}`);
        await sleep(3000 + jitter(0, 1000));
        await page.waitForSelector('[data-marker="item-title"]', { timeout: 15000 }).catch(() => {});
      }
    } catch (e) {
      console.log(`[avito] could not toggle the region filter: ${e.message}`);
    }
  },

  async extractOffers(page) {
    const offers = await extractOffers(page);
    return offers.map((o) => ({ ...o, site: "avito" }));
  },

  async getMeta(page) {
    return parseSearchMeta(await page.title(), await extractLdDescription(page));
  },

  getNextPageUrl,
  extractDetail,

  postProcess(offers, { local, region } = {}) {
    if (!local || !region || region === "all") return offers;
    return offers.filter((o) => isLocalOffer(o, region));
  },
};
