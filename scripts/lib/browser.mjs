/**
 * lib/browser.mjs — hardened Playwright (patchright) session shared by all marketplaces.
 *
 * Why patchright: Avito, Ozon, WB and Yandex all use bot detection (hCaptcha /
 * SmartCaptcha / TLS+CDP fingerprint checks) that flags stock Playwright/Chromium
 * headless. patchright is a drop-in playwright fork that removes CDP/fingerprint
 * leaks. Plain playwright is used as a fallback with manual stealth patches.
 *
 * Notes observed while building this skill:
 *  - avito.ru: HTTP 429/439 + "Доступ ограничен: проблема с IP" on rate-limited IPs;
 *    headed Chromium (WSLg) is much more reliable than headless.
 *  - ozon.ru: often answers 403 while still rendering the search grid; do not treat
 *    a non-200 status as a block if product cards are in the DOM.
 *  - wildberries.ru: may answer 498, but the DOM still contains product cards.
 *  - market.yandex.ru: SmartCaptcha ("подтвердите, что запросы отправляли вы").
 *  - citilink.ru: the HTML shell often answers 429; product data is requested via
 *    the same-origin GraphQL endpoint from inside the browser.
 *
 * Do NOT block analytics requests by default: challenge scripts load from them.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const ASSETS = path.join(SKILL_DIR, "assets");
const DEFAULT_STATE = path.join(ASSETS, "marketplace-state.json");
const LEGACY_STATE = path.join(ASSETS, "avito-state.json");

async function loadBrowserLib() {
  try {
    const mod = await import("patchright");
    return { lib: "patchright", mod };
  } catch {
    const mod = await import("playwright");
    return { lib: "playwright", mod };
  }
}

export function defaultStatePath() {
  return DEFAULT_STATE;
}

export function legacyStatePath() {
  return LEGACY_STATE;
}

export function assetsDir() {
  return ASSETS;
}

export function shouldRunHeaded(opts = {}) {
  if (opts.headless === true) return false;
  if (opts.headless === false) return true;
  return Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
}

export async function openSession(opts = {}) {
  const { lib, mod } = await loadBrowserLib();
  const headed = shouldRunHeaded(opts);

  const browser = await mod.chromium.launch({
    headless: !headed,
    // patchright already ships detection-safe launch args. Adding your own flags
    // (--disable-blink-features=..., custom UA) is what gets you blocked.
    ...(opts.launchArgs ? { args: opts.launchArgs } : {}),
  });

  const contextOptions = {
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
  };
  if (opts.userAgent) contextOptions.userAgent = opts.userAgent;
  const statePath = opts.statePath || defaultStatePath();
  if (fs.existsSync(statePath)) contextOptions.storageState = statePath;
  else if (fs.existsSync(LEGACY_STATE)) contextOptions.storageState = LEGACY_STATE;

  const context = await browser.newContext(contextOptions);

  // Datacenter IPs and IPs that made too many requests are blocked by marketplaces.
  // Set PRICES_PROXY / MARKETPLACE_PROXY / AVITO_PROXY to route through a
  // residential/RU proxy (http://user:pass@host:port).
  const proxyUrl = opts.proxy || process.env.PRICES_PROXY || process.env.MARKETPLACE_PROXY || process.env.AVITO_PROXY || process.env.PROXY_URL;
  if (proxyUrl) {
    console.error(`[prices] using proxy ${proxyUrl}`);
    await context.setProxy({ server: proxyUrl });
  }

  if (opts.blockResources) {
    const patterns = ["**/mc.yandex.ru/**", "**/google-analytics.com/**", "**/s.yastat.net/**"];
    for (const p of patterns) await context.route(p, (r) => r.abort());
  }

  if (lib === "playwright") {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", { get: () => undefined });
      window.chrome = { runtime: true };
      Object.defineProperty(navigator, "plugins", { get: () => [1, 2, 3, 4] });
    });
  }

  return { browser, context, lib, headed, contextOptions };
}

/**
 * Return a live page, recreating the context if the previous one was closed
 * (e.g. the user closed the browser window, or the page crashed mid-run).
 */
export async function ensurePage(browser, contextOptions = {}) {
  if (browser.isClosed()) return null;
  for (const c of browser.contexts()) {
    if (c.isClosed()) continue;
    const alive = c.pages().find((p) => !p.isClosed());
    if (alive) return { page: alive, context: c };
  }
  const context = await browser.newContext(contextOptions);
  return { page: await context.newPage(), context };
}

