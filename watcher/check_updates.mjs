#!/usr/bin/env node
/**
 * Reseller Mission Control — Zero-Token Watcher Bot (Node.js, Zero Dependencies)
 * ------------------------------------------------------------------------------
 * 1. Monitors permanent year-round Lotto URLs (alert_mode: "any_post" -> alerts on EVERY new post)
 *    and event trigger URLs (e.g. wonfes.jp with 当日版権 / エリアマップ / 企業 triggers).
 * 2. Computes SHA-256 hash + line-level Text Diff (+ added / - removed) attached to Discord & Telegram alerts.
 * 3. Scans active events' milestones.json (via data/events.json) and sends one-time deadline reminders
 *    ahead of critical dates (e.g. Dec 15 & Dec 17 reminders before Dec 18 ticket drop).
 * 4. Includes 60-day GitHub Actions Cron keep-alive heartbeat (--heartbeat-hours, default 168h / 7 days).
 */

import crypto from "node:crypto";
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
const TARGETS_FILE = path.join(DATA_DIR, "watch_targets.json");
const EVENTS_FILE = path.join(DATA_DIR, "events.json");
const STATUS_FILE = path.join(DATA_DIR, "bot_status.json");

const MAX_ALERT_HISTORY = 40;
const MAX_STORED_LINES = 2000;
const MAX_DIFF_PREVIEW_LINES = 14;

const DEFAULT_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "ja,en-US;q=0.9,en;q=0.8,th;q=0.7",
  "Cache-Control": "no-cache",
};

const PRIORITY_COLORS = {
  CRITICAL: 0xef4444,
  HIGH: 0xf59e0b,
  MEDIUM: 0x38bdf8,
  LOW: 0x94a3b8,
};

const NOISE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g,
  /\b\d{2}:\d{2}:\d{2}\b/g,
  /\b[a-fA-F0-9]{24,}\b/g,
];

