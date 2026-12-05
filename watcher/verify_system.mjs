#!/usr/bin/env node
/**
 * Reseller Mission Control — Zero-Dependency Automated PDCA Gate (verify_system.mjs)
 * Runs in < 2s locally and inside GitHub Actions before Pages deployment.
 * Checks:
 *   1. JS syntax (web/app.js, web/sw.js, watcher/*.mjs)
 *   2. JSON schema validity across events.json & all event modules
 *   3. Data Hygiene (price_status confirmed vs tbd, null prices on tbd, no legacy budget_jpy)
 *   4. DOM ID parity (web/app.js <-> web/index.html)
 *   5. Global Dashboard Contract (aggregates globalActiveEvents + guards has_event_feed !== false)
 *   6. Zero Secret & PII leaks across workspace
 *   7. Bot #1 boundary (watch_targets.json has zero banned corporate retail domains)
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const errors = [];
const ok = (msg) => console.log(`[PASS] ${msg}`);
const fail = (msg) => {
  errors.push(msg);
  console.error(`[FAIL] ${msg}`);
};

function readJson(relPath) {
  const full = path.join(ROOT, relPath);
  try {
    return JSON.parse(fs.readFileSync(full, "utf8"));
  } catch (err) {
    fail(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

// 1. JS Syntax Check
const jsFiles = [
  "web/app.js",
  "web/sw.js",
  ...fs
    .readdirSync(path.join(ROOT, "watcher"))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => `watcher/${f}`),
];
let syntaxOk = true;
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, f)], { stdio: "pipe" });
  } catch (err) {
    syntaxOk = false;
    fail(`JS syntax error in ${f}: ${err.stderr?.toString() || err.message}`);
  }
}
if (syntaxOk) ok(`JS syntax (${jsFiles.length} files)`);

// 2 & 3. JSON Schema + Data Hygiene across all registered events
const eventsReg = readJson("data/events.json");
const brandLotto = readJson("data/brand_lotto.json");
const watchTargets = readJson("data/watch_targets.json");

let totalBoothsChecked = 0;
let hygieneBad = 0;
if (eventsReg && Array.isArray(eventsReg.events)) {
  for (const ev of eventsReg.events) {
    if (!ev.id || !ev.data_dir || !ev.currency) {
      fail(`Event entry missing id/data_dir/currency: ${JSON.stringify(ev)}`);
      continue;
    }
    const dir = `data/${ev.data_dir}`;
    const booths = readJson(`${dir}/booths.json`);
    const tickets = readJson(`${dir}/lotto_tracker.json`);
    const msPath = path.join(ROOT, `${dir}/milestones.json`);
    if (fs.existsSync(msPath)) readJson(`${dir}/milestones.json`);
    if (!tickets || !Array.isArray(tickets.items)) fail(`${dir}/lotto_tracker.json missing items[]`);

    if (booths && Array.isArray(booths.booths)) {
      for (const b of booths.booths) {
        totalBoothsChecked += 1;
        if (!["confirmed", "tbd"].includes(b.price_status)) {
          hygieneBad += 1;
          fail(`${ev.id}/${b.id}: invalid price_status "${b.price_status}"`);
        }
        if ("budget_jpy" in b) {
          hygieneBad += 1;
          fail(`${ev.id}/${b.id}: legacy field "budget_jpy" found`);
        }
        if (b.price_status === "tbd" && (b.price_jpy != null || b.price_amount != null)) {
          hygieneBad += 1;
          fail(`${ev.id}/${b.id}: TBD booth has non-null confirmed price`);
        }
        if (b.price_status === "confirmed") {
          const val = b.price_amount ?? b.price_jpy;
          if (!(Number(val) > 0)) {
            hygieneBad += 1;
            fail(`${ev.id}/${b.id}: confirmed booth missing positive price`);
          }
        }
      }
    }
  }
  if (hygieneBad === 0) ok(`JSON schema & Data Hygiene (${eventsReg.events.length} events, ${totalBoothsChecked} booths)`);
}
if (!brandLotto || !Array.isArray(brandLotto.brands)) fail("data/brand_lotto.json missing brands[]");

// 4. DOM ID Parity
const appJs = fs.readFileSync(path.join(ROOT, "web/app.js"), "utf8");
const indexHtml = fs.readFileSync(path.join(ROOT, "web/index.html"), "utf8");
const domIds = [...new Set([...appJs.matchAll(/getElementById\("([a-zA-Z0-9_-]+)"\)/g)].map((m) => m[1]))];
const dynamicOnly = new Set(["dash-open-bot-err", "dash-open-bot-ok"]);
const missingDom = domIds.filter((id) => !dynamicOnly.has(id) && !indexHtml.includes(`id="${id}"`));
if (missingDom.length > 0) fail(`Missing DOM IDs in web/index.html: ${missingDom.join(", ")}`);
else ok(`DOM ID parity (${domIds.length} IDs verified)`);

// 5. Global Dashboard Contract Check
if (!appJs.includes("globalActiveEvents") || !appJs.includes("has_event_feed !== false")) {
  fail("Global Dashboard Contract violation: web/app.js must aggregate globalActiveEvents and guard has_event_feed !== false");
} else {
  ok("Global Dashboard Contract (globalActiveEvents + 0-404 feed guard)");
}

// 5b. Mobile Overflow Regression Guard (Brand Lotto Spotlight badge wrapping)
const stylesCss = fs.readFileSync(path.join(ROOT, "web/styles.css"), "utf8");
if (!/\.spotlight-top\s+\.badge\s*\{[^}]*white-space:\s*normal/.test(stylesCss)) {
  fail("Mobile overflow regression: .spotlight-top .badge must allow white-space: normal wrapping");
} else {
  ok("Mobile Overflow Guard (.spotlight-top .badge wraps cleanly)");
}

// 6. Zero Secret & PII Leak Check
const forbiddenTokens = [
  "api/webhooks/",
  "shadowhong",
  "warakrit",
  "teerarungsikul",
  "thphong",
  "son89930",
  "shad0wh0ng",
];
let leaks = 0;
function scanDir(dirPath) {
  for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (ent.name === ".git" || ent.name === "node_modules" || ent.name === "_site") continue;
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      scanDir(full);
    } else {
      if (path.resolve(full) === path.resolve(fileURLToPath(import.meta.url))) continue;
      const lower = fs.readFileSync(full, "utf8").toLowerCase();
      for (const tok of forbiddenTokens) {
        if (lower.includes(tok)) {
          leaks += 1;
          fail(`Secret/PII token "${tok}" leaked in ${path.relative(ROOT, full)}`);
        }
      }
    }
  }
}
scanDir(ROOT);
if (leaks === 0) ok("Zero Secret & PII leaks");

// 7. Bot #1 Corporate Boundary Check
const bannedCorpDomains = [
  "medicos-e.net",
  "goodsmile.com",
  "goodsmile.info",
  "tamashiiweb.com",
  "kaiyodo.co.jp",
  "store.m-78.jp",
  "blokees.com",
  "yolopark.com",
  "p-bandai.jp",
];
let corpViolations = 0;
if (watchTargets && Array.isArray(watchTargets.targets)) {
  for (const t of watchTargets.targets) {
    const u = String(t.url || "").toLowerCase();
    for (const dom of bannedCorpDomains) {
      if (u.includes(dom)) {
        corpViolations += 1;
        fail(`Bot #1 boundary violation: corporate domain "${dom}" found in watch_targets.json (${t.id})`);
      }
    }
  }
  if (corpViolations === 0) ok(`Bot #1 corporate boundary (${watchTargets.targets.length} targets clean)`);
}

if (errors.length > 0) {
  console.error(`\n[GATE FAILED] ${errors.length} check(s) failed.`);
  process.exit(1);
}
console.log("\n[GATE PASSED] All PDCA automated checks passed (0 errors).");
