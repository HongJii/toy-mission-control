#!/usr/bin/env node
/**
 * Export WF2027 Official Corporate (71) & Sofubi (209) dealer lists to compact Markdown files.
 * Zero external dependencies — reads from data/events/<event-id>/raw_dealers.json.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const eventId = process.argv[2] || "wf2027-winter";
const inputPath = path.join(REPO_ROOT, "data", "events", eventId, "raw_dealers.json");
const exportDir = path.join(REPO_ROOT, "exports");

const raw = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const dealers = raw.dealers || [];
const fetchedAt = raw.meta?.fetched_at || "";

const sortByName = (a, b) => a.name.localeCompare(b.name, "ja", { sensitivity: "base" });
const formatRow = (d) =>
  d.content_codes && d.content_codes.length > 0
    ? `- ${d.name} [${d.content_codes.join("/")}]`
    : `- ${d.name}`;

// 1. Corporate booths (71)
const corp = dealers.filter((d) => d.type === "corporate").sort(sortByName);
const corpMd = [
  `# WF2027 [Winter] Corporate Booths (${corp.length} ราย)`,
  `> แหล่งข้อมูล: \`data/events/${eventId}/raw_dealers.json\` (ดึงข้อมูลเมื่อ ${fetchedAt})`,
  `> รหัสแท็ก: O=Original, L=Licensed, So=Sofubi, D=Doll, Sc=Scale, T=Tools, A=Adult, E=Other`,
  ``,
  ...corp.map(formatRow),
  ``,
].join("\n");

// 2. Sofubi (So) dealers (209), split into SUN ONLY and BOTH
const sofubi = dealers.filter((d) => Array.isArray(d.content_codes) && d.content_codes.includes("So"));
const sofubiSun = sofubi.filter((d) => d.day === "SUN").sort(sortByName);
const sofubiBoth = sofubi.filter((d) => d.day !== "SUN").sort(sortByName);

const sofubiMd = [
  `# WF2027 [Winter] Sofubi Dealers — Tag \`So\` (${sofubi.length} ราย)`,
  `> แหล่งข้อมูล: \`data/events/${eventId}/raw_dealers.json\` (ดึงข้อมูลเมื่อ ${fetchedAt})`,
  `> แยกตามวันออกบูธ: เฉพาะวันอาทิตย์ ${sofubiSun.length} ราย | ออกทั้ง 2 วัน ${sofubiBoth.length} ราย`,
  ``,
  `## ออกเฉพาะวันอาทิตย์ (SUN ONLY — ${sofubiSun.length} ราย)`,
  ...sofubiSun.map(formatRow),
  ``,
  `## ออกทั้ง 2 วัน (BOTH — ${sofubiBoth.length} ราย)`,
  ...sofubiBoth.map(formatRow),
  ``,
].join("\n");

fs.mkdirSync(exportDir, { recursive: true });
const corpOut = path.join(exportDir, "wf2027_corp_71.md");
const sofubiOut = path.join(exportDir, "wf2027_sofubi_209.md");

fs.writeFileSync(corpOut, corpMd, "utf8");
fs.writeFileSync(sofubiOut, sofubiMd, "utf8");

console.log(`Exported: ${path.relative(REPO_ROOT, corpOut)} (${corp.length} corporate booths)`);
console.log(
  `Exported: ${path.relative(REPO_ROOT, sofubiOut)} (${sofubi.length} sofubi dealers: SUN=${sofubiSun.length}, BOTH=${sofubiBoth.length})`
);
