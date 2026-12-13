/**
 * lib/compare.mjs — normalisation, statistics and comparison of marketplace offers.
 * Runs on the JSON produced by `search`, so it can be re-run without re-scraping.
 */
import { parsePrice } from "./extract.mjs";
import { detectMarketplaceSite, siteLabel, normalizeSiteId } from "./sites/common.mjs";

/**
 * Estimate the total RAM capacity from a title: "2x16" -> 32 GB, "2*32" -> 64 GB,
 * "16 gb" -> 16 GB. Ambiguous "8/16/32" listings are left as null.
 */
export function estimateCapacity(text = "") {
  const t = String(text).toLowerCase().replace(/\u00a0/g, " ").replace(/\s+/g, " ");
  const UNIT = "(gb|гб|гиб|tb|тб)";
  // Do not count "16 Гбит/с" (network throughput) as 16 GB.
  const unitValue = (n, unit) => Number(n) * (/tb|тб/.test(unit) ? 1000 : 1);
  const kit = t.match(new RegExp(`(\\d+)\\s*[x*х]\\s*(\\d+)\\s*${UNIT}(?![а-яa-z])`));
  if (kit) return Number(kit[1]) * unitValue(kit[2], kit[3]);
  const plus = t.match(new RegExp(`(\\d+)\\s*${UNIT}(?![а-яa-z])\\s*\\+\\s*(\\d+)\\s*${UNIT}(?![а-яa-z])`));
  if (plus) return unitValue(plus[1], plus[2]) + unitValue(plus[3], plus[4]);
  // "\b" is ASCII-only in JS, so do not require it after the Cyrillic unit.
  const mods = [...t.matchAll(new RegExp(`(\\d+)\\s*${UNIT}(?![а-яa-z])`, "g"))].map((m) => unitValue(m[1], m[2])).filter((v) => v > 0);
  if (!mods.length) return null;
  const unique = [...new Set(mods)];
  // "8gb, 16gb, 32gb" / "16/32" — one ad offering several capacities: ambiguous
  if (unique.length > 1) return null;
  return unique[0];
}

function detectCondition(title, badges, attributes) {
  // \b is ASCII-only in JS, so Cyrillic word boundaries are done with character classes.
  const all = `${title} ${badges.join(" ")} ${attributes.join(" ")}`.toLowerCase().replace(/\u00a0/g, " ");
  const NEW = /(^|[^a-z0-9а-яё])(новый|новы|новая|новое|new|абсолютно новый)([^a-z0-9а-яё]|$)/i;
  const USED = /(^|[^a-z0-9а-яё])(б\/у|used|ношен|втор(ой|ое|ая)|как новый|\d{4}\s*г\.?)([^a-z0-9а-яё]|$)/i;
  if (NEW.test(all) && !USED.test(all)) return "new";
  if (USED.test(all)) return "used";
  return "unknown";
}

/** Region slug from an Avito listing URL, e.g. https://www.avito.ru/moskva/... */
function regionFromUrl(url) {
  const m = String(url || "").match(/avito\.ru\/([a-z0-9_-]+)/i);
  const seg = m ? m[1].toLowerCase() : "";
  if (!seg || seg === "all" || seg === "search" || seg === "brands") return "";
  return seg.replace(/_/g, " ").replace(/^\bmo\b$/, "Московская область").replace(/^./, (c) => c.toUpperCase());
}

export function normalizeOffer(o) {
  const title = String(o.title || "").replace(/\s+/g, " ").trim();
  const badges = Array.isArray(o.badges) ? o.badges : [];
  const attributes = Array.isArray(o.attributes) ? o.attributes : [];
  const site = normalizeSiteId(o.site || detectMarketplaceSite(o.url));
  let condition = detectCondition(title, badges, attributes);
  if (o.condition === "new" || o.condition === "used") condition = o.condition;
  else if (condition === "unknown" && (o.conditionHint === "new" || o.conditionHint === "used")) {
    condition = o.conditionHint;
  }
  const capacityGB = estimateCapacity(`${title} ${attributes.join(" ")}`);
  const price = o.price == null ? parsePrice(o.priceRaw) : o.price;
  const region = site === "avito" ? o.region || regionFromUrl(o.url) : "";
  const city = site === "avito" ? region || (o.location || "").split(",")[0].trim() || "не указан" : "онлайн";
  return {
    id: o.id,
    site,
    siteName: siteLabel(site),
    url: o.url,
    title,
    price,
    priceRaw: o.priceRaw,
    oldPrice: o.oldPrice ?? null,
    capacityGB,
    pricePerGB: capacityGB && price ? Math.round(price / capacityGB) : null,
    city,
    region,
    location: o.location || "",
    seller: o.seller || "",
    rating: o.rating || "",
    reviews: o.reviews ?? null,
    ratingNum: parseRating(o.rating),
    trust: trustScore(badges, o.rating, o.sellerIsBrand),
    isBrand: Boolean(o.sellerIsBrand) || /\/brands\//.test(o.url || ""),
    date: o.date || "",
    condition,
    badges,
    attributes: o.attributes || [],
    image: o.image || null,
    available: o.available !== false,
    source: o.source || "dom",
  };
}

