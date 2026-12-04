#!/usr/bin/env node
/**
 * Reseller Mission Control — Bot #2: Event Feed Collector (Zero-Dependency Node.js)
 * ---------------------------------------------------------------------------------
 * Completely decoupled from Bot #1 (check_updates.mjs / watch_targets.json).
 * - Fetches RSS 2.0 / RDF 1.0 / Atom feeds configured per-event in feed_sources.json.
 * - STRICT ANTI-NOISE FILTER: Requires at least ONE event-specific keyword
 *   (e.g. WF2027, ワンフェス2027, ワンダーフェスティバル2027, 2027冬) in title/body.
 *   Never uses OR with raw_dealers.json alone so general retail releases are excluded.
 * - Tags matched articles against booths.json (Watchlist) and raw_dealers.json (Official Dealers).
 * - Deduplicates by normalized URL and accumulates into data/events/<event-id>/event_feed.json.
 * - Sends at most ONE Discord Digest to #event-triggers (DISCORD_EVENT_WEBHOOK_URL) per run
 *   ONLY when newly discovered event articles match a Grade S or Grade A Watchlist booth (zero spam).
 */

import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

dns.setDefaultResultOrder("ipv4first");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(REPO_ROOT, "data");
const EVENTS_FILE = path.join(DATA_DIR, "events.json");

const MAX_STORED_ITEMS = 500;

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "application/rss+xml, application/rdf+xml, application/atom+xml, application/xml, text/xml, */*",
  "Accept-Language": "ja,en-US;q=0.9,en;q=0.8",
};

function nowIsoUtc() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function formatBangkok(isoStr) {
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const bkk = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
  return bkk.toISOString().replace("T", " ").slice(0, 19) + " (UTC+7)";
}

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function saveJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function postJson(urlString, payload, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const lib = parsed.protocol === "https:" ? https : http;
    const body = JSON.stringify(payload);
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body, "utf8"),
          "User-Agent": DEFAULT_HEADERS["User-Agent"],
        },
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (status >= 200 && status < 300) resolve({ status });
          else reject(new Error(`Discord HTTP ${status}: ${Buffer.concat(chunks).toString("utf8").slice(0, 200)}`));
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timeout after ${timeoutMs}ms`)));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function sendWatchlistDigestDiscord(ev, highGradeNewItems, runTs, dryRun) {
  if (!highGradeNewItems.length) return false;
  const webhookUrl = (process.env.DISCORD_EVENT_WEBHOOK_URL || "").trim();
  const hasGradeS = highGradeNewItems.some((it) =>
    (it.matched_watchlist || []).some((w) => w.grade === "S")
  );
  const lines = highGradeNewItems.slice(0, 8).map((it) => {
    const tags = (it.matched_watchlist || [])
      .filter((w) => w.grade === "S" || w.grade === "A")
      .map((w) => `**[${w.grade}] ${w.brand_en}**`)
      .join(", ");
    return `• ${tags}\n  [${it.title}](${it.url}) — *${it.source_name}*`;
  });
  if (highGradeNewItems.length > 8) {
    lines.push(`... และอีก ${highGradeNewItems.length - 8} ข่าว (ดูทั้งหมดในแอปแท็บ 📰 ฟีดข่าวงาน)`);
  }

  const embed = {
    title: `${hasGradeS ? "🔥" : "⭐"} [${ev.short_name}] พบข่าวใหม่ตรง Watchlist เกรด S/A (+${highGradeNewItems.length} ข่าว)`,
    description: lines.join("\n\n").slice(0, 3900),
    color: hasGradeS ? 0xef4444 : 0xf59e0b,
    footer: { text: `Bot #2 Watchlist Digest • ${formatBangkok(runTs)}` },
  };

  if (dryRun) {
    console.log(`[DRY-RUN] จะส่ง Discord Watchlist S/A Digest (${highGradeNewItems.length} ข่าว) ไปยัง #event-triggers`);
    return false;
  }
  if (!webhookUrl) {
    console.log(`[INFO] พบข่าว Watchlist S/A ใหม่ ${highGradeNewItems.length} ข่าว แต่ไม่ได้ตั้งค่า DISCORD_EVENT_WEBHOOK_URL`);
    return false;
  }
  try {
    await postJson(webhookUrl, { username: "Reseller Event Feed (Bot #2)", embeds: [embed] });
    console.log(`[DISCORD] ส่ง Watchlist S/A Digest (+${highGradeNewItems.length} ข่าว) ไปยัง #event-triggers สำเร็จ`);
    return true;
  } catch (err) {
    console.error(`[WARN] ส่ง Discord Digest ไม่สำเร็จ: ${err.message}`);
    return false;
  }
}

