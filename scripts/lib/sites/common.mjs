/**
 * lib/sites/common.mjs — shared helpers for marketplace adapters.
 */
import { parsePrice } from "../extract.mjs";

export const SITE_LABELS = {
  avito: "Авито",
  ozon: "Ozon",
  wb: "Wildberries",
  citilink: "Ситилинк",
  yandex: "Яндекс Маркет",
};

export function siteLabel(site) {
  return SITE_LABELS[site] || site || "?";
}

/** Normalize adapter aliases to canonical site ids. */
export function normalizeSiteId(site) {
  const s = String(site || "").toLowerCase();
  if (s === "wildberries") return "wb";
  if (s === "yandex-market" || s === "yandexmarket" || s === "маркет") return "yandex";
  if (s === "ситилинк") return "citilink";
  if (s === "озон") return "ozon";
  if (s === "авито") return "avito";
  return s;
}

/** Detect marketplace by listing URL. */
export function detectMarketplaceSite(url) {
  const u = String(url || "").toLowerCase();
  if (u.includes("avito.ru")) return "avito";
  if (u.includes("ozon.ru")) return "ozon";
  if (u.includes("wildberries.ru")) return "wb";
  if (u.includes("citilink.ru")) return "citilink";
  if (u.includes("market.yandex.ru") || u.includes("yandex.ru/card/")) return "yandex";
  return "";
}

export function cleanText(text) {
  return String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2009\u202f\u2060]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripQuery(url) {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url || "").split("?")[0];
  }
}

export function absoluteUrl(href, origin) {
  if (!href) return "";
  try {
    return new URL(href, origin).toString();
  } catch {
    return href;
  }
}

/** Product id: numeric tail of a marketplace URL. */
export function productId(url) {
  const clean = stripQuery(url);
  const m = clean.match(/(?:-|\/)(\d{6,})\/?$/);
  return m ? m[1] : null;
}

/**
 * Prices in card text: "102 146 ₽", "1 234 руб.", "12 990".
 * Returns raw groups without separators.
 */
export function priceTexts(text) {
  const cleaned = String(text || "").replace(/\u00a0/g, " ").replace(/[\u2009\u202f]/g, " ");
  return [...cleaned.matchAll(/(\d[\d ]{1,12})\s*(?:₽|руб\.?|р\.)/gi)]
    .map((m) => m[1].replace(/\s/g, ""))
    .filter((v) => Number(v) > 0);
}

export function firstPriceText(text) {
  const list = priceTexts(text);
  return list.length ? list[0] : null;
}

export function priceNumber(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const parsed = parsePrice(raw);
  return parsed != null ? parsed : null;
}

/** Parse "5.0 170 отзывов", "5 · 2 оценки", "4,9 (128)" -> { rating, reviews }. */
export function parseRatingAndReviews(text) {
  const t = cleanText(text);
  const withReviews = t.match(/(\d(?:[.,]\d)?)\s*(?:·\s*)?(\d+)\s*(?:отзыв|оцен)/i);
  if (withReviews) {
    return { rating: withReviews[1].replace(",", "."), reviews: Number(withReviews[2]) };
  }
  const onlyRating = t.match(/(?:^|\s)(\d(?:[.,]\d)?)\s*(?:·|$)/);
  return { rating: onlyRating ? onlyRating[1].replace(",", ".") : "", reviews: null };
}

/** Convert a DOM card text into attribute lines (useful for facet matching). */
export function textLines(el) {
  return cleanText(el.innerText)
    .split(/\n+/)
    .map((s) => s.trim())
    .filter((s) => s && s.length < 160);
}