/** "5,0" -> 5, "4.9" -> 4.9, "" -> null */
export function parseRating(r) {
  if (r == null) return null;
  if (typeof r === "number") return r;
  const m = String(r).replace(/,/g, ".").match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * Seller-reliability heuristic from the badges a marketplace puts on the card:
 * "Надёжный продавец", "Документы проверены", "Реквизиты проверены", brand store.
 */
export function trustScore(badges = [], rating, isBrand) {
  const b = badges.join(" ").toLowerCase();
  let s = 0;
  if (/надёжн|надежн/.test(b)) s += 2;
  if (/документы проверены/.test(b)) s += 1;
  if (/реквизиты проверены/.test(b)) s += 1;
  if (isBrand) s += 1;
  const r = parseRating(rating);
  if (r != null) s += r >= 4.8 ? 2 : r >= 4 ? 1 : r < 3 ? -2 : 0;
  return s;
}

function isLocalTo(o, cityNorm) {
  const variant = cityNorm.replace(/^kh/, "h"); // khabarovsk -> habarovsk (Avito slug)
  const hay = `${o.city || ""} ${o.region || ""} ${o.location || ""} ${o.title || ""} ${o.url || ""}`
    .toLowerCase().replace(/[^а-яa-z0-9]/g, "");
  return hay.includes(variant) || hay.includes(cityNorm);
}

export function filterOffers(offers, opts = {}) {
  let list = offers.map(normalizeOffer);
  if (opts.sites && opts.sites.length) {
    const allowed = new Set(opts.sites.map((s) => normalizeSiteId(s)));
    list = list.filter((o) => allowed.has(o.site));
  }
  if (opts.site) {
    const allowed = new Set(String(opts.site).split(",").map((s) => normalizeSiteId(s.trim())));
    list = list.filter((o) => allowed.has(o.site));
  }
  if (opts.min != null) list = list.filter((o) => o.price != null && o.price >= opts.min);
  if (opts.max != null) list = list.filter((o) => o.price != null && o.price <= opts.max);
  if (opts.condition && opts.condition !== "any") {
    list = list.filter((o) => o.condition === opts.condition);
  }
  if (opts.minRating != null) list = list.filter((o) => (o.ratingNum ?? 0) >= opts.minRating);
  if (opts.reliable) list = list.filter((o) => o.trust >= 2);
  if (opts.local) {
    const city = String(opts.local).toLowerCase().replace(/[^а-яa-z0-9]/g, "");
    // Offline location only exists on Avito; online marketplaces are not geo-filtered.
    list = list.filter((o) => o.site !== "avito" || isLocalTo(o, city));
  }
  if (opts.capacity != null) list = list.filter((o) => o.capacityGB === opts.capacity);
  if (opts.perGb) list = list.filter((o) => o.pricePerGB != null);
  if (opts.must) {
    const re = new RegExp(opts.must, "i");
    list = list.filter((o) => re.test(o.title + " " + o.attributes.join(" ")));
  }
  if (opts.mustNot) {
    const re = new RegExp(opts.mustNot, "i");
    list = list.filter((o) => !re.test(o.title));
  }
  list = list.filter((o) => o.price != null && o.price > 0);
  return list;
}

const q = (arr, p) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const idx = (s.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return Math.round(s[lo] + (s[hi] - s[lo]) * (idx - lo));
};

export function stats(prices) {
  if (!prices.length) return null;
  const s = [...prices].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const median = q(s, 0.5);
  return {
    count: s.length,
    min: s[0],
    max: s[s.length - 1],
    median,
    mean: Math.round(mean),
    p25: q(s, 0.25),
    p75: q(s, 0.75),
    // robust "market price" = median of the interquartile range trimmed of extremes
    trimmed: (() => {
      const lo = q(s, 0.15);
      const hi = q(s, 0.85);
      const trimmedPrices = s.filter((p) => p >= lo && p <= hi);
      return trimmedPrices.length ? q(trimmedPrices, 0.5) : median;
    })(),
  };
}

export function flagOutliers(offers) {
  const prices = offers.map((o) => o.price).filter((p) => p != null);
  const st = stats(prices);
  if (!st) return { offers, stats: null };
  const lowCut = st.p25 * 0.6;
  const highCut = st.p75 * 1.6;
  const flagged = offers.map((o) => ({
    ...o,
    deviation: o.price == null ? null : Math.round(((o.price - st.median) / st.median) * 100),
    risk: o.price < lowCut ? "very-cheap (check before buying)" : o.price > highCut ? "above-market" : "normal",
  }));
  return { offers: flagged, stats: st };
}

export function groupBy(offers, key) {
  const groups = new Map();
  for (const o of offers) {
    let g;
    if (key === "site" || key === "marketplace" || key === "shop") g = o.siteName || siteLabel(o.site) || "?";
    else if (key === "city") g = o.city;
    else if (key === "region") g = o.region || o.city;
    else if (key === "seller") g = o.seller || "?";
    else if (key === "condition") g = o.condition;
    else if (key === "date") g = o.date || "?";
    else if (key === "risk") g = o.risk || "normal";
    else g = "all";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(o);
  }
  return [...groups.entries()].map(([name, list]) => ({
    name,
    count: list.length,
    stats: stats(list.map((o) => o.price)),
    cheapest: [...list].sort((a, b) => a.price - b.price)[0],
  }));
}

/** Facet comparison: group offers by each keyword the user cares about. */
export function facetCompare(offers, facets) {
  if (!facets || !facets.length) return null;
  return facets.map((facet) => {
    const re = new RegExp(facet, "i");
    const list = offers.filter((o) => re.test(o.title + " " + (o.attributes || []).join(" ")));
    return { facet, count: list.length, stats: stats(list.map((o) => o.price)), cheapest: [...list].sort((a, b) => a.price - b.price)[0] };
  });
}

/**
 * Infer useful facets automatically: the most frequent "model-like" tokens
 * (M2, Pro, 256, 2019, Golf, Passat ...) appearing in at least 3 offers.
 */
export function autoFacets(offers, minCount = 3, limit = 12) {
  const STOP = new Set([
    "объявлени", "объявление", "купить", "продажа", "состояни", "состояние", "отличн",
    "оригинал", "комплект", "упаковк", "проблем", "без", "сам", "самый", "new", "новый",
    "новы", "б/у", "avito", "цена", "руб", "шт", "см", "дюйм", "год", "года", "матриц",
    "ozon", "wildberries", "ситилинк", "яндекс", "маркет", "авито", "онлайн", "отзыв", "отзывы",
  ]);
  const counter = new Map();
  for (const o of offers) {
    // drop "в <City>" fragments so city names do not pollute the facet list
    const text = `${o.title} ${(o.attributes || []).join(" ")}`
      .replace(/\u00a0/g, " ")
      .replace(/\s+в\s+[а-яёa-z][а-яёa-z-]+/gi, " ")
      .toLowerCase();
    const tokens = text.split(/[^a-z0-9а-яё/+-]+/i).filter((t) => t.length >= 2 && !STOP.has(t) && !STOP.has(t.slice(0, 8)));
    for (const t of new Set(tokens)) counter.set(t, (counter.get(t) || 0) + 1);
  }
  return [...counter.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([t]) => t);
}

export function sortOffers(offers, key = "price") {
  const arr = [...offers];
  const byPrice = (a, b) => a.price - b.price;
  if (key === "pergb" || key === "per-gb") return arr.sort((a, b) => (a.pricePerGB ?? 1e9) - (b.pricePerGB ?? 1e9) || byPrice(a, b));
  if (key === "price-desc" || key === "price_desc") return arr.sort((a, b) => b.price - a.price);
  if (key === "rating") return arr.sort((a, b) => (b.ratingNum ?? 0) - (a.ratingNum ?? 0) || byPrice(a, b));
  if (key === "trust") return arr.sort((a, b) => b.trust - a.trust || byPrice(a, b));
  if (key === "date") return arr.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  return arr.sort(byPrice);
}

export function toCsv(offers) {
  const headers = ["id", "site", "title", "price", "oldPrice", "city", "condition", "seller", "rating", "trust", "date", "risk", "url"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [headers.join(","), ...offers.map((o) => headers.map((h) => esc(o[h])).join(","))].join("\n");
}

export function toMarkdown(offers, limit = 15) {
  const rows = offers.slice(0, limit);
  const lines = [
    "| # | Площадка | Цена | Товар | Город | Состояние | Продавец | Рейтинг | Надёжность | Отклонение | Ссылка |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  rows.forEach((o, i) => {
    lines.push(
      `| ${i + 1} | ${o.siteName || "-"} | ${o.price.toLocaleString("ru-RU")} ₽ | ${o.title.slice(0, 55)} | ${o.city} | ${o.condition} | ${(o.seller || "-").slice(0, 25)} | ${o.ratingNum ?? "-"} | ${o.trust >= 3 ? "высокая" : o.trust >= 2 ? "средняя" : o.trust >= 1 ? "низкая" : "нет"} | ${o.deviation == null ? "-" : o.deviation + "%"} | [открыть](${o.url}) |`
    );
  });
  return lines.join("\n");
}
