#!/usr/bin/env node
/**
 * avito.mjs — backwards-compatible shim.
 * The skill was renamed to marketplace-prices; new CLI is scripts/prices.mjs.
 * For search/probe without --site it keeps the old Avito-only behaviour.
 */
const cmd = process.argv[2];
const hasSite = process.argv.some((a) => a === "--site" || a.startsWith("--site="));
if ((cmd === "search" || cmd === "probe") && !hasSite) {
  process.argv.push("--site", "avito");
}
await import("./prices.mjs");
