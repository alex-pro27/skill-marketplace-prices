#!/usr/bin/env node
/**
 * selftest.mjs — offline check of parsing/statistics logic (no network).
 *   node scripts/selftest.mjs
 */
import { parsePrice } from "./lib/extract.mjs";
import {
  normalizeOffer,
  filterOffers,
  flagOutliers,
  groupBy,
  facetCompare,
  autoFacets,
  stats,
  toCsv,
  sortOffers,
  trustScore,
  parseRating,
  estimateCapacity,
} from "./lib/compare.mjs";
import { regionCandidates, isLocalOffer, buildSearchUrl } from "./lib/urls.mjs";
import { detectMarketplaceSite, siteLabel, parseRatingAndReviews, firstPriceText } from "./lib/sites/common.mjs";
import { resolveSites, allSiteIds } from "./lib/sites/index.mjs";

const samples = [
  ["90 990 ₽", 90990],
  ["от 12 000 руб.", 12000],
  ["1,2 млн ₽", 1200000],
  ["35 тыс. ₽", 35000],
  ["1 500 000", 1500000],
  ["по договорённости", null],
  ["49.990 ₽", 49990],
];

let failures = 0;
for (const [raw, expected] of samples) {
  const got = parsePrice(raw);
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FAIL"} parsePrice(${JSON.stringify(raw)}) = ${got} (expected ${expected})`);
}

const offers = [
  { id: "1", url: "https://www.avito.ru/moskva/x/aaaa_1", title: "MacBook Air M2 256GB новый", price: 70000, location: "Москва" },
  { id: "2", url: "https://www.avito.ru/moskva/x/bbbb_2", title: "MacBook Air M2 б/у 8/256", price: 55000, location: "Москва" },
  { id: "3", url: "https://www.avito.ru/sankt-peterburg/x/cccc_3", title: "MacBook Air M1 2020", price: 45000, location: "СПб" },
  { id: "4", url: "https://www.avito.ru/ulan-ude/x/dddd_4", title: "MacBook Air M5 16/512", price: 120000, location: "Улан-Удэ" },
  { id: "5", url: "https://www.avito.ru/moskva/x/eeee_5", title: "MacBook Air M2 (подозрительно дешёвый)", price: 12000, location: "Москва" },
  { id: "6", url: "https://www.ozon.ru/product/apple-macbook-air-m2-1234567890/", title: "Apple MacBook Air M2 8/256", price: 68000, site: "ozon", conditionHint: "new" },
  { id: "7", url: "https://www.wildberries.ru/catalog/123456789/detail.aspx", title: "MacBook Air M2 8/256", price: 67000, site: "wb", conditionHint: "new" },
  { id: "8", url: "https://market.yandex.ru/card/macbook-air-m2/123456789", title: "MacBook Air M2 8/256", price: 69000, site: "yandex", conditionHint: "new" },
];

const filtered = filterOffers(offers, {});
const { offers: flagged, stats: st } = flagOutliers(filtered);
console.log("\nstats:", st);

// (c) new vs used
const conditions = filtered.map((o) => `${o.title.slice(0, 25)} -> ${o.condition}`);
console.log("conditions:", conditions);
if (filtered.filter((o) => o.condition === "new").length < 1 || filtered.filter((o) => o.condition === "used").length !== 1) {
  console.log("FAIL: condition detection (expected >=1 new, 1 used)");
  failures++;
} else {
  console.log("OK  condition detection");
}

// (d) model comparison, auto facets
console.log("auto facets:", autoFacets(filtered));
console.log("model medians:", facetCompare(filtered, ["M2", "M1", "M5"]).map((f) => `${f.facet}: ${f.count} / ${f.stats && f.stats.median}`));
if (filterOffers(offers, { condition: "new" }).length < 1) {
  console.log("FAIL: --condition new filter");
  failures++;
} else {
  console.log("OK  --condition new filter");
}

console.log("groups by region:", groupBy(flagged, "region").map((g) => `${g.name}: ${g.count} / median ${g.stats.median}`));
console.log("groups by site:", groupBy(flagged, "site").map((g) => `${g.name}: ${g.count} / median ${g.stats.median}`));
console.log("risk flags:", flagged.map((o) => `${o.title.slice(0, 30)} -> ${o.risk}`));
console.log("csv lines:", toCsv(flagged).split("\n").length);

if (!st) {
  console.log("FAIL: expected stats");
  failures++;
} else {
  console.log("OK  stats median =", st.median);
}

