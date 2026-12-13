/**
 * lib/extract.mjs — extraction of Avito offers.
 *
 * Two independent sources, merged by listing id:
 *  1. DOM "data-marker" attributes (stable across Avito redesigns, unlike hashed
 *     CSS classes such as `price-_357387c3f9a65016`).
 *  2. schema.org JSON-LD embedded in the page (@graph of Product/Offer).
 *
 * If the DOM is behind a JS challenge, JSON-LD usually still survives, and vice
 * versa. Both are tried, and the richer result wins.
 */
import { listingId } from "./urls.mjs";

/** "90 990 ₽", "от 12 000 руб.", "1,2 млн", "35 тыс.", "49.990" -> number (or null) */
export function parsePrice(raw) {
  if (raw == null) return null;
  if (typeof raw === "number") return raw;
  let s = String(raw).replace(/\u00a0/g, " ").trim();
  if (!s || /договор|не указана|not specified/i.test(s)) return null;

  const million = /млн|million/i.test(s);
  const thousand = /тыс|thousand/i.test(s);
  const digitsOnly = s.replace(/[^\d.,]/g, "");
  if (!digitsOnly) return null;

  if (million || thousand) {
    // "1,2 млн" / "1.2 млн" are decimal magnitudes, not thousands grouping.
    const value = parseFloat(digitsOnly.replace(/,/g, "."));
    if (!Number.isFinite(value)) return null;
    return Math.round(value * (million ? 1_000_000 : 1000));
  }

  const cleaned = digitsOnly.replace(/\s/g, "");
  // RU thousands grouping: "49.990" or "1.234.567" -> 49990 / 1234567
  if (/^\d{1,3}([.,]\d{3})+$/.test(cleaned)) return Number(cleaned.replace(/[.,]/g, ""));
  const value = parseFloat(cleaned.replace(/,/g, "."));
  return Number.isFinite(value) ? value : null;
}

