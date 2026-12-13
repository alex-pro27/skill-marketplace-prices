/**
 * lib/urls.mjs — Avito search URL construction.
 *
 * Avito obfuscates CSS classes (e.g. "price-_357387c3f9a65016"), so URLs are the
 * only stable input and DOM data-markers are the only stable selectors.
 * Sorting/filtering is done locally after extraction, because Avito's filter
 * query params are undocumented and change frequently.
 */

const REGION_ALIASES = {
  "moskva": "moskva",
  "Москва": "moskva",
  "мск": "moskva",
  "moscow": "moskva",
  "moskovskaya_oblast": "moskovskaya_oblast",
  "mo": "moskovskaya_oblast",
  "sankt-peterburg": "sankt-peterburg",
  "sankt_peterburg": "sankt-peterburg",
  "spb": "sankt-peterburg",
  "СПб": "sankt-peterburg",
  "Санкт-Петербург": "sankt-peterburg",
  "leningrad": "sankt_peterburg_i_lo",
  "ekaterinburg": "ekaterinburg",
  "kazan": "kazan",
  "novosibirsk": "novosibirsk",
  "krasnodar": "krasnodar",
  "nizhnii_novgorod": "nizhnii_novgorod",
  "samara": "samara",
  "rostov-na-donu": "rostov-na-donu",
  "voronezh": "voronezh",
  "chelyabinsk": "chelyabinsk",
  "krasnoyarsk": "krasnoyarsk",
  "ufa": "ufa",
  "sochi": "sochi",
  "vladivostok": "vladivostok",
  "perm": "perm",
  "volgograd": "volgograd",
  "yaroslavl": "yaroslavl",
  "kaliningrad": "kaliningrad",
  // Avito transliterates "Х" as "h", not "kh": Хабаровск -> /habarovsk.
  // Using "khabarovsk" gives a hard 404 ("страницы не существует").
  "khabarovsk": "habarovsk",
  "habarovsk": "habarovsk",
  "Хабаровск": "habarovsk",
  "khabarovsk_krai": "habarovsk",
  "komsomolsk-na-amure": "komsomolsk-na-amure",
  "blagoveshchensk": "blagoveshchensk",
  "yakutsk": "yakutsk",
  "petropavlovsk": "petropavlovsk-kamchatsky",
  "magadan": "magadan",
  "avrora": "all",
  "all": "all",
  "россия": "all",
  "russia": "all",
};

function normalizeRegion(region) {
  if (!region) return "all";
  const key = String(region).trim();
  if (REGION_ALIASES[key]) return REGION_ALIASES[key];
  const lower = key.toLowerCase().replace(/\s+/g, "_").replace(/^(г\.|город )/i, "");
  return REGION_ALIASES[lower] || lower;
}

/**
 * Avito geo slugs are not always the obvious transliteration. If a region 404s,
 * try the "h"-form (Avito drops the "k" in "kh"), hyphen/underscore variants.
 */
export function regionCandidates(region) {
  const base = normalizeRegion(region);
  if (!region || base === "all") return ["all"];
  const out = [base];
  const push = (s) => { if (s && s !== "all" && !out.includes(s)) out.push(s); };
  if (/^kh[a-z0-9]/.test(base)) push("h" + base.slice(2));   // khabarovsk -> habarovsk
  if (/^h[a-z0-9]/.test(base)) push("k" + base.slice(1));   // habarovsk  -> khabarovsk
  push(base.replace(/-/g, "_"));
  push(base.replace(/_/g, "-"));
  push(base.replace(/\.+$/, ""));
  return out;
}

/** True if an offer belongs to (or is advertised for) the given region slug. */
export function isLocalOffer(offer, region) {
  if (!region || region === "all") return true;
  const slug = String(region).toLowerCase().replace(/[^a-z0-9]/g, "");
  const urlSlug = String(offer.url || "").match(/avito\.ru\/([a-z0-9_-]+)/i)?.[1]?.toLowerCase().replace(/[^a-z0-9]/g, "") || "";
  const text = `${offer.location || ""} ${offer.title || ""}`.toLowerCase().replace(/[^а-яa-z0-9]/g, "");
  if (urlSlug === slug) return true;
  // Avito city slugs sometimes carry a numeric id, e.g. /habarovsk_12345.
  if (urlSlug.startsWith(slug)) return true;
  const city = String(region).toLowerCase().replace(/[^а-яa-z]/g, "");
  if (city && city !== "all" && text.includes(city.replace(/^h/, ""))) return true;
  return false;
}

/**
 * @param {string} query      free-text query (required)
 * @param {string} region     city/region slug or human name ("Москва", "spb", "all")
 * @param {string} category   Avito category slug, e.g. "noutbuki", "avto", "kvartiry"
 * @param {number} page       1-based page number
 */
export function buildSearchUrl({ query, region, category, page = 1 } = {}) {
  if (!query) throw new Error("query is required");
  const reg = normalizeRegion(region);
  const parts = [];
  if (category) parts.push(String(category).trim().toLowerCase());
  const base = `https://www.avito.ru/${parts.length ? reg + "/" + parts.join("/") : reg}`;
  const params = new URLSearchParams();
  params.set("q", query.trim());
  if (page > 1) params.set("p", String(page));
  return `${base}?${params.toString()}`;
}

export function isListingUrl(url) {
  return /^https:\/\/(www\.|m\.)?avito\.ru\/[^?]*\/\d{6,}/.test(url) || /_\d{6,}$/.test(url);
}

export function listingId(url) {
  const m = String(url).match(/(\d{6,})(?:\/|$)/);
  return m ? m[1] : null;
}

/**
 * Avito search titles look like:
 *   "Ноутбук macbook AIR 13 — купить в Москве с доставкой: цены, 5 816 объявлений | Авито"
 * and the ld+json description: "... 5 816 объявлений по цене от 20 000 ₽".
 */
export function parseSearchMeta(title, description = "") {
  const text = `${title} ${description}`.replace(/\u00a0/g, " ");
  const count = (text.match(/(\d[\d\s]*)\s+объявлени/i) || [])[1];
  const from = (text.match(/от\s+(\d[\d\s]*)\s*₽/i) || [])[1];
  const to = (text.match(/до\s+(\d[\d\s]*)\s*₽/i) || [])[1];
  return {
    title,
    totalAnnouncements: count ? Number(count.replace(/\D/g, "")) : null,
    priceFrom: from ? Number(from.replace(/\D/g, "")) : null,
    priceTo: to ? Number(to.replace(/\D/g, "")) : null,
  };
}