export async function saveState(context, statePath = DEFAULT_STATE) {
  fs.mkdirSync(ASSETS, { recursive: true });
  await context.storageState({ path: statePath });
  return statePath;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const jitter = (min, max) => Math.floor(min + Math.random() * (max - min));

export const GENERIC_BLOCK_MARKERS = [
  "доступ ограничен",
  "проблема с ip",
  "подтвердите, что вы не робот",
  "вы не робот",
  "hcaptcha",
  "smartcaptcha",
  "captcha",
  "antibot",
  "bot-verification",
  "unusual traffic",
  "access denied",
  "проверка браузера",
  "запросы отправляли вы",
];

const NO_RESULTS_MARKERS = [
  "ничего не найдено",
  "не найдено по вашему запросу",
  "по запросу не найдено",
  "нет результатов",
  "ничего не нашлось",
  "товары не найдены",
];

/**
 * Generic block/no-results detector.
 *
 * @param {object} opts
 * @param {string[]} opts.resultSelectors  selectors that prove the SERP rendered
 * @param {string[]} opts.blockMarkers     extra site-specific markers
 * @param {number}   opts.minHtmlLength    below this and no results => challenge page
 */
export async function detectGenericBlock(page, opts = {}) {
  const html = await page.content().catch(() => "");
  const title = await page.title().catch(() => "");
  const url = page.url();
  const bodyText = await page.evaluate(() => (document.body ? document.body.innerText : "")).catch(() => "");
  const selectors = opts.resultSelectors || [];

  let hasCards = false;
  if (selectors.length) {
    hasCards = await page
      .evaluate((sels) => sels.some((s) => document.querySelectorAll(s).length > 0), selectors)
      .catch(() => false);
  } else {
    hasCards = await page
      .evaluate(() => Boolean(document.querySelector('script[type="application/ld+json"]')))
      .catch(() => false);
  }
  if (hasCards) return { blocked: false, hasCards: true, html, url, title };

  const haystack = `${title}\n${bodyText}\n${html.slice(0, 30000)}`.toLowerCase();
  const markers = [...GENERIC_BLOCK_MARKERS, ...(opts.blockMarkers || [])];
  for (const marker of markers) {
    if (haystack.includes(marker)) {
      return { blocked: true, reason: marker, html, url, title };
    }
  }
  if (NO_RESULTS_MARKERS.some((m) => haystack.includes(m))) {
    return { blocked: false, hasCards: false, reason: "no-results", html, url, title };
  }

  // A tiny page that is not a captcha is usually a soft block or an empty shell.
  if (html.length < (opts.minHtmlLength || 8000) && !/результат|каталог|поиск/i.test(bodyText)) {
    return { blocked: true, reason: "empty/challenge page", html, url, title };
  }

  return { blocked: false, hasCards: false, reason: "no offer cards rendered", html, url, title };
}

/**
 * Navigate with retry/backoff. Marketplaces show captchas; we deliberately do NOT
 * auto-solve them: in headed mode the browser stays open and the script polls
 * until a human passes the wall.
 *
 * @param {object} opts
 * @param {Function} opts.check  async (page) => {blocked, reason, url}
 */
export async function gotoResilient(page, url, opts = {}) {
  const tries = opts.tries ?? 3;
  const shotDir = opts.screenshotDir || ASSETS;
  const checkFn = opts.check || ((p) => detectGenericBlock(p, opts));
  const label = opts.label || "site";
  let lastReason = "unknown";

  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
      await sleep(jitter(1200, 2500));
      const status = resp ? resp.status() : 200;
      let check = await checkFn(page);

      if (check.blocked) {
        // Give the JS challenge a chance to solve itself (patchright usually does).
        for (let w = 0; w < 4 && check.blocked; w++) {
          await sleep(3000);
          check = await checkFn(page);
        }
        if (check.blocked && opts.headed && opts.waitForHuman) {
          console.error(
            `[prices] ${label}: captcha in the browser window. Pass it manually. ` +
              `Script waits up to ${opts.waitForHumanSeconds || 45}s.`
          );
          const deadline = Date.now() + (opts.waitForHumanSeconds || 45) * 1000;
          while (Date.now() < deadline && check.blocked) {
            await sleep(3000);
            check = await checkFn(page);
          }
        }
      }

      if (!check.blocked) {
        return { ok: true, status, url: check.url || page.url(), noResults: check.reason === "no-results" };
      }

      lastReason = check.reason || `HTTP ${status}`;
      fs.mkdirSync(shotDir, { recursive: true });
      const shot = path.join(shotDir, `blocked-${label}-${Date.now()}.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      if (opts.verbose) console.error(`[prices] ${label} blocked (attempt ${attempt}): ${lastReason} -> ${shot}`);
    } catch (err) {
      lastReason = err.message;
      if (opts.verbose) console.error(`[prices] ${label} navigation error (attempt ${attempt}): ${err.message}`);
    }
    if (attempt < tries) await sleep(10000 * attempt + jitter(0, 5000));
  }
  return { ok: false, reason: lastReason };
}