function clean(text) {
  return (text || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** First path segment of an Avito listing URL is the region slug (e.g. /moskva/...). */
function regionFromUrl(url) {
  const m = String(url).match(/avito\.ru\/([a-z0-9_-]+)/i);
  const seg = m ? m[1].toLowerCase() : "";
  if (!seg || seg === "all" || seg === "search" || seg === "brands") return "";
  return seg.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export async function extractDomCards(page) {
  return page.evaluate(() => {
    const clean = (t) => (t || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const cards = [];
    for (const el of document.querySelectorAll('[data-marker="item"]')) {
      if (el.getAttribute("data-buzz-placement-id")) continue; // advertising slot
      const titleEl = el.querySelector('[data-marker="item-title"]');
      if (!titleEl) continue;
      const href = titleEl.getAttribute("href") || "";
      if (!/\/\d{6,}/.test(href) && !/_\d{6,}/.test(href)) continue;

      const priceEl =
        el.querySelector('[data-marker="item-price-value"]') ||
        el.querySelector('[data-marker="item-price"]');

      const badges = [...el.querySelectorAll('[data-marker^="badge-title"]')]
        .map((b) => clean(b.textContent))
        .filter(Boolean);
      const lines = [...el.querySelectorAll('[data-marker="item-line"]')]
        .map((b) => clean(b.textContent))
        .filter(Boolean);

      const img = el.querySelector('[data-marker="item-image"] img, [data-marker="item-image"]');
      const sellerBlock = el.querySelector('[data-marker="seller-info"]');
      const sellerName = sellerBlock ? clean(sellerBlock.querySelector("a")?.textContent || sellerBlock.textContent) : "";
      cards.push({
        id: el.getAttribute("data-item-id") || (href.match(/(\d{6,})/) || [])[1] || null,
        title: clean(titleEl.getAttribute("title") || titleEl.textContent),
        href,
        priceRaw: priceEl ? clean(priceEl.textContent) : null,
        location: clean((el.querySelector('[data-marker="item-location"]') || {}).textContent),
        seller: sellerName,
        sellerIsBrand: /\/brands\//.test((el.querySelector('[data-marker="seller-info"] a') || {}).href || ""),
        rating: clean((el.querySelector('[data-marker="seller-rating/score"]') || {}).textContent),
        date: clean((el.querySelector('[data-marker="item-date"]') || {}).textContent),
        badges,
        attributes: lines,
        image: img ? img.getAttribute("src") || img.getAttribute("data-src") || null : null,
      });
    }
    return cards;
  });
}

export async function extractJsonLd(page) {
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent)
  );
  const offers = [];
  for (const block of blocks) {
    let data;
    try {
      data = JSON.parse(block);
    } catch {
      continue;
    }
    const graph = Array.isArray(data) ? data : data["@graph"] || [data];
    for (const node of graph) {
      if (!node || typeof node !== "object") continue;
      const type = node["@type"];
      if (type === "Offer" || type === "Product") {
        const offer = type === "Product" ? node.offers : node;
        if (offer && (offer.url || offer.price != null)) {
          offers.push({
            id: (String(offer.url || "").match(/(\d{6,})/) || [])[1] || node.sku || null,
            title: offer.name || node.name || "",
            href: offer.url || "",
            priceRaw: offer.price,
            price: parsePrice(offer.price),
            availability: offer.availability || null,
            validFrom: offer.validFrom || null,
            image: offer.image || null,
            source: "json-ld",
          });
        }
      }
    }
  }
  return offers;
}

export function mergeCards(domCards, ldCards) {
  const byId = new Map();
  for (const c of domCards) {
    const url = c.href.startsWith("http") ? c.href : "https://www.avito.ru" + c.href;
    const id = c.id || listingId(url);
    if (!id) continue;
    byId.set(id, {
      id,
      url: url.split("?")[0],
      region: regionFromUrl(url),
      title: c.title,
      price: parsePrice(c.priceRaw),
      priceRaw: c.priceRaw,
      location: c.location,
      seller: c.seller,
      rating: c.rating,
      date: c.date,
      badges: c.badges,
      attributes: c.attributes,
      image: c.image,
      source: "dom",
    });
  }
  for (const c of ldCards) {
    if (!c.id) continue;
    const existing = byId.get(c.id);
    if (existing) {
      if (existing.price == null && c.price != null) {
        existing.price = c.price;
        existing.priceRaw = c.priceRaw;
        existing.source = "dom+json-ld";
      }
      if (!existing.image && c.image) existing.image = c.image;
      if (!existing.date && c.validFrom) existing.date = c.validFrom;
    } else {
      byId.set(c.id, {
        id: c.id,
        url: String(c.href).split("?")[0],
        region: regionFromUrl(String(c.href)),
        title: c.title,
        price: c.price,
        priceRaw: c.priceRaw,
        location: "",
        seller: "",
        rating: "",
        date: c.validFrom || "",
        badges: [],
        attributes: [],
        image: c.image,
        source: "json-ld",
      });
    }
  }
  return [...byId.values()];
}

export async function extractLdDescription(page) {
  const blocks = await page.evaluate(() =>
    [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent)
  );
  for (const b of blocks) {
    try {
      const d = JSON.parse(b);
      const graph = Array.isArray(d) ? d : d["@graph"] || [d];
      for (const n of graph) if (n && n.description) return n.description;
    } catch {}
  }
  return "";
}

/** Avito pagination uses opaque "context" tokens; read the real link from the DOM. */
export async function getNextPageUrl(page) {
  return page.evaluate(() => {
    const next =
      document.querySelector('[data-marker="pagination-button/nextPage"]') ||
      document.querySelector('a[href*="&p=2"], a[href*="?p=2"]');
    if (!next) return null;
    const href = next.getAttribute("href") || "";
    if (!href) return null;
    return href.startsWith("http") ? href : "https://www.avito.ru" + href;
  });
}

export async function extractOffers(page) {
  const dom = await extractDomCards(page).catch(() => []);
  const ld = await extractJsonLd(page).catch(() => []);
  return mergeCards(dom, ld);
}

/**
 * Generic product detail for marketplaces that do not use Avito's data-markers.
 * Prefers schema.org JSON-LD, then OpenGraph/product meta tags, then visible text.
 */
export async function extractGenericDetail(page) {
  const ld = await extractJsonLd(page).catch(() => []);
  const ldOffer = ld.find((o) => o.price != null || o.title) || {};
  const meta = await page
    .evaluate(() => {
      const get = (...sels) => {
        for (const sel of sels) {
          const el = document.querySelector(sel);
          if (el) {
            const v = el.getAttribute("content") || el.getAttribute("value") || el.textContent;
            if (v && v.trim()) return v.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
          }
        }
        return null;
      };
      return {
        title: get('meta[property="og:title"]', 'meta[name="twitter:title"]') || document.title,
        price: get('meta[property="product:price:amount"]', '[itemprop="price"]', 'meta[property="og:price:amount"]'),
        description: get('meta[property="og:description"]', 'meta[name="description"]'),
        image: get('meta[property="og:image"]'),
      };
    })
    .catch(() => ({}));
  const priceRaw = ldOffer.price ?? meta.price ?? null;
  return {
    id: ldOffer.id || null,
    url: page.url().split("?")[0],
    title: ldOffer.title || meta.title || null,
    price: parsePrice(priceRaw),
    priceRaw,
    description: clean(ldOffer.description || meta.description || ""),
    seller: null,
    rating: null,
    location: null,
    views: null,
    warning: null,
    characteristics: [],
    availability: ldOffer.availability || null,
    image: ldOffer.image || meta.image || null,
  };
}

export async function extractDetail(page) {
  const ld = await extractJsonLd(page).catch(() => []);
  const dom = await page
    .evaluate(() => {
      const pick = (sel) => {
        const e = document.querySelector(sel);
        return e ? (e.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim() : null;
      };
      const chars = [...document.querySelectorAll('[data-marker^="characteristic"], [data-marker^="param"]')]
        .map((e) => e.textContent.replace(/\s+/g, " ").trim())
        .filter((t) => t && t.length < 120)
        .slice(0, 25);
      return {
        priceRaw: pick('[data-marker="item-price"]') || pick('[data-marker="item-price-value"]'),
        seller: pick('[data-marker="seller-info/summary"]') || pick('[data-marker="seller-info"]'),
        rating: pick('[data-marker="seller-rating/score"]'),
        location: pick('[data-marker="location"]') || pick('[data-marker="item-location"]'),
        views: pick('[data-marker="views-counter"]'),
        warning: pick('[data-marker="item-warning"]'),
        characteristics: chars,
        description: (document.querySelector('[data-marker="item-description"], .item-descr, [data-marker="description"]') || {}).textContent || "",
      };
    })
    .catch(() => ({}));

  const ldOffer = ld[0] || {};
  return {
    id: ldOffer.sku || null,
    url: page.url().split("?")[0],
    title: ldOffer.name || null,
    price: parsePrice(ldOffer.price ?? dom.priceRaw),
    priceRaw: ldOffer.price ?? dom.priceRaw,
    description: clean(ldOffer.description || dom.description || ""),
    seller: dom.seller || null,
    rating: dom.rating || null,
    location: dom.location || null,
    views: dom.views || null,
    warning: dom.warning || null,
    characteristics: dom.characteristics || [],
    availability: ldOffer.availability || null,
  };
}