// marketplace detection and site filter
const siteCases = [
  ["https://www.avito.ru/moskva/x/1", "avito"],
  ["https://www.ozon.ru/product/x-123456789/", "ozon"],
  ["https://www.wildberries.ru/catalog/123456789/detail.aspx", "wb"],
  ["https://www.citilink.ru/product/x-123456/", "citilink"],
  ["https://market.yandex.ru/card/x/123456789", "yandex"],
];
for (const [url, expected] of siteCases) {
  const got = detectMarketplaceSite(url);
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FAIL"} detectMarketplaceSite(${url}) = ${got} (expected ${expected})`);
}
const ozonOnly = filterOffers(offers, { sites: ["ozon"] });
if (ozonOnly.length !== 1 || ozonOnly[0].site !== "ozon") {
  console.log("FAIL: --site ozon filter");
  failures++;
} else {
  console.log("OK  --site ozon filter -> 1 offer");
}
const wbNorm = normalizeOffer(offers.find((o) => o.id === "7"));
if (wbNorm.site !== "wb" || wbNorm.city !== "онлайн" || wbNorm.condition !== "new") {
  console.log("FAIL: WB normalization", wbNorm.site, wbNorm.city, wbNorm.condition);
  failures++;
} else {
  console.log("OK  WB normalization: site=wb, city=онлайн, condition=new");
}
if (siteLabel("yandex") !== "Яндекс Маркет") {
  console.log("FAIL: siteLabel(yandex)");
  failures++;
} else {
  console.log("OK  siteLabel(yandex) = Яндекс Маркет");
}
try {
  const resolved = resolveSites("ozon,wb,ситилинк").map((s) => s.id);
  if (resolved.join(",") !== "ozon,wb,citilink") {
    console.log("FAIL: resolveSites alias:", resolved);
    failures++;
  } else {
    console.log("OK  resolveSites aliases ->", resolved.join(","));
  }
  if (!allSiteIds().includes("avito") || !allSiteIds().includes("yandex")) {
    console.log("FAIL: allSiteIds");
    failures++;
  }
} catch (e) {
  console.log("FAIL: resolveSites threw", e.message);
  failures++;
}

// price/rating helpers used by marketplace adapters
const priceHelpers = [
  ["113 763 ₽ 228 239 ₽", "113763"],
  ["102\u00a0146\u00a0₽", "102146"],
  ["1 234 руб.", "1234"],
];
for (const [text, expected] of priceHelpers) {
  const got = firstPriceText(text);
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FAIL"} firstPriceText(${JSON.stringify(text)}) = ${got} (expected ${expected})`);
}
const rr = parseRatingAndReviews("5.0 170 отзывов");
if (rr.rating !== "5.0" || rr.reviews !== 170) {
  console.log("FAIL: parseRatingAndReviews", rr);
  failures++;
} else {
  console.log("OK  parseRatingAndReviews -> 5.0 / 170");
}

// geo slugs: Avito transliterates Х as "h" -> /habarovsk, a wrong slug 404s
const cands = regionCandidates("khabarovsk");
if (buildSearchUrl({ query: "DDR4", region: "khabarovsk" }).includes("/habarovsk")) {
  console.log("OK  alias: khabarovsk ->", cands[0]);
} else {
  console.log("FAIL: khabarovsk alias missing");
  failures++;
}
if (!cands.includes("habarovsk")) {
  console.log("FAIL: regionCandidates('khabarovsk') should include 'habarovsk'", cands);
  failures++;
}
const localOffer = { url: "https://www.avito.ru/habarovsk/tovary/x_123456", title: "Память в Хабаровске", location: "р-н Железнодорожный" };
const foreignOffer = { url: "https://www.avito.ru/moskva/tovary/x_654321", title: "Память в Москве", location: "Москва" };
if (isLocalOffer(localOffer, "habarovsk") && !isLocalOffer(foreignOffer, "habarovsk")) {
  console.log("OK  isLocalOffer: local=true, foreign=false");
} else {
  console.log("FAIL: isLocalOffer");
  failures++;
}

// seller reliability
const trusted = normalizeOffer({ id: "t", url: "https://www.avito.ru/habarovsk/x/1", title: "DDR4 32GB", price: 10000, rating: "5,0", badges: ["Надёжный продавец", "Документы проверены"] });
const sketchy = normalizeOffer({ id: "s", url: "https://www.avito.ru/habarovsk/x/2", title: "DDR4 32GB", price: 5000, rating: "2,1", badges: [] });
if (trusted.trust >= 2 && sketchy.trust < 2 && parseRating("4,9") === 4.9) {
  console.log(`OK  trust: reliable=${trusted.trust}, sketchy=${sketchy.trust}`);
} else {
  console.log("FAIL: trust scoring");
  failures++;
}
if (filterOffers([trusted, sketchy], { reliable: true }).length !== 1) {
  console.log("FAIL: --reliable filter");
  failures++;
} else {
  console.log("OK  --reliable filter -> 1 offer");
}
if (sortOffers([sketchy, trusted], "trust")[0].id !== "t") {
  console.log("FAIL: --sort trust");
  failures++;
} else {
  console.log("OK  --sort trust puts the reliable seller first");
}

// capacity / per-GB logic (RAM and similar component listings)
const capCases = [
  ["DDR4 32Gb 3200MHz CL16", 32],
  ["DDR4 2*32Gb 3200MHz", 64],
  ["ddr4 32gb (2x16gb) 3200", 32],
  ["DDR4 64GB 3200Mhz (2*32gb)", 64],
  ["DDR4 8gb, 16gb, 32gb для пк", null],
  ["память 16 ГБ", 16],
];
for (const [t, expected] of capCases) {
  const got = estimateCapacity(t);
  const ok = got === expected;
  if (!ok) failures++;
  console.log(`${ok ? "OK " : "FAIL"} estimateCapacity(${JSON.stringify(t)}) = ${got} (expected ${expected})`);
}
const perGb = sortOffers(filterOffers(offers, {}), "pergb")[0];
if (!perGb || perGb.pricePerGB == null) {
  console.log("FAIL: --sort pergb");
  failures++;
} else {
  console.log("OK  --sort pergb, cheapest per GB:", perGb.title.slice(0, 30), perGb.pricePerGB);
}

console.log(failures ? `\nSELFTEST FAILED (${failures})` : "\nSELFTEST PASSED");
process.exit(failures ? 1 : 0);