function nowIsoUtc() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function todayBangkokYmd(isoStr = nowIsoUtc()) {
  const dt = new Date(isoStr);
  const bkk = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
  return bkk.toISOString().slice(0, 10);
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

function requestUrlOnce(urlString, { method = "GET", headers = {}, body = null, timeoutMs = 20000, maxRedirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const lib = parsed.protocol === "https:" ? https : http;
    const reqHeaders = { ...headers };
    if (body !== null && !reqHeaders["Content-Length"]) {
      reqHeaders["Content-Length"] = Buffer.byteLength(body, "utf8");
    }

    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        method,
        headers: reqHeaders,
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, urlString).toString();
          requestUrlOnce(nextUrl, {
            method: status === 303 ? "GET" : method,
            headers,
            body: status === 303 ? null : body,
            timeoutMs,
            maxRedirects: maxRedirects - 1,
          })
            .then(resolve)
            .catch(reject);
          return;
        }

        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms for ${urlString}`));
    });
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function fetchPage(url, timeoutSec = 20, retries = 2) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await requestUrlOnce(url, {
        method: "GET",
        headers: DEFAULT_HEADERS,
        timeoutMs: timeoutSec * 1000,
      });
      if (res.status >= 200 && res.status < 300) {
        return { httpStatus: res.status, html: res.text };
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    }
  }
  throw lastErr;
}

function decodeHtmlEntities(str) {
  const named = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
    "&copy;": "©",
    "&mdash;": "—",
    "&ndash;": "–",
  };
  return str
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp|copy|mdash|ndash);/gi, (m) => named[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

function cleanHtmlToLines(html, ignoreTags = []) {
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  let content = bodyMatch ? bodyMatch[1] : html;
  content = content.replace(/<!--[\s\S]*?-->/g, "\n");

  const stripTags = new Set([
    "script",
    "style",
    "noscript",
    "svg",
    "iframe",
    "template",
    "meta",
    "link",
    ...ignoreTags.filter((s) => /^[a-z0-9-]+$/i.test(String(s || "").trim())).map((s) => s.toLowerCase()),
  ]);

  for (const tag of stripTags) {
    content = content.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "gi"), "\n");
  }

  content = content.replace(
    /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi,
    "\n"
  );
  content = content.replace(/<[^>]+>/g, " ");
  content = decodeHtmlEntities(content);

  for (const pat of NOISE_PATTERNS) content = content.replace(pat, " ");

  return content
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

function computeSha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

function findKeywords(text, keywords) {
  const lowered = text.toLowerCase();
  const found = [];
  const seen = new Set();
  for (const raw of keywords) {
    const kw = String(raw || "").trim();
    if (!kw || seen.has(kw.toLowerCase())) continue;
    if (lowered.includes(kw.toLowerCase())) {
      found.push(kw);
      seen.add(kw.toLowerCase());
    }
  }
  return found;
}

function computeLineDiff(prevLines = [], newLines = []) {
  const prevCounts = new Map();
  for (const l of prevLines) prevCounts.set(l, (prevCounts.get(l) || 0) + 1);

  const newCounts = new Map();
  for (const l of newLines) newCounts.set(l, (newCounts.get(l) || 0) + 1);

  const added = [];
  const tempPrev = new Map(prevCounts);
  for (const l of newLines) {
    const c = tempPrev.get(l) || 0;
    if (c > 0) tempPrev.set(l, c - 1);
    else added.push(l);
  }

  const removed = [];
  const tempNew = new Map(newCounts);
  for (const l of prevLines) {
    const c = tempNew.get(l) || 0;
    if (c > 0) tempNew.set(l, c - 1);
    else removed.push(l);
  }
  return { added, removed };
}

function formatDiffSnippet(diff, maxLines = MAX_DIFF_PREVIEW_LINES, maxChars = 900) {
  const rows = [];
  for (const l of diff.added.slice(0, Math.ceil(maxLines * 0.7))) rows.push(`+ ${l.slice(0, 140)}`);
  for (const l of diff.removed.slice(0, Math.floor(maxLines * 0.3))) rows.push(`- ${l.slice(0, 140)}`);
  if (rows.length === 0) return "(โครงสร้าง/ลำดับข้อความเปลี่ยนแปลง แต่ไม่มีบรรทัดใหม่ที่แตกต่างชัดเจน)";

  let out = rows.join("\n");
  const omitted = diff.added.length + diff.removed.length - rows.length;
  if (omitted > 0) out += `\n... (อีก ${omitted} บรรทัด)`;
  if (out.length > maxChars) out = out.slice(0, maxChars - 15) + "\n... (ถูกตัดย่อ)";
  return out;
}

function escapeTelegramHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function resolveDiscordWebhook(alert) {
  const brandUrl = (process.env.DISCORD_WEBHOOK_URL || "").trim();
  const eventUrl = (process.env.DISCORD_EVENT_WEBHOOK_URL || "").trim();

  // Brand Lotto year-round (any_post) -> DISCORD_WEBHOOK_URL
  if (alert.kind === "web_change" && alert.alert_mode === "any_post") {
    return { url: brandUrl, channel: "discord:brand" };
  }
  // Event triggers (keywords_or_change) & Milestones -> DISCORD_EVENT_WEBHOOK_URL (fallback to DISCORD_WEBHOOK_URL)
  if (eventUrl) {
    return { url: eventUrl, channel: "discord:event" };
  }
  return { url: brandUrl, channel: "discord:fallback" };
}

async function sendDiscordAlert(alert) {
  const { url: webhookUrl, channel } = resolveDiscordWebhook(alert);
  if (!webhookUrl) return null;

  const color = PRIORITY_COLORS[alert.priority] || 0x38bdf8;
  const fields = [];

  if (alert.diff_preview) {
    const diffBlock = "```diff\n" + alert.diff_preview.replace(/```/g, "'''") + "\n```";
    fields.push({ name: "ข้อความที่เปลี่ยนแปลง (Diff)", value: diffBlock.slice(0, 1020), inline: false });
  }
  if (alert.kind === "milestone") {
    fields.push({ name: "วันสำคัญ (Event Date)", value: alert.event_date || "-", inline: true });
    fields.push({ name: "หมวดหมู่", value: alert.category || "Milestone", inline: true });
    fields.push({ name: "รายละเอียด", value: (alert.notes || "-").slice(0, 1000), inline: false });
  } else {
    const newKwStr = alert.new_keywords?.length ? alert.new_keywords.join(", ") : "-";
    const triggerStr = alert.triggered_keywords?.length ? `🔥 ${alert.triggered_keywords.join(", ")}` : "-";
    fields.push({ name: "Trigger พิเศษในข้อความใหม่", value: triggerStr, inline: true });
    fields.push({ name: "คีย์เวิร์ดใหม่ที่พบ", value: newKwStr, inline: true });
    fields.push({
      name: "Hash เปลี่ยนแปลง",
      value: `\`${(alert.old_hash || "NONE").slice(0, 10)}\` -> \`${(alert.new_hash || "").slice(0, 10)}\``,
      inline: false,
    });
  }
  if (alert.url) fields.push({ name: "ลิงก์เป้าหมาย", value: alert.url, inline: false });

  const titlePrefix =
    alert.kind === "milestone"
      ? "⏰ [REMINDER]"
      : alert.alert_mode === "any_post"
        ? `🚨 [BRAND LOTTO | ${alert.priority}]`
        : `🗓️ [EVENT | ${alert.priority}]`;
  const payload = JSON.stringify({
    username: "Reseller Mission Control Bot",
    embeds: [
      {
        title: `${titlePrefix} ${alert.target_name}`,
        url: alert.url || undefined,
        description: alert.reason,
        color,
        fields,
        footer: { text: `Reseller Mission Control • Zero-Token Watcher • ${formatBangkok(alert.timestamp)}` },
      },
    ],
  });

  const res = await requestUrlOnce(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    timeoutMs: 15000,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Discord HTTP ${res.status}: ${res.text.slice(0, 200)}`);
  return channel;
}

async function sendTelegramAlert(alert) {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || "").trim();
  if (!botToken || !chatId) return false;

  let message = "";
  if (alert.kind === "milestone") {
    message =
      `⏰ <b>[${escapeTelegramHtml(alert.priority)}] เตือนวันสำคัญ (Milestone)</b>\n` +
      `<b>รายการ:</b> ${escapeTelegramHtml(alert.target_name)}\n` +
      `<b>วันจริง:</b> ${escapeTelegramHtml(alert.event_date || "-")}\n` +
      `<b>รายละเอียด:</b> ${escapeTelegramHtml(alert.notes || alert.reason)}\n` +
      `<b>เวลาแจ้งเตือน:</b> ${escapeTelegramHtml(formatBangkok(alert.timestamp))}\n` +
      (alert.url ? `🔗 ${escapeTelegramHtml(alert.url)}` : "");
  } else {
    const newKwStr = alert.new_keywords?.length ? alert.new_keywords.join(", ") : "-";
    const triggerStr = alert.triggered_keywords?.length ? alert.triggered_keywords.join(", ") : "-";
    message =
      `🚨 <b>[${escapeTelegramHtml(alert.priority)}] Reseller Watcher Alert</b>\n` +
      `<b>เป้าหมาย:</b> ${escapeTelegramHtml(alert.target_name)}\n` +
      `<b>สาเหตุ:</b> ${escapeTelegramHtml(alert.reason)}\n` +
      `<b>Trigger พิเศษ:</b> ${escapeTelegramHtml(triggerStr)}\n` +
      `<b>คีย์เวิร์ดใหม่:</b> ${escapeTelegramHtml(newKwStr)}\n` +
      `<b>ข้อความที่เปลี่ยน (Diff):</b>\n<pre>${escapeTelegramHtml(alert.diff_preview || "-")}</pre>\n` +
      `<b>Hash:</b> <code>${(alert.old_hash || "NONE").slice(0, 10)}</code> → <code>${(alert.new_hash || "").slice(0, 10)}</code>\n` +
      `<b>เวลา:</b> ${escapeTelegramHtml(formatBangkok(alert.timestamp))}\n` +
      `🔗 ${escapeTelegramHtml(alert.url)}`;
  }

  const res = await requestUrlOnce(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: message,
      parse_mode: "HTML",
      disable_web_page_preview: false,
    }),
    timeoutMs: 15000,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`Telegram HTTP ${res.status}: ${res.text.slice(0, 200)}`);
  return true;
}

async function dispatchNotifications(alert, dryRun) {
  const { channel: discordRoute } = resolveDiscordWebhook(alert);
  if (dryRun) {
    console.log(`    [DRY-RUN] ข้ามการส่งแจ้งเตือนจริงสำหรับ ${alert.target_name} (route: ${discordRoute})`);
    return [];
  }
  const sent = [];
  try {
    const discordChannel = await sendDiscordAlert(alert);
    if (discordChannel) {
      sent.push(discordChannel);
      console.log(`    [NOTIFY] ส่งแจ้งเตือนไปที่ Discord (${discordChannel}) สำเร็จ`);
    }
  } catch (err) {
    console.error(`    [WARN] ส่งแจ้งเตือน Discord ไม่สำเร็จ: ${err.message}`);
  }
  try {
    if (await sendTelegramAlert(alert)) {
      sent.push("telegram");
      console.log("    [NOTIFY] ส่งแจ้งเตือนไปที่ Telegram สำเร็จ");
    }
  } catch (err) {
    console.error(`    [WARN] ส่งแจ้งเตือน Telegram ไม่สำเร็จ: ${err.message}`);
  }
  if (sent.length === 0) {
    console.log("    [INFO] ยังไม่ได้ตั้งค่า DISCORD_WEBHOOK_URL / DISCORD_EVENT_WEBHOOK_URL หรือ TELEGRAM_BOT_TOKEN");
  }
  return sent;
}

async function checkMilestones(runTs, sentMilestonesMap, alertHistory, dryRun) {
  const eventsCfg = loadJson(EVENTS_FILE, { events: [] });
  const todayYmd = todayBangkokYmd(runTs);
  let triggeredCount = 0;

  console.log(`\n[*] Checking Event Milestones (Bangkok Today: ${todayYmd})`);

  for (const ev of eventsCfg.events || []) {
    if (ev.status === "ARCHIVED") continue;
    const msPath = path.join(DATA_DIR, ev.data_dir, "milestones.json");
    if (!fs.existsSync(msPath)) continue;

    const msData = loadJson(msPath, { milestones: [] });
    for (const ms of msData.milestones || []) {
      const key = `${ev.id}:${ms.id}`;
      const alreadySent = Boolean(sentMilestonesMap[key]);
      const isDue = todayYmd >= ms.alert_date && todayYmd <= (ms.event_date || ms.alert_date);

      if (isDue && !alreadySent) {
        triggeredCount += 1;
        console.log(`    [!] MILESTONE DUE [${ms.priority}] (${ev.short_name}): ${ms.title}`);
        const alertRecord = {
          kind: "milestone",
          timestamp: runTs,
          target_id: key,
          target_name: `${ev.short_name} — ${ms.title}`,
          url: ms.url || "",
          priority: ms.priority || "HIGH",
          category: ms.category || "Milestone",
          event_date: ms.event_date,
          reason: ms.notes || ms.title,
          notes: ms.notes || "",
          notified_channels: [],
        };
        alertRecord.notified_channels = await dispatchNotifications(alertRecord, dryRun);
        if (!dryRun) {
          sentMilestonesMap[key] = runTs;
          alertHistory.unshift(alertRecord);
        }
      } else {
        const stateLabel = alreadySent ? "SENT" : todayYmd < ms.alert_date ? `UPCOMING (${ms.alert_date})` : "PASSED";
        console.log(`    [-] ${stateLabel} | ${ev.short_name}: ${ms.title}`);
      }
    }
  }
  return triggeredCount;
}

function parseArgs(argv) {
  const args = {
    dryRun: false,
    target: null,
    timeout: 20,
    heartbeatHours: 168,
    forceSave: false,
    testAlert: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") args.dryRun = true;
    else if (a === "--force-save") args.forceSave = true;
    else if (a === "--test-alert") args.testAlert = true;
    else if (a === "--target" && argv[i + 1]) args.target = argv[++i];
    else if (a === "--timeout" && argv[i + 1]) args.timeout = Number(argv[++i]) || 20;
    else if (a === "--heartbeat-hours" && argv[i + 1]) args.heartbeatHours = Number(argv[++i]) || 168;
  }
  return args;
}

async function runTestAlerts(dryRun) {
  const ts = nowIsoUtc();
  console.log("=".repeat(76));
  console.log("Reseller Mission Control — Dual-Channel Test Alert");
  console.log("=".repeat(76));

  const brandAlert = {
    kind: "web_change",
    alert_mode: "any_post",
    timestamp: ts,
    target_id: "test-brand",
    target_name: "Headlock Studio (Test Brand Lotto Room)",
    url: "https://headlockstudio.com/content/",
    priority: "CRITICAL",
    reason: "✅ ทดสอบเชื่อมต่อห้อง Discord: Brand Lotto (ตลอดปี — DISCORD_WEBHOOK_URL)",
    new_keywords: ["抽選"],
    triggered_keywords: [],
    matched_keywords: ["抽選"],
    diff_preview: "+ [TEST] ตัวอย่างข้อความโพสต์ Lotto ใหม่จาก Headlock Studio",
    old_hash: "0000000000",
    new_hash: "1111111111",
  };

  const eventAlert = {
    kind: "milestone",
    alert_mode: "keywords_or_change",
    timestamp: ts,
    target_id: "test-event",
    target_name: "WF2027 [Winter] (Test Event & Milestones Room)",
    url: "https://wonfes.jp/specialsite/ticket/",
    priority: "HIGH",
    category: "Test Alert",
    event_date: "2026-12-18",
    reason: "✅ ทดสอบเชื่อมต่อห้อง Discord: Event & Milestones (DISCORD_EVENT_WEBHOOK_URL)",
    notes: "ทดสอบแจ้งเตือนแยกห้องสำหรับข่าวงานอีเวนต์ (wonfes.jp) และ Milestones กันลืม",
  };

  console.log("\n[1/2] Sending Brand Lotto room test...");
  await dispatchNotifications(brandAlert, dryRun);
  console.log("\n[2/2] Sending Event & Milestones room test...");
  await dispatchNotifications(eventAlert, dryRun);
  console.log("\nDone.");
  return 0;
}

function writeGitHubOutput(key, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) fs.appendFileSync(outputPath, `${key}=${value}\n`, "utf8");
}

async function runWatcher(opts) {
  const targetsCfg = loadJson(TARGETS_FILE, { meta: {}, targets: [] });
  const defaultKeywords = targetsCfg.meta?.default_keywords || [];
  let targets = targetsCfg.targets || [];

  if (opts.target) {
    targets = targets.filter((t) => t.id === opts.target);
    if (targets.length === 0) {
      console.error(`[ERROR] ไม่พบ target id '${opts.target}' ใน ${TARGETS_FILE}`);
      return 1;
    }
  }

  const statusData = loadJson(STATUS_FILE, {
    schema_version: 2,
    last_run_at: null,
    last_heartbeat_at: null,
    last_run_status: "NEVER_RUN",
    last_run_mode: "live",
    targets: {},
    sent_milestones: {},
    alert_history: [],
  });

  const runTs = nowIsoUtc();
  const modeLabel = opts.dryRun ? "dry-run" : "live";

  console.log("=".repeat(76));
  console.log(`Reseller Mission Control — Zero-Token Watcher (Node.js) | Mode: ${modeLabel.toUpperCase()}`);
  console.log(`Run Time: ${formatBangkok(runTs)}`);
  console.log("=".repeat(76));

  const prevTargets = statusData.targets || {};
  const updatedTargets = { ...prevTargets };
  const sentMilestonesMap = { ...(statusData.sent_milestones || {}) };
  const alertHistory = [...(statusData.alert_history || [])];

  let changesDetected = 0;
  let initializedCount = 0;
  let errorsCount = 0;
  let enabledCount = 0;

  for (const target of targets) {
    if (target.enabled === false) {
      console.log(`[-] SKIP (disabled): ${target.name_en} (${target.id})`);
      continue;
    }
    enabledCount += 1;

    const tid = target.id;
    const nameEn = target.name_en || tid;
    const nameJp = target.name_jp || "";
    const displayName = nameJp ? `${nameEn} (${nameJp})` : nameEn;
    const url = target.url;
    const priority = target.priority || "MEDIUM";
    const alertMode = target.alert_mode || "keywords_or_change";
    const triggerKeywords = target.trigger_keywords || [];
    const combinedKeywords = [...(target.keywords || []), ...triggerKeywords, ...defaultKeywords];

    console.log(`\n[*] Checking [${priority} | ${alertMode}] ${displayName}`);
    console.log(`    URL: ${url}`);

    const prevEntry = prevTargets[tid] || {};
    const prevHash = prevEntry.content_hash || null;
    const prevLines = Array.isArray(prevEntry.content_lines) ? prevEntry.content_lines : [];
    const prevKeywords = new Set((prevEntry.matched_keywords || []).map((k) => k.toLowerCase()));

    try {
      const { httpStatus, html } = await fetchPage(url, opts.timeout);
      const lines = cleanHtmlToLines(html, target.ignore_selectors || []);
      const joinedText = lines.join("\n");
      const newHash = computeSha256(joinedText);
      const matchedKeywords = findKeywords(joinedText, combinedKeywords);
      const newKeywords = matchedKeywords.filter((kw) => !prevKeywords.has(kw.toLowerCase()));

      let targetStatus = "OK";

      if (!prevHash) {
        targetStatus = "INITIALIZED";
        initializedCount += 1;
        console.log(`    HTTP ${httpStatus} | Lines: ${lines.length} | Cleaned Length: ${joinedText.length} chars`);
        console.log(`    SHA-256: ${newHash.slice(0, 16)}... (Baseline Initialized)`);
        console.log(`    Matched Keywords: ${matchedKeywords.length ? matchedKeywords.join(", ") : "None"}`);
      } else if (newHash !== prevHash) {
        const rawDiff = computeLineDiff(prevLines, lines);
        // Filter out trivial 1-char/punctuation-only jitter so we NEVER fire False Positives
        const isMeaningfulLine = (line) => line.replace(/[\s\p{P}\p{S}]+/gu, "").length >= 2;
        const diff = {
          added: rawDiff.added.filter(isMeaningfulLine),
          removed: rawDiff.removed.filter(isMeaningfulLine),
        };
        const hasRealTextDiff = diff.added.length > 0 || diff.removed.length > 0;

        if (!hasRealTextDiff) {
          // Hash shifted due to trivial whitespace/line reordering only — sync silently with NO alert
          targetStatus = "OK";
          console.log(`    HTTP ${httpStatus} | Lines: ${lines.length} | Cleaned Length: ${joinedText.length} chars`);
          console.log(`    SHA-256: ${newHash.slice(0, 16)}... (Trivial layout jitter only — NO alert sent)`);
        } else {
          targetStatus = "CHANGED";
          changesDetected += 1;

          const diffPreview = formatDiffSnippet(diff);
          const addedText = diff.added.join("\n");
          const triggeredInDiff = findKeywords(addedText, triggerKeywords);

          let reason = "";
          if (alertMode === "any_post") {
            reason = `📢 [เฝ้าถาวรตลอดปี] ตรวจพบโพสต์/อัปเดตใหม่บน ${nameEn}!`;
          } else if (triggeredInDiff.length > 0) {
            reason = `🔥 [TRIGGER อัปเดตแผน] พบคำสำคัญ (${triggeredInDiff.join(", ")}) ในเนื้อหาใหม่บน ${nameEn}!`;
          } else if (newKeywords.length > 0) {
            reason = `ตรวจพบการเปลี่ยนแปลงข้อความใหม่ + คีย์เวิร์ดใหม่: ${newKeywords.join(", ")}`;
          } else {
            reason = `ตรวจพบข้อความเปลี่ยนแปลงจริง (+${diff.added.length} / -${diff.removed.length} บรรทัด) บน ${nameEn}`;
          }

          console.log(`    HTTP ${httpStatus} | Lines: ${lines.length} | Cleaned Length: ${joinedText.length} chars`);
          console.log(`    [!] REAL TEXT DIFF DETECTED: ${prevHash.slice(0, 12)} -> ${newHash.slice(0, 12)} (+${diff.added.length}/-${diff.removed.length})`);
          console.log(`    Triggered Keywords in Diff: ${triggeredInDiff.length ? triggeredInDiff.join(", ") : "None"}`);
          console.log("    --- Text Diff Preview ---");
          for (const row of diffPreview.split("\n")) console.log(`    ${row}`);

          const alertRecord = {
            kind: "web_change",
            timestamp: runTs,
            target_id: tid,
            target_name: displayName,
            url,
            priority,
            alert_mode: alertMode,
            reason,
            new_keywords: newKeywords,
            triggered_keywords: triggeredInDiff,
            matched_keywords: matchedKeywords,
            diff_added: diff.added.slice(0, 15),
            diff_removed: diff.removed.slice(0, 10),
            diff_preview: diffPreview,
            old_hash: prevHash,
            new_hash: newHash,
            notified_channels: [],
          };
          alertRecord.notified_channels = await dispatchNotifications(alertRecord, opts.dryRun);
          alertHistory.unshift(alertRecord);
        }
      } else {
        console.log(`    HTTP ${httpStatus} | Lines: ${lines.length} | Cleaned Length: ${joinedText.length} chars`);
        console.log(`    SHA-256: ${newHash.slice(0, 16)}... (No Changes)`);
        console.log(`    Matched Keywords: ${matchedKeywords.length ? matchedKeywords.join(", ") : "None"}`);
      }

      updatedTargets[tid] = {
        name_en: nameEn,
        name_jp: nameJp,
        url,
        priority,
        scope: target.scope || "permanent",
        alert_mode: alertMode,
        last_checked_at: runTs,
        http_status: httpStatus,
        content_hash: newHash,
        content_length: joinedText.length,
        content_lines: lines.slice(0, MAX_STORED_LINES),
        matched_keywords: matchedKeywords,
        status: targetStatus,
        error: null,
      };
    } catch (err) {
      errorsCount += 1;
      console.error(`    [ERROR] ดึงข้อมูลไม่สำเร็จ: ${err.message}`);
      updatedTargets[tid] = {
        name_en: nameEn,
        name_jp: nameJp,
        url,
        priority,
        scope: target.scope || "permanent",
        alert_mode: alertMode,
        last_checked_at: runTs,
        http_status: null,
        content_hash: prevHash,
        content_length: prevEntry.content_length || 0,
        content_lines: prevLines,
        matched_keywords: prevEntry.matched_keywords || [],
        status: "ERROR",
        error: err.message,
      };
    }
  }

  // Check active event milestones (Ticket drop reminders, etc.)
  const milestonesTriggered = await checkMilestones(runTs, sentMilestonesMap, alertHistory, opts.dryRun);

  let overallStatus = "OK";
  if (errorsCount > 0) overallStatus = "ERROR";
  else if (changesDetected > 0 || milestonesTriggered > 0) overallStatus = "CHANGES_DETECTED";
  else if (initializedCount > 0) overallStatus = "INITIALIZED";

  const prevHeartbeatMs = statusData.last_heartbeat_at
    ? new Date(statusData.last_heartbeat_at).getTime()
    : statusData.last_run_at
      ? new Date(statusData.last_run_at).getTime()
      : 0;
  const elapsedHours = prevHeartbeatMs ? (Date.now() - prevHeartbeatMs) / (1000 * 60 * 60) : Infinity;
  const heartbeatDue = elapsedHours >= opts.heartbeatHours;

  const shouldSave =
    !opts.dryRun &&
    (opts.forceSave ||
      changesDetected > 0 ||
      milestonesTriggered > 0 ||
      initializedCount > 0 ||
      errorsCount > 0 ||
      heartbeatDue);

  const saveReason = opts.forceSave
    ? "manual/force-save"
    : changesDetected > 0
      ? "content-changed"
      : milestonesTriggered > 0
        ? "milestone-triggered"
        : initializedCount > 0
          ? "baseline-initialized"
          : errorsCount > 0
            ? "error-recorded"
            : heartbeatDue
              ? `weekly-heartbeat (>=${opts.heartbeatHours}h)`
              : "no-change";

  const newStatusData = {
    schema_version: 2,
    last_run_at: runTs,
    last_heartbeat_at: shouldSave ? runTs : statusData.last_heartbeat_at || runTs,
    last_run_status: overallStatus,
    last_run_mode: modeLabel,
    last_save_reason: saveReason,
    targets: updatedTargets,
    sent_milestones: sentMilestonesMap,
    alert_history: alertHistory.slice(0, MAX_ALERT_HISTORY),
  };

  console.log("\n" + "=".repeat(76));
  console.log(
    `Summary: status=${overallStatus} | web_changes=${changesDetected} | milestones=${milestonesTriggered} | initialized=${initializedCount} | errors=${errorsCount}`
  );
  if (opts.dryRun) {
    console.log("[DRY-RUN] ไม่ได้เขียนทับ data/bot_status.json และไม่ได้ส่ง Webhook จริง");
    writeGitHubOutput("should_commit", "false");
  } else if (shouldSave) {
    saveJson(STATUS_FILE, newStatusData);
    console.log(`[SAVED] อัปเดต ${path.relative(REPO_ROOT, STATUS_FILE)} เรียบร้อย (reason: ${saveReason})`);
    writeGitHubOutput("should_commit", "true");
  } else {
    console.log(
      `[SKIP SAVE] ไม่มีความเปลี่ยนแปลงและยังไม่ถึงรอบ Heartbeat (${elapsedHours.toFixed(1)}h / ${opts.heartbeatHours}h)`
    );
    writeGitHubOutput("should_commit", "false");
  }
  console.log("=".repeat(76));

  if (enabledCount > 0 && errorsCount === enabledCount) return 1;
  return 0;
}

const opts = parseArgs(process.argv.slice(2));
(opts.testAlert ? runTestAlerts(opts.dryRun) : runWatcher(opts))
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[FATAL]", err);
    process.exit(1);
  });
