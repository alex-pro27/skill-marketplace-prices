/**
 * lib/sites/index.mjs — marketplace registry.
 */
import avito from "./avito.mjs";
import ozon from "./ozon.mjs";
import wildberries from "./wildberries.mjs";
import citilink from "./citilink.mjs";
import yandexMarket from "./yandex-market.mjs";

export const SITES = new Map([
  ["avito", avito],
  ["авито", avito],
  ["ozon", ozon],
  ["озон", ozon],
  ["wb", wildberries],
  ["wildberries", wildberries],
  ["вайлдберриз", wildberries],
  ["citilink", citilink],
  ["ситилинк", citilink],
  ["yandex", yandexMarket],
  ["yandex-market", yandexMarket],
  ["yandexmarket", yandexMarket],
  ["маркет", yandexMarket],
  ["яндекс", yandexMarket],
]);

export const DEFAULT_SITE_IDS = ["avito", "ozon", "wb", "citilink", "yandex"];

export function allSiteIds() {
  return [...new Set([...SITES.values()].map((s) => s.id))];
}

export function resolveSites(spec) {
  const text = spec == null || spec === "" ? "all" : String(spec).trim().toLowerCase();
  if (text === "all" || text === "все" || text === "*") {
    return DEFAULT_SITE_IDS.map((id) => SITES.get(id));
  }
  const names = text
    .replace(/\s+/g, "-")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const out = [];
  for (const name of names) {
    const site = SITES.get(name);
    if (!site) {
      throw new Error(`unknown site "${name}". Available: ${allSiteIds().join(", ")} (or "all")`);
    }
    if (!out.includes(site)) out.push(site);
  }
  return out;
}

export function siteById(id) {
  return SITES.get(String(id || "").toLowerCase()) || null;
}
