#!/usr/bin/env node
/**
 * prices.mjs — price research across Avito, Ozon, Wildberries, Citilink and
 * Yandex Market (Playwright/patchright based).
 *
 * Commands:
 *   probe    – smoke test: open a search page, report status, selector hits, save HTML/screenshot
 *   search   – run a query on one or more marketplaces, optionally open a few offer pages, write JSON
 *   detail   – open one or more listing URLs and extract full offer data
 *   compare  – compute statistics/groups/facets from saved JSON (no network)
 *
 * Examples:
 *   node scripts/prices.mjs search --query "MacBook Air M2" --site all --pages 1 --out assets/macbook.json
 *   node scripts/prices.mjs search --query "iPhone 15" --site ozon,wb --pages 1 --out assets/iphone.json
 *   node scripts/prices.mjs search --query "MacBook Air M1" --site avito --region moskva --local --pages 2
 *   node scripts/prices.mjs compare --in assets/macbook.json --group-by site --facets "M2,M3"
 *   node scripts/prices.mjs probe --site ozon --query "ssd 1tb" --verbose
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  openSession,
  gotoResilient,
  detectGenericBlock,
  saveState,
  sleep,
  jitter,
  defaultStatePath,
  ensurePage,
} from "./lib/browser.mjs";
import { resolveSites, siteById, allSiteIds } from "./lib/sites/index.mjs";
import { detectMarketplaceSite } from "./lib/sites/common.mjs";
import { extractGenericDetail } from "./lib/extract.mjs";
import {
  filterOffers,
  flagOutliers,
  groupBy,
  facetCompare,
  autoFacets,
  sortOffers,
  toCsv,
  toMarkdown,
} from "./lib/compare.mjs";

const ASSETS = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "assets");

function normalizeKey(key) {
  return key.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const body = a.slice(2);
      if (body.includes("=")) {
        const [k, v] = body.split("=");
        args[normalizeKey(k)] = v === "true" ? true : v === "false" ? false : v;
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          args[normalizeKey(body)] = next;
          i++;
        } else {
          args[normalizeKey(body)] = true;
        }
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function num(v) {
  if (v == null || v === true) return null;
  const n = Number(String(v).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function log(...a) {
  console.log(...a);
}

function navOptions(site, args, headed) {
  return {
    tries: num(args.tries) || 3,
    verbose: Boolean(args.verbose),
    headed,
    waitForHuman: args.waitForHuman !== false && args.noWaitForHuman !== true,
    waitForHumanSeconds: num(args.waitForHumanSeconds) || 45,
    check: site.checkPage ? (page) => site.checkPage(page) : undefined,
    label: site.id,
  };
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function cmdProbe(args) {
  const site = resolveSites(args.site || "avito")[0];
  const url =
    args.url ||
    site.buildSearchUrl({
      query: args.query || "macbook air",
      region: args.region,
      category: args.category,
      page: 1,
    });
  const { browser, context, lib, headed } = await openSession({ headless: args.headless, statePath: args.state });
  const navOpts = navOptions(site, args, headed);
  let page = await context.newPage();
  log(`[probe] site=${site.id} lib=${lib} headed=${headed}`);
  log(`[probe] url=${url}`);
  let nav = await gotoResilient(page, url, navOpts);
  if (!nav.ok && /closed/i.test(nav.reason || "")) {
    const fresh = await ensurePage(browser, {});
    if (fresh) {
      page = fresh.page;
      nav = await gotoResilient(page, url, navOpts);
    }
  }
  if (!nav.ok) {
    log(`[probe] BLOCKED: ${nav.reason}`);
    log("Try: run with a display (headed), retry later, or use --site avito. See references/anti-bot.md");
    await browser.close();
    process.exitCode = 2;
    return;
  }
  await site.waitForResults(page).catch(() => {});
  const res = await site.extractOffers(page, { query: args.query || "macbook air", page: 1, region: args.region }).catch((e) => {
    log(`[probe] extraction error: ${e.message}`);
    return { offers: [] };
  });
  const offers = Array.isArray(res) ? res : res.offers || [];
  fs.mkdirSync(ASSETS, { recursive: true });
  const dump = path.join(ASSETS, `probe-${site.id}-${Date.now()}.html`);
  fs.writeFileSync(dump, await page.content());
  log(`[probe] status=${nav.status} title=${await page.title()}`);
  log(`[probe] offers extracted: ${offers.length}`);
  log(`[probe] sample: ${JSON.stringify(offers[0], null, 2)}`);
  log(`[probe] html saved to ${dump}`);
  await saveState(context, args.state || defaultStatePath());
  await browser.close();
}

async function cmdSearch(args) {
  const query = args.query || args.q;
  if (!query) {
    log("error: --query is required");
    process.exitCode = 1;
    return;
  }
  const pages = Math.min(num(args.pages) || 2, 10);
  const delay = Math.max(num(args.delay) || 2500, 2000);
  const outPath = args.out || path.join(ASSETS, `search-${Date.now()}.json`);
  const details = Math.min(num(args.details) || 0, 8);
  let sites;
  try {
    sites = resolveSites(args.site || "all");
  } catch (e) {
    log(`error: ${e.message}`);
    process.exitCode = 1;
    return;
  }

  const { browser, context, lib, headed, contextOptions } = await openSession({
    headless: args.headless,
    statePath: args.state,
  });
  let page = await context.newPage();
  let ctx = context;
  const recoverPage = async () => {
    const fresh = await ensurePage(browser, contextOptions);
    if (!fresh) return false;
    page = fresh.page;
    ctx = fresh.context;
    return true;
  };

  const allOffers = [];
  const siteResults = {};
  let avitoRegion = args.region || "all";

  for (const site of sites) {
    log(`\n[${site.id}] ${site.title}: ${pages} page(s)`);
    const siteMap = new Map();
    let pagesScraped = 0;
    let lastUrl = null;
    let siteMeta = null;
    let error = null;
    let nextUrl = null;
    let effectiveRegion = args.region || "all";
    const regions = site.regionCandidates ? site.regionCandidates(args.region) : [];
    if (regions.length) effectiveRegion = regions[0];
    const navOpts = navOptions(site, args, headed);

    try {
      // Some sites (Citilink) need a homepage visit to obtain a session before
      // their search page/GraphQL endpoint will answer.
      if (site.warmupUrl) {
        const warm = await gotoResilient(page, site.warmupUrl, { ...navOpts, tries: 2 });
        if (!warm.ok) log(`[${site.id}] warm-up failed (${warm.reason}) — continuing anyway`);
        else log(`[${site.id}] warm-up ok`);
      }

      for (let p = 1; p <= pages; p++) {
        const url =
          nextUrl ||
          site.buildSearchUrl({
            query,
            region: site.supportsRegion ? effectiveRegion : args.region,
            category: args.category,
            page: p,
          });
        let nav = await gotoResilient(page, url, navOpts);
        if (!nav.ok && /closed/i.test(nav.reason || "")) {
          log(`[${site.id}] browser/page closed (${nav.reason}) — opening a fresh page and retrying`);
          if (!(await recoverPage())) {
            log(`[${site.id}] browser is gone, stopping after page ${p - 1}`);
            break;
          }
          nav = await gotoResilient(page, url, navOpts);
        }
        if (!nav.ok && nav.reason === "not-found" && site.regionCandidates) {
          // Wrong geo slug (Avito transliterates Х as "h": /habarovsk, not /khabarovsk).
          const alternatives = [...regions.filter((r) => r !== effectiveRegion), "all"];
          let fixed = null;
          for (const alt of alternatives) {
            const retryUrl = site.buildSearchUrl({ query, region: alt, category: args.category, page: p });
            const retry = await gotoResilient(page, retryUrl, { ...navOpts, tries: 2 });
            if (retry.ok) {
              log(`[${site.id}] region "${effectiveRegion}" -> 404, using "${alt}" instead`);
              effectiveRegion = alt;
              nav = retry;
              fixed = true;
              break;
            }
          }
          if (!fixed) {
            log(`[${site.id}] region "${effectiveRegion}" not found, no alternative worked`);
            break;
          }
        }
        if (!nav.ok) {
          error = nav.reason;
          log(`[${site.id}] page ${p} blocked: ${nav.reason}`);
          break;
        }

        if (site.preparePage && p === 1) {
          await site.preparePage(page, { local: Boolean(args.local), region: effectiveRegion });
        }
        await site.waitForResults(page).catch(() => {});
        const res = await site.extractOffers(page, { query, page: p, region: effectiveRegion });
        let offers = Array.isArray(res) ? res : res.offers || [];
        if (site.postProcess) {
          offers = site.postProcess(offers, { local: Boolean(args.local), region: effectiveRegion });
        }

        lastUrl = nav.url;
        pagesScraped++;
        log(`[${site.id}] page ${p}: ${offers.length} offers (${nav.url})`);
        if (args.dump) {
          fs.mkdirSync(ASSETS, { recursive: true });
          fs.writeFileSync(path.join(ASSETS, `${site.id}-page-${p}.html`), await page.content());
          await page.screenshot({ path: path.join(ASSETS, `${site.id}-page-${p}.png`), fullPage: false }).catch(() => {});
          log(`[${site.id}] dumped page ${p} to ${path.join(ASSETS, `${site.id}-page-${p}.html`)}`);
        }
        let added = 0;
        for (const o of offers) {
          const key = `${o.site || site.id}:${o.id || o.url}`;
          if (!siteMap.has(key)) {
            siteMap.set(key, o);
            added++;
          }
        }
        if (p > 1 && added === 0 && offers.length > 0) {
          log(`[${site.id}] page ${p} returned only duplicates — stopping pagination`);
          break;
        }

        if (!siteMeta && site.getMeta) {
          siteMeta = await site.getMeta(page).catch(() => null);
        }
        if (!siteMeta && !Array.isArray(res) && res.totalItems != null) {
          siteMeta = { totalItems: res.totalItems, totalPages: res.totalPages };
        }

        if (site.getNextPageUrl) {
          nextUrl = await site.getNextPageUrl(page).catch(() => null);
        }
        if (!nextUrl && site.pagination === "number") {
          if (!Array.isArray(res) && res.totalPages && p >= res.totalPages) break;
          nextUrl = site.buildSearchUrl({ query, region: effectiveRegion, category: args.category, page: p + 1 });
        }
        if (!nextUrl) {
          log(`[${site.id}] no next page, stopping after page ${p}`);
          break;
        }
        if (p < pages) await sleep(delay + jitter(0, 1500));
      }

      // Avito detail pages are worth opening when explicitly requested; other
      // marketplaces expose enough data in the SERP and block detail pages harder.
      if (details > 0 && site.id === "avito" && siteMap.size) {
        const cheap = [...siteMap.values()]
          .sort((a, b) => (a.price ?? 1e9) - (b.price ?? 1e9))
          .slice(0, details);
        for (const o of cheap) {
          const dnav = await gotoResilient(page, o.url, { ...navOpts, tries: 2 });
          if (!dnav.ok) {
            log(`[avito][detail] blocked for ${o.url}`);
            continue;
          }
          const detail = await site.extractDetail(page);
          const key = `${o.site || site.id}:${o.id || o.url}`;
          Object.assign(siteMap.get(key), { detail, price: detail.price ?? o.price });
          log(`[avito][detail] ${o.id}: ${detail.price} ₽ | seller=${detail.seller || "?"}`);
          await sleep(delay + jitter(0, 1500));
        }
      } else if (details > 0 && site.id !== "avito") {
        log(`[${site.id}] --details is only supported for Avito; skipping detail pages`);
      }
    } catch (e) {
      error = e.message;
      log(`[${site.id}] failed: ${e.message}`);
    }

    const offers = [...siteMap.values()];
    if (site.id === "avito") avitoRegion = effectiveRegion;
    siteResults[site.id] = {
      id: site.id,
      title: site.title,
      requestedPages: pages,
      pagesScraped,
      totalFound: offers.length,
      totalAfterFilter: 0,
      lastUrl,
      siteMeta,
      error,
    };
    log(`[${site.id}] collected ${offers.length} offers${error ? ` (error: ${error})` : ""}`);
    allOffers.push(...offers);
  }

  const filtered = filterOffers(allOffers, {
    min: num(args.min),
    max: num(args.max),
    must: args.must,
    mustNot: args.mustNot,
    condition: args.condition,
    capacity: num(args.capacity),
    minRating: num(args.minRating),
    reliable: args.reliable === true || args.reliable === "true",
    sites: args.site && String(args.site).toLowerCase() !== "all" ? splitList(args.site) : undefined,
  });
  for (const o of filtered) {
    if (siteResults[o.site]) siteResults[o.site].totalAfterFilter++;
  }

  const payload = {
    query,
    sites: sites.map((s) => s.id),
    region: avitoRegion,
    requestedRegion: args.region || "all",
    category: args.category || null,
    generatedAt: new Date().toISOString(),
    lib,
    headed,
    requestedPages: pages,
    pagesScraped: Object.values(siteResults).reduce((sum, s) => sum + (s.pagesScraped || 0), 0),
    totalFound: allOffers.length,
    totalAfterFilter: filtered.length,
    siteMeta: Object.values(siteResults).find((s) => s.siteMeta)?.siteMeta || null,
    siteResults,
    filters: {
      min: num(args.min),
      max: num(args.max),
      must: args.must || null,
      mustNot: args.mustNot || null,
      condition: args.condition || null,
      minRating: num(args.minRating),
      reliable: args.reliable === true,
      local: Boolean(args.local),
      sites: sites.map((s) => s.id),
    },
    offers: filtered,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
  log(`\n[prices] wrote ${filtered.length} offers to ${outPath}`);
  const summary = Object.entries(siteResults)
    .map(([id, s]) => `${id}: ${s.totalAfterFilter}/${s.totalFound}${s.error ? " ⚠" : ""}`)
    .join(", ");
  log(`[prices] per site (filtered/found): ${summary}`);
  if (allOffers.length) await saveState(ctx, args.state || defaultStatePath());
  await browser.close();
}

async function cmdDetail(args) {
  const urls = args._.slice(1);
  if (!urls.length && args.url) urls.push(args.url);
  if (!urls.length) {
    log("error: pass listing URL(s)");
    process.exitCode = 1;
    return;
  }
  const delay = Math.max(num(args.delay) || 2500, 2000);
  const { browser, context, headed, contextOptions } = await openSession({ headless: args.headless, statePath: args.state });
  let page = await context.newPage();
  const results = [];
  for (const url of urls) {
    const site = siteById(args.site) || siteById(detectMarketplaceSite(url));
    let navOpts = site ? navOptions(site, args, headed) : { tries: num(args.tries) || 2, verbose: Boolean(args.verbose), headed };
    // Search-page result selectors do not exist on a product page; use OpenGraph/JSON-LD.
    if (!site || site.id !== "avito") {
      navOpts = {
        ...navOpts,
        check: (p) =>
          detectGenericBlock(p, {
            resultSelectors: ['script[type="application/ld+json"]', 'meta[property="og:title"]', '[itemprop="price"]'],
            blockMarkers: ["доступ ограничен", "antibot", "challenge"],
            minHtmlLength: 8000,
          }),
        label: site ? site.id : "detail",
      };
    }
    let nav = await gotoResilient(page, url, navOpts);
    if (!nav.ok && /closed/i.test(nav.reason || "")) {
      const fresh = await ensurePage(browser, contextOptions);
      if (!fresh) {
        log("[detail] browser is gone, stopping");
        break;
      }
      page = fresh.page;
      nav = await gotoResilient(page, url, navOpts);
    }
    if (!nav.ok) {
      results.push({ url, site: site ? site.id : null, blocked: true, reason: nav.reason });
      log(`[detail] blocked: ${url} (${nav.reason})`);
    } else {
      const d = site && site.extractDetail ? await site.extractDetail(page) : await extractGenericDetail(page);
      if (d.unavailable) {
        // Page rendered but is not a product card (e.g. WB homepage shell for a
        // dead/geo-blocked listing) — report it instead of returning empty data.
        results.push({ url, site: site ? site.id : null, blocked: true, reason: d.warning || "unavailable" });
        log(`[detail] unavailable: ${url} (${d.warning})`);
      } else {
        results.push({ ...d, site: site ? site.id : null });
        log(`[detail] ${d.price != null ? `${d.price} ₽` : "price not found"} — ${d.title}`);
      }
    }
    await sleep(delay + jitter(0, 1000));
  }
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(results, null, 2));
    log(`[detail] wrote ${results.length} records to ${args.out}`);
  } else {
    log(JSON.stringify(results, null, 2));
  }
  await browser.close();
}

function cmdCompare(args) {
  const files = String(args.in || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!files.length) {
    log("error: --in <file.json>[,<file2.json>] is required");
    process.exitCode = 1;
    return;
  }
  const raw = [];
  const sources = [];
  let combinedStatsMeta = null;
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const list = Array.isArray(data) ? data : data.offers || [];
    const sites = data.sites || [...new Set(list.map((o) => o.site).filter(Boolean))];
    sources.push(`"${data.query || "?"}" @ ${sites.length ? sites.join("+") : data.region || "all"}`);
    if (!combinedStatsMeta && data.siteMeta) combinedStatsMeta = data.siteMeta;
    for (const o of list) raw.push({ ...o, sourceQuery: data.query, sourceRegion: data.region });
  }
  const filtered = filterOffers(raw, {
    min: num(args.min),
    max: num(args.max),
    must: args.must,
    mustNot: args.mustNot,
    condition: args.condition,
    capacity: num(args.capacity),
    minRating: num(args.minRating),
    reliable: args.reliable === true || args.reliable === "true",
    local: args.local,
    sites: args.site ? splitList(args.site) : undefined,
  });
  const { offers, stats: st } = flagOutliers(filtered);

  log(`=== Цены: ${sources.join("  vs  ")} ===`);
  log(`offers: ${offers.length}  (from ${raw.length} scraped)`);
  if (st) {
    log(
      `min ${st.min.toLocaleString("ru-RU")} ₽ | p25 ${st.p25.toLocaleString("ru-RU")} ₽ | median ${st.median.toLocaleString("ru-RU")} ₽ | p75 ${st.p75.toLocaleString("ru-RU")} ₽ | max ${st.max.toLocaleString("ru-RU")} ₽`
    );
    log(`market estimate (trimmed median): ${st.trimmed.toLocaleString("ru-RU")} ₽`);
  }
  const byRisk = {};
  for (const o of offers) byRisk[o.risk] = (byRisk[o.risk] || 0) + 1;
  log(`risk: ${JSON.stringify(byRisk)}`);

  const siteGroups = groupBy(offers, "site").sort((a, b) => b.count - a.count);
  const isSiteGroup = ["site", "marketplace", "shop"].includes(args.groupBy);
  if (siteGroups.length > 1 && !isSiteGroup) {
    log(`\n--- by marketplace ---`);
    for (const g of siteGroups) {
      log(
        `${g.name}: ${g.count} offers${g.stats ? `, median ${g.stats.median.toLocaleString("ru-RU")} ₽ (min ${g.stats.min}, max ${g.stats.max})` : ""}`
      );
    }
  }

  if (args.groupBy) {
    const groups = isSiteGroup ? siteGroups : groupBy(offers, args.groupBy).sort((a, b) => b.count - a.count);
    log(`\n--- by ${args.groupBy} ---`);
    for (const g of groups) {
      log(
        `${g.name}: ${g.count} offers${g.stats ? `, median ${g.stats.median.toLocaleString("ru-RU")} ₽ (min ${g.stats.min}, max ${g.stats.max})` : ""}`
      );
    }
  }
  if (args.facets) {
    const facets = String(args.facets).toLowerCase() === "auto" ? autoFacets(offers) : String(args.facets).split(",").map((s) => s.trim()).filter(Boolean);
    const fc = facetCompare(offers, facets);
    log(`\n--- facet comparison ---`);
    for (const f of fc) {
      log(
        `${f.facet}: ${f.count} offers${f.stats ? `, median ${f.stats.median.toLocaleString("ru-RU")} ₽, cheapest ${f.cheapest ? f.cheapest.price + " ₽ — " + f.cheapest.title : "-"}` : ""}`
      );
    }
  }
  const sorted = sortOffers(offers, args.sort || "price");
  log(`\n${toMarkdown(sorted, num(args.top) || 15)}`);
  if (args.csv) {
    fs.writeFileSync(args.csv, toCsv(sorted));
    log(`\nCSV written to ${args.csv}`);
  }
  if (args.out) fs.writeFileSync(args.out, JSON.stringify({ sources, stats: st, sort: args.sort || "price", offers: sorted }, null, 2));
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0] || "search";

switch (cmd) {
  case "probe":
    cmdProbe(args).catch((e) => {
      console.error(e);
      process.exit(1);
    });
    break;
  case "search":
    cmdSearch(args).catch((e) => {
      console.error(e);
      process.exit(1);
    });
    break;
  case "detail":
    cmdDetail(args).catch((e) => {
      console.error(e);
      process.exit(1);
    });
    break;
  case "compare":
    cmdCompare(args);
    break;
  case "sites":
    log(allSiteIds().join(", "));
    break;
  default:
    log("unknown command: " + cmd);
    log("usage: node scripts/prices.mjs <probe|search|detail|compare|sites> [options]");
    process.exit(1);
}