function fetchTextOnce(urlString, timeoutMs = 20000, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.get(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        headers: DEFAULT_HEADERS,
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const next = new URL(res.headers.location, urlString).toString();
          return fetchTextOnce(next, timeoutMs, maxRedirects - 1).then(resolve, reject);
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (status >= 200 && status < 300) {
            resolve({ status, text: Buffer.concat(chunks).toString("utf8") });
          } else {
            reject(new Error(`HTTP ${status}`));
          }
        });
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timeout after ${timeoutMs}ms`)));
    req.on("error", reject);
  });
}

async function fetchText(urlString, timeoutMs = 20000, retries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchTextOnce(urlString, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

function decodeXmlEntities(str) {
  if (!str) return "";
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function stripTags(str) {
  return decodeXmlEntities(str)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tagNames) {
  for (const tag of tagNames) {
    const escaped = tag.replace(":", "\\:");
    const m = block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i"));
    if (m && m[1]) return m[1].trim();
  }
  return "";
}

function extractAllTags(block, tagName) {
  const escaped = tagName.replace(":", "\\:");
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const val = stripTags(m[1]);
    if (val) out.push(val);
  }
  return out;
}

function normalizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl.trim());
    // Strip tracking query params for clean deduplication
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_|^fbclid$|^ref$/i.test(k)) u.searchParams.delete(k);
    }
    u.hash = "";
    return u.toString();
  } catch {
    return (rawUrl || "").trim();
  }
}

function parseDateIso(rawDate, fallbackIso) {
  if (!rawDate) return fallbackIso;
  const dt = new Date(rawDate.trim());
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().replace(/\.\d{3}Z$/, "Z");
  }
  return fallbackIso;
}

/**
 * Parses RSS 2.0 (<item>), RDF 1.0 (<item rdf:about="...">), and Atom (<entry>) feeds.
 */
function parseFeedItems(xmlText, fallbackIso) {
  const entries = [];
  const itemMatches = [
    ...xmlText.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi),
    ...xmlText.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi),
  ];

  for (const m of itemMatches) {
    const block = m[1];
    const title = stripTags(extractTag(block, ["title"]));
    let link = stripTags(extractTag(block, ["link"]));
    if (!link) {
      const atomAltLink =
        block.match(/<link[^>]+rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
        block.match(/<link[^>]+href=["']([^"']+)["'][^>]*rel=["']alternate["']/i) ||
        block.match(/<link[^>]+href=["']([^"']+)["']/i);
      if (atomAltLink) link = decodeXmlEntities(atomAltLink[1]);
    }
    if (!link) {
      const rdfAbout = m[0].match(/rdf:about=["']([^"']+)["']/i);
      if (rdfAbout) link = decodeXmlEntities(rdfAbout[1]);
    }

    const description = stripTags(extractTag(block, ["description", "summary"]));
    const contentEncoded = stripTags(extractTag(block, ["content:encoded", "content"]));
    const categories = [
      ...extractAllTags(block, "category"),
      ...[...block.matchAll(/<category[^>]+term=["']([^"']+)["']/gi)].map((cm) => decodeXmlEntities(cm[1]).trim()),
    ].filter(Boolean);
    const rawDate = stripTags(extractTag(block, ["pubDate", "dc:date", "published", "updated"]));

    if (!title || !link) continue;
    entries.push({
      title,
      url: normalizeUrl(link),
      published_at: parseDateIso(rawDate, fallbackIso),
      summary: (description || contentEncoded).slice(0, 260),
      full_text: [title, description, contentEncoded, categories.join(" ")].join(" "),
      categories,
    });
  }
  return entries;
}

function normalizeForMatch(str) {
  return String(str || "")
    .normalize("NFKC")
    .toLowerCase();
}

function findMatchedEventKeywords(text, keywords) {
  const norm = normalizeForMatch(text);
  const matched = [];
  for (const kw of keywords) {
    if (norm.includes(normalizeForMatch(kw))) {
      matched.push(kw);
    }
  }
  return matched;
}

function buildWatchlistMatchers(booths) {
  const list = [];
  for (const b of booths || []) {
    const terms = new Set();
    const candidates = [b.brand_en, b.brand_jp];
    for (const raw of candidates) {
      if (!raw) continue;
      // Add full normalized name and core part before parentheses
      const core = raw.replace(/[（(][^）)]*[）)]/g, "").replace(/株式会社|（株）|展示|販売/g, "").trim();
      for (const t of [raw, core]) {
        const cleaned = normalizeForMatch(t).replace(/\s+/g, " ").trim();
        if (cleaned.length >= 3) terms.add(cleaned);
      }
    }
    // Helpful JP/EN aliases for key watchlist brands
    if (b.id === "medicos-corp") { terms.add("メディコス"); terms.add("medicos"); terms.add("超像可動"); }
    if (b.id === "wonhobby-41") { terms.add("グッドスマイル"); terms.add("ワンホビ"); terms.add("good smile"); }
    if (b.id === "tamashii-nations") { terms.add("魂ネイション"); terms.add("tamashii"); }
    if (b.id === "kaiyodo-corp") { terms.add("海洋堂"); terms.add("kaiyodo"); }
    if (b.id === "hakaba-corp-sales" || b.id === "kaiju-smuggler") { terms.add("墓場の画廊"); }
    if (b.id === "tsuburaya-store") { terms.add("ツブラヤ"); terms.add("円谷"); terms.add("tsuburaya"); }
    if (b.id === "blokees-corp") { terms.add("blokees"); terms.add("ブロッキーズ"); }
    if (b.id === "yolopark-corp") { terms.add("yolopark"); terms.add("ヨロパーク"); }
    if (b.id === "gyaromi") { terms.add("ギャロミ"); terms.add("gyaromi"); }
    if (b.id === "one-up") { terms.add("one up"); terms.add("ワンアップ"); }
    if (b.id === "sunguts") { terms.add("サンガッツ"); terms.add("sunguts"); }
    if (b.id === "max-toy") { terms.add("max toy"); terms.add("マックストイ"); }
    if (b.id === "hxs-hirota") { terms.add("廣田彩玩所"); terms.add("hxs"); }
    if (b.id === "made-in-nagoya") { terms.add("headlock"); terms.add("ヘッドロック"); terms.add("made in nagoya"); }

    list.push({
      id: b.id,
      brand_en: b.brand_en,
      grade: b.grade || "B",
      terms: [...terms],
    });
  }
  return list;
}

function buildDealerIndex(rawDealers) {
  const seen = new Set();
  const list = [];
  for (const d of rawDealers?.dealers || []) {
    const cleaned = normalizeForMatch(d.name)
      .replace(/株式会社|（株）|展示|販売|pr|サイン会/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    // Require >= 4 chars (or >= 3 CJK chars) to avoid noisy short-word false matches
    const hasCjk = /[\u3040-\u30ff\u4e00-\u9fff]/.test(cleaned);
    if ((hasCjk && cleaned.length < 3) || (!hasCjk && cleaned.length < 5)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    list.push({ name: d.name, key: cleaned, day: d.day, type: d.type });
  }
  return list;
}

function tagArticle(articleText, watchlistMatchers, dealerIndex) {
  const norm = normalizeForMatch(articleText);
  const matchedWatchlist = [];
  for (const w of watchlistMatchers) {
    if (w.terms.some((term) => norm.includes(term))) {
      matchedWatchlist.push({ id: w.id, brand_en: w.brand_en, grade: w.grade });
    }
  }

  const matchedDealers = [];
  for (const d of dealerIndex) {
    if (norm.includes(d.key)) {
      matchedDealers.push(d.name);
      if (matchedDealers.length >= 6) break;
    }
  }

  return { matchedWatchlist, matchedDealers };
}

function parseArgs(argv) {
  const args = { dryRun: false, eventId: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dry-run") args.dryRun = true;
    else if (argv[i] === "--event" && argv[i + 1]) args.eventId = argv[++i];
  }
  return args;
}

async function collectForEvent(ev, dryRun) {
  const eventDir = path.join(DATA_DIR, ev.data_dir);
  const sourcesPath = path.join(eventDir, "feed_sources.json");
  if (!fs.existsSync(sourcesPath)) {
    console.log(`[-] SKIP ${ev.id}: no feed_sources.json`);
    return { skipped: true };
  }

  const cfg = loadJson(sourcesPath, { required_event_keywords: [], sources: [] });
  const boothsData = loadJson(path.join(eventDir, "booths.json"), { booths: [] });
  const rawDealers = loadJson(path.join(eventDir, "raw_dealers.json"), { dealers: [] });
  const feedOutPath = path.join(eventDir, "event_feed.json");
  const existing = loadJson(feedOutPath, { meta: {}, items: [] });

  const requiredKeywords = cfg.required_event_keywords || [];
  const watchlistMatchers = buildWatchlistMatchers(boothsData.booths);
  const dealerIndex = buildDealerIndex(rawDealers);

  const runTs = nowIsoUtc();
  console.log("=".repeat(76));
  console.log(`Bot #2: Event Feed Collector | Event: ${ev.short_name} | Mode: ${dryRun ? "DRY-RUN" : "LIVE"}`);
  console.log(`Run Time: ${formatBangkok(runTs)}`);
  console.log(`Strict Event Keywords (${requiredKeywords.length}): ${requiredKeywords.slice(0, 6).join(", ")}...`);
  console.log("=".repeat(76));

  const existingByUrl = new Map();
  for (const item of existing.items || []) {
    existingByUrl.set(normalizeUrl(item.url), item);
  }

  const sourceStats = [];
  const newlyAddedItems = [];
  let totalScanned = 0;
  let newlyAdded = 0;
  let errorsCount = 0;

  for (const src of cfg.sources || []) {
    if (src.enabled === false) continue;
    process.stdout.write(`\n[*] Fetching [${src.name}] ${src.url} ... `);
    try {
      const { status, text } = await fetchText(src.url);
      const parsed = parseFeedItems(text, runTs);
      totalScanned += parsed.length;

      let matchedCount = 0;
      let newFromSource = 0;

      for (const entry of parsed) {
        // STRICT ANTI-NOISE GATE: Must contain at least ONE required event keyword!
        const eventKwHits = findMatchedEventKeywords(entry.full_text, requiredKeywords);
        if (eventKwHits.length === 0) continue;

        matchedCount += 1;
        const { matchedWatchlist, matchedDealers } = tagArticle(
          `${src.name} ${entry.full_text}`,
          watchlistMatchers,
          dealerIndex
        );

        const prev = existingByUrl.get(entry.url);
        if (prev) {
          // Refresh watchlist/dealer tags on existing items without overwriting discovered_at
          prev.matched_watchlist = matchedWatchlist;
          prev.matched_dealers = matchedDealers;
          prev.event_keywords = eventKwHits;
        } else {
          newlyAdded += 1;
          newFromSource += 1;
          const newItem = {
            url: entry.url,
            title: entry.title,
            source_id: src.id,
            source_name: src.name,
            source_category: src.category,
            published_at: entry.published_at,
            discovered_at: runTs,
            summary: entry.summary,
            event_keywords: eventKwHits,
            matched_watchlist: matchedWatchlist,
            matched_dealers: matchedDealers,
          };
          existingByUrl.set(entry.url, newItem);
          newlyAddedItems.push(newItem);
        }
      }

      console.log(`HTTP ${status} | Scanned: ${parsed.length} | WF2027 Matched: ${matchedCount} | New: +${newFromSource}`);
      sourceStats.push({
        id: src.id,
        name: src.name,
        url: src.url,
        status: "OK",
        http_status: status,
        scanned: parsed.length,
        matched: matchedCount,
        new_added: newFromSource,
        checked_at: runTs,
      });
    } catch (err) {
      errorsCount += 1;
      console.log(`ERROR: ${err.message}`);
      sourceStats.push({
        id: src.id,
        name: src.name,
        url: src.url,
        status: "ERROR",
        error: err.message,
        checked_at: runTs,
      });
    }
  }

  // Sort newest published_at first and cap size
  const allItems = [...existingByUrl.values()]
    .sort((a, b) => new Date(b.published_at).getTime() - new Date(a.published_at).getTime())
    .slice(0, MAX_STORED_ITEMS);

  const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recent7d = allItems.filter((it) => {
    const t = new Date(it.published_at || it.discovered_at).getTime();
    return !Number.isNaN(t) && t >= sevenDaysAgoMs;
  });
  const recent7dWatchlist = recent7d.filter((it) => (it.matched_watchlist || []).length > 0);
  const totalWatchlist = allItems.filter((it) => (it.matched_watchlist || []).length > 0);

  const output = {
    meta: {
      schema_version: 1,
      event_id: ev.id,
      event_name: ev.name,
      last_collected_at: runTs,
      total_items: allItems.length,
      total_watchlist_items: totalWatchlist.length,
      recent_7d_count: recent7d.length,
      recent_7d_watchlist_count: recent7dWatchlist.length,
      new_added_last_run: newlyAdded,
      sources: sourceStats,
    },
    items: allItems,
  };

  console.log("\n" + "=".repeat(76));
  console.log(
    `Summary (${ev.short_name}): scanned=${totalScanned} | total_accumulated=${allItems.length} | new_this_run=+${newlyAdded} | recent_7d=${recent7d.length} (watchlist=${recent7dWatchlist.length}) | errors=${errorsCount}`
  );
  if (allItems.length > 0) {
    console.log("Matched WF2027 Articles:");
    for (const it of allItems.slice(0, 12)) {
      const wl = (it.matched_watchlist || []).map((w) => `${w.brand_en}[${w.grade}]`).join(", ");
      console.log(`  - [${it.source_name}] ${it.title}${wl ? `  ⭐ Watchlist: ${wl}` : ""}`);
    }
  }
  const highGradeNewItems = newlyAddedItems.filter((it) =>
    (it.matched_watchlist || []).some((w) => w.grade === "S" || w.grade === "A")
  );
  if (dryRun) {
    console.log("[DRY-RUN] ไม่ได้เขียนทับ event_feed.json");
  } else {
    saveJson(feedOutPath, output);
    console.log(`[SAVED] บันทึกสะสมลง ${path.relative(REPO_ROOT, feedOutPath)} เรียบร้อย`);
  }
  await sendWatchlistDigestDiscord(ev, highGradeNewItems, runTs, dryRun);
  console.log("=".repeat(76));

  return { errorsCount, enabledSources: sourceStats.length };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const eventsCfg = loadJson(EVENTS_FILE, { events: [] });
  let targets = (eventsCfg.events || []).filter((e) => e.status === "ACTIVE");
  if (opts.eventId) {
    targets = (eventsCfg.events || []).filter((e) => e.id === opts.eventId);
  }
  if (targets.length === 0) {
    console.error("[ERROR] ไม่พบงานเป้าหมายใน data/events.json");
    process.exit(1);
  }

  let totalErrors = 0;
  let totalSources = 0;
  for (const ev of targets) {
    const res = await collectForEvent(ev, opts.dryRun);
    if (!res.skipped) {
      totalErrors += res.errorsCount;
      totalSources += res.enabledSources;
    }
  }
  if (totalSources > 0 && totalErrors === totalSources) process.exit(1);
}

main().catch((err) => {
  console.error("[FATAL]", err);
  process.exit(1);
});
