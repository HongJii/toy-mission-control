#!/usr/bin/env node
/**
 * WF2027 [Winter] Official Dealer List Fetcher (Node.js — Zero External Dependencies)
 * -----------------------------------------------------------------------------------
 * Discovers official Dealer List PDFs from https://wonfes.jp/specialsite/, parses
 * FlateDecode PDF content streams + ToUnicode CMaps using built-in node:zlib,
 * extracts all dealers with participation days (BOTH / SUN) & content codes (O/L/D/Sc/A/E),
 * saves to data/events/<event-id>/raw_dealers.json, and prints a summary + brand match report.
 */

import dns from "node:dns";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

dns.setDefaultResultOrder("ipv4first");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const WONFES_URL = "https://wonfes.jp/specialsite/";
const DEFAULT_EVENT_ID = "wf2027-winter";

// Curated watchlist patterns to cross-match Sofubi / Designer Toy / Corporate targets (supports full-width chars)
const BRAND_WATCHLIST = [
  { group: "Sofubi / Designer Toy", label: "Headlock Studio / MADE IN NAGOYA", patterns: [/headlock/i, /ヘッドロック/, /made\s*in\s*nagoya/i] },
  { group: "Sofubi / Designer Toy", label: "HxS (廣田彩玩所)", patterns: [/\bhxs\b/i, /廣田彩玩所/] },
  { group: "Sofubi / Designer Toy", label: "GYAROMI", patterns: [/gyaromi/i, /ギャロミ/] },
  { group: "Sofubi / Designer Toy", label: "暗黒エンターテイメント (Ankoku)", patterns: [/暗黒エンターテイメント/] },
  { group: "Sofubi / Designer Toy", label: "YoyoYeungStudio", patterns: [/yoyoyeung/i] },
  { group: "Sofubi / Designer Toy", label: "UNBOX INDUSTRIES", patterns: [/unbox/i] },
  { group: "Sofubi / Designer Toy", label: "One up. (Ｏｎｅ ｕｐ．)", patterns: [/one\s*up/i, /Ｏｎｅ\s*ｕｐ/i, /ワンアップ/] },
  { group: "Sofubi / Designer Toy", label: "日ノ元重工 (HAKURO / Denshitako)", patterns: [/日ノ元重工/, /hakuro/i] },
  { group: "Sofubi / Designer Toy", label: "チヨコ (Chiyoko)", patterns: [/チヨコ/, /chiyoko/i] },
  { group: "Sofubi / Designer Toy", label: "KAIJU SMUGGLER / 墓場の画廊", patterns: [/墓場の画廊/, /kaiju\s*smuggler/i] },
  { group: "Sofubi / Designer Toy", label: "ENKA VINYL", patterns: [/enka\s*vinyl/i] },
  { group: "Sofubi / Designer Toy", label: "PassionTank", patterns: [/passiontank/i] },
  { group: "Sofubi / Designer Toy", label: "MOGWork's / Black Seed / ヒカリトイズ", patterns: [/mogwork/i, /black\s*seed/i, /ヒカリトイズ/] },
  { group: "Sofubi / Designer Toy", label: "Sunguts / MAX TOY / AMAKUMA / ART JUNKIE", patterns: [/サンガッツ/, /max\s*toy/i, /amakuma/i, /art\s*junkie/i] },
  { group: "Sofubi / Designer Toy", label: "Grape Brain / INSTINCTOY / Kagemaru / T9G", patterns: [/grape\s*brain/i, /グレープブレイン/, /instinctoy/i, /kagemaru/i, /カゲマル/, /\bt9g\b/i] },
  { group: "Corporate", label: "WONDERFUL HOBBY (GSC / Max Factory)", patterns: [/wonderful\s*hobby/i, /グッドスマイル/, /マックスファクトリー/] },
  { group: "Corporate", label: "TAMASHII NATIONS", patterns: [/tamashii\s*nations/i] },
  { group: "Corporate", label: "X-PLUS / CCPJAPAN", patterns: [/x-plus/i, /ccpjapan/i] },
  { group: "Corporate", label: "Medicos / Kaiyodo / Storm Collectibles", patterns: [/メディコス/, /海洋堂/, /storm\s*collectibles/i] },
  { group: "Corporate", label: "APEX-TOYS / BLOKEES / YOLOPARK", patterns: [/apex-toys/i, /blokees/i, /yolopark/i] },
];

function getBuffer(url, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    const encoded = url.includes("%") ? url : encodeURI(url);
    const req = https.get(
      encoded,
      {
        family: 4,
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "ja,en;q=0.9",
        },
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && maxRedirects > 0) {
          res.resume();
          const next = new URL(res.headers.location, encoded).toString();
          return getBuffer(next, maxRedirects - 1).then(resolve, reject);
        }
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks) }));
      }
    );
    req.setTimeout(30000, () => req.destroy(new Error(`Timeout fetching ${url}`)));
    req.on("error", reject);
  });
}

/**
 * Minimal pure-Node PDF object/CMap/text extractor tailored for Adobe/InDesign Japanese PDFs.
 */
function parsePdfObjects(buf) {
  const latin = buf.toString("latin1");
  const objects = new Map();
  const objRegex = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = objRegex.exec(latin)) !== null) {
    const objNum = Number(m[1]);
    const body = m[3];
    const streamMatch = body.match(/stream(?:\r\n|\n|\r)([\s\S]*?)endstream/);
    let dict = body;
    let streamData = null;
    if (streamMatch) {
      dict = body.slice(0, streamMatch.index);
      let raw = Buffer.from(streamMatch[1], "latin1");
      while (raw.length > 0 && (raw[raw.length - 1] === 10 || raw[raw.length - 1] === 13)) {
        raw = raw.subarray(0, raw.length - 1);
      }
      if (/\/FlateDecode\b/.test(dict)) {
        try {
          streamData = zlib.inflateSync(raw);
        } catch {
          try {
            streamData = zlib.inflateRawSync(raw);
          } catch {
            streamData = raw;
          }
        }
      } else {
        streamData = raw;
      }
    }
    objects.set(objNum, { dict, streamData });
  }
  return objects;
}

function hexToUtf16String(hex) {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length === 0) return "";
  if (clean.length <= 4) {
    return String.fromCodePoint(parseInt(clean, 16));
  }
  let out = "";
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    if (chunk.length === 4) {
      out += String.fromCharCode(parseInt(chunk, 16));
    }
  }
  return out;
}

function parseToUnicodeCmap(cmapText) {
  const map = new Map();

  // beginbfchar ... endbfchar
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(pair[1].toUpperCase(), hexToUtf16String(pair[2]));
    }
  }

  // beginbfrange ... endbfrange
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const lines = block[1].split(/\r?\n/);
    for (const line of lines) {
      const mArr = line.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/);
      if (mArr) {
        const start = parseInt(mArr[1], 16);
        const padLen = mArr[1].length;
        const targets = [...mArr[3].matchAll(/<([0-9A-Fa-f]+)>/g)].map((x) => x[1]);
        for (let i = 0; i < targets.length; i++) {
          const code = (start + i).toString(16).toUpperCase().padStart(padLen, "0");
          map.set(code, hexToUtf16String(targets[i]));
        }
        continue;
      }
      const mRange = line.match(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/);
      if (mRange) {
        const start = parseInt(mRange[1], 16);
        const end = parseInt(mRange[2], 16);
        const padLen = mRange[1].length;
        let dst = parseInt(mRange[3], 16);
        for (let code = start; code <= end; code++, dst++) {
          const key = code.toString(16).toUpperCase().padStart(padLen, "0");
          map.set(key, String.fromCodePoint(dst));
        }
      }
    }
  }

  return map;
}

function decodeHexWithCmap(hexStr, cmap) {
  const clean = hexStr.replace(/\s+/g, "").toUpperCase();
  if (!cmap || cmap.size === 0) {
    // Fallback ASCII/Latin1
    let s = "";
    for (let i = 0; i < clean.length; i += 2) {
      s += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
    }
    return s;
  }
  let out = "";
  // Try 4-hex (2-byte CID) first, fallback to 2-hex
  for (let i = 0; i < clean.length; ) {
    if (i + 4 <= clean.length) {
      const key4 = clean.slice(i, i + 4);
      if (cmap.has(key4)) {
        out += cmap.get(key4);
        i += 4;
        continue;
      }
    }
    if (i + 2 <= clean.length) {
      const key2 = clean.slice(i, i + 2);
      if (cmap.has(key2)) {
        out += cmap.get(key2);
        i += 2;
        continue;
      }
    }
    // Unmapped 2-byte glyph (often space or symbol)
    if (i + 4 <= clean.length) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      if (code === 1) out += " ";
      i += 4;
    } else {
      i += 2;
    }
  }
  return out;
}

function decodeLiteralString(lit) {
  return lit
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractPositionedItemsFromStream(contentStr, fontCmaps) {
  const items = [];
  const btRegex = /BT\b([\s\S]*?)\bET/g;
  // Font state in PDF persists across BT..ET blocks on the same page!
  let curFont = null;
  let btIdx = 0;
  let bt;
  while ((bt = btRegex.exec(contentStr)) !== null) {
    const block = bt[1];
    let curScaleX = 1;
    let curScaleY = 1;
    let curX = 0;
    let curY = 0;
    let blockCol = null;
    const myBtIdx = btIdx++;

    // Tokenize operators within BT..ET
    // Capture groups:
    //  1: fontName (Tf)
    //  2..7: a b c d e f (Tm)
    //  8..9: tx ty (Td/TD)
    //  10: ActualText hex (BDC..EMC)
    //  11: TJ array contents
    //  12: hex Tj contents
    //  13: literal Tj contents
    const opRegex =
      /\/([A-Za-z0-9_+-]+)\s+[\d.+-]+\s+Tf|([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+Tm|([\d.+-]+)\s+([\d.+-]+)\s+T[dD]|\/Span\s*<<\s*\/ActualText\s*<([0-9A-Fa-f]+)>\s*>>\s*BDC[\s\S]*?EMC|\[([\s\S]*?)\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj/g;

    let m;
    while ((m = opRegex.exec(block)) !== null) {
      if (m[1]) {
        curFont = m[1];
      } else if (m[2] !== undefined) {
        curScaleX = parseFloat(m[2]) || 1;
        curScaleY = parseFloat(m[5]) || 1;
        curX = parseFloat(m[6]) || 0;
        curY = parseFloat(m[7]) || 0;
        if (blockCol === null) {
          blockCol = curX < 180 ? 0 : curX < 360 ? 1 : 2;
        }
      } else if (m[8] !== undefined) {
        const tx = parseFloat(m[8]) || 0;
        const ty = parseFloat(m[9]) || 0;
        curX += tx * curScaleX;
        curY += ty * curScaleY;
      } else if (m[10] !== undefined) {
        // ActualText span (usually UTF-16BE with BOM FEFF)
        let hex = m[10].toUpperCase();
        if (hex.startsWith("FEFF")) hex = hex.slice(4);
        const text = hexToUtf16String(hex);
        if (text) items.push({ x: curX, y: curY, col: blockCol ?? 0, bt: myBtIdx, font: curFont, text });
      } else if (m[11] !== undefined) {
        const cmap = fontCmaps.get(curFont);
        let text = "";
        let fragX = curX;
        for (const part of m[11].matchAll(/<([0-9A-Fa-f\s]+)>|\(((?:\\.|[^\\)])*)\)|(-?[\d.]+)/g)) {
          if (part[1] !== undefined) {
            text += decodeHexWithCmap(part[1], cmap);
          } else if (part[2] !== undefined) {
            text += decodeLiteralString(part[2]);
          } else if (part[3] !== undefined) {
            // Large negative kerning inside TJ indicates jump to content-code column on the right
            const kern = parseFloat(part[3]);
            if (kern < -1500 && text.trim()) {
              items.push({ x: fragX, y: curY, col: blockCol ?? 0, bt: myBtIdx, font: curFont, text });
              text = "";
              fragX += (-kern / 1000) * Math.abs(curScaleX);
            } else if (kern < -200 && text && !text.endsWith(" ")) {
              text += " ";
            }
          }
        }
        if (text) items.push({ x: fragX, y: curY, col: blockCol ?? 0, bt: myBtIdx, font: curFont, text });
      } else if (m[12] !== undefined) {
        const cmap = fontCmaps.get(curFont);
        const text = decodeHexWithCmap(m[12], cmap);
        if (text) items.push({ x: curX, y: curY, col: blockCol ?? 0, bt: myBtIdx, font: curFont, text });
      } else if (m[13] !== undefined) {
        const text = decodeLiteralString(m[13]);
        if (text) items.push({ x: curX, y: curY, col: blockCol ?? 0, bt: myBtIdx, font: curFont, text });
      }
    }
  }
  return items;
}

function buildFontCmaps(objects) {
  const fontObjToCmap = new Map();
  for (const [objNum, obj] of objects.entries()) {
    const tuMatch = obj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (tuMatch) {
      const tuObj = objects.get(Number(tuMatch[1]));
      if (tuObj && tuObj.streamData) {
        fontObjToCmap.set(objNum, parseToUnicodeCmap(tuObj.streamData.toString("latin1")));
      }
    }
  }

  // Map resource names like C0_0, C2_0 -> CMap across pages/xobjects
  const nameToCmap = new Map();
  for (const [, obj] of objects.entries()) {
    const fontDictMatch = obj.dict.match(/\/Font\s*<<([\s\S]*?)>>/);
    if (fontDictMatch) {
      for (const fm of fontDictMatch[1].matchAll(/\/([A-Za-z0-9_+-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const fname = fm[1];
        const fobj = Number(fm[2]);
        if (fontObjToCmap.has(fobj)) {
          nameToCmap.set(fname, fontObjToCmap.get(fobj));
        }
      }
    }
  }
  return { fontObjToCmap, nameToCmap };
}

function getPageObjects(objects) {
  const pages = [];
  for (const [objNum, obj] of objects.entries()) {
    if (/\/Type\s*\/Page\b/.test(obj.dict) && !/\/Type\s*\/Pages\b/.test(obj.dict)) {
      pages.push({ objNum, obj });
    }
  }
  return pages;
}

function getPageFontCmaps(pageObj, objects, fontObjToCmap, fallbackMap) {
  const map = new Map(fallbackMap);
  let resDict = pageObj.dict;
  const resRef = pageObj.dict.match(/\/Resources\s+(\d+)\s+\d+\s+R/);
  if (resRef) {
    const ro = objects.get(Number(resRef[1]));
    if (ro) resDict = ro.dict;
  }
  const fontRef = resDict.match(/\/Font\s+(\d+)\s+\d+\s+R/);
  let fontStr = "";
  if (fontRef) {
    const fo = objects.get(Number(fontRef[1]));
    if (fo) fontStr = fo.dict;
  } else {
    const inline = resDict.match(/\/Font\s*<<([\s\S]*?)>>/);
    if (inline) fontStr = inline[1];
  }
  for (const fm of fontStr.matchAll(/\/([A-Za-z0-9_+-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const fobj = Number(fm[2]);
    if (fontObjToCmap.has(fobj)) {
      map.set(fm[1], fontObjToCmap.get(fobj));
    }
  }
  return map;
}

function getPageContentStreams(pageObj, objects) {
  const streams = [];
  const arrMatch = pageObj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
  if (arrMatch) {
    for (const r of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
      const o = objects.get(Number(r[1]));
      if (o && o.streamData) streams.push(o.streamData.toString("latin1"));
    }
    return streams;
  }
  const singleMatch = pageObj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
  if (singleMatch) {
    const o = objects.get(Number(singleMatch[1]));
    if (o && o.streamData) streams.push(o.streamData.toString("latin1"));
  }
  return streams;
}

const CONTENT_CODE_RE = /^(?:O|L|D|Sc|So|A|E|T)(?:[・･\/,\s]+(?:O|L|D|Sc|So|A|E|T))*[・･]?$/;
const INDEX_HEADER_RE = /^(?:[あ-んア-ンA-Z0-9０-９]{1,2}|その他|記号|数字|英字|・?[あ-んア-ンA-Z])$/;

function parseContentCodes(str) {
  if (!str) return [];
  const cleaned = str.replace(/[・･\s]+$/, "").trim();
  if (!CONTENT_CODE_RE.test(cleaned)) return [];
  return [...new Set(cleaned.split(/[・･\/,\s]+/).filter(Boolean))];
}

function isBoilerplateLine(text) {
  return (
    !text ||
    /^ワンダーフェスティバル\s*2027/.test(text) ||
    /^出展内容/.test(text) ||
    /^【出展内容】/.test(text) ||
    /^※/.test(text) ||
    /ディーラーリスト/.test(text) ||
    /一般両日|一般日曜|企業出展|両日出展|日曜のみ/.test(text) ||
    /^\d+\s*\/\s*\d+$/.test(text) ||
    /^-\s*\d+\s*-$/.test(text) ||
    /^\d{1,3}$/.test(text)
  );
}

/**
 * Extracts dealer rows from a WonFes 3-column Dealer List PDF.
 */
function extractDealersFromPdf(buf, { type, day }) {
  const objects = parsePdfObjects(buf);
  const { fontObjToCmap, nameToCmap } = buildFontCmaps(objects);
  const pages = getPageObjects(objects);
  const dealers = [];

  for (let pIdx = 0; pIdx < pages.length; pIdx++) {
    const { obj } = pages[pIdx];
    const pageCmaps = getPageFontCmaps(obj, objects, fontObjToCmap, nameToCmap);
    const streams = getPageContentStreams(obj, objects);

    const allItems = [];
    for (const s of streams) {
      allItems.push(...extractPositionedItemsFromStream(s, pageCmaps));
    }

    // Ignore header/footer areas (y > 762 or y < 30) and keep each BT block strictly in its own column
    const cols = [[], [], []];
    for (const it of allItems) {
      if (it.y > 762 || it.y < 30) continue;
      cols[it.col ?? 0].push(it);
    }

    let currentIndexGroup = "";
    for (let c = 0; c < 3; c++) {
      // Group fragments within same visual row (within 3pt of y)
      const colItems = cols[c].sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const it of colItems) {
        const last = rows[rows.length - 1];
        if (last && Math.abs(last.y - it.y) <= 3.0) {
          last.parts.push(it);
        } else {
          rows.push({ y: it.y, parts: [it] });
        }
      }

      for (const row of rows) {
        row.parts.sort((a, b) => a.x - b.x);
        const colBaseX = c === 0 ? 36 : c === 1 ? 214 : 390;
        const leftParts = [];
        const rightParts = [];
        for (const pt of row.parts) {
          const t = pt.text.replace(/\s+/g, " ").trim();
          if (!t) continue;
          if (pt.x - colBaseX >= 95 && CONTENT_CODE_RE.test(t)) {
            rightParts.push(t);
          } else {
            leftParts.push(t);
          }
        }

        let name = leftParts.join(" ").replace(/\s+/g, " ").trim();
        let codes = parseContentCodes(rightParts.join(" "));

        // Sometimes content code sits at the end of leftParts (e.g. "FooBar O・L・So")
        if (codes.length === 0) {
          const tailMatch = name.match(/\s+((?:O|L|D|Sc|So|A|E|T)(?:[・･\s]+(?:O|L|D|Sc|So|A|E|T))*)[・･]?$/);
          if (tailMatch) {
            codes = parseContentCodes(tailMatch[1]);
            name = name.slice(0, tailMatch.index).trim();
          }
        }

        // Clean stray leading bullets used on index header bars (e.g. "・あ", "・か")
        const strippedHeader = name.replace(/^[・･\s]+/, "").trim();
        if (!name || isBoilerplateLine(name)) continue;

        if (codes.length === 0 && (INDEX_HEADER_RE.test(strippedHeader) || /^[・･]\s*[あ-んア-ンA-Z]$/.test(name))) {
          currentIndexGroup = strippedHeader;
          continue;
        }

        // Skip single stray punctuation
        if (/^[・･\-_=.\s]+$/.test(name)) continue;

        dealers.push({
          name,
          type,
          day,
          content_codes: codes,
          index_group: currentIndexGroup || null,
          page: pIdx + 1,
        });
      }
    }
  }

  return dealers;
}

function matchWatchlist(dealers) {
  const results = [];
  for (const item of BRAND_WATCHLIST) {
    const matches = dealers.filter((d) => item.patterns.some((re) => re.test(d.name)));
    if (matches.length > 0) {
      results.push({
        group: item.group,
        label: item.label,
        count: matches.length,
        matches: matches.slice(0, 12).map((m) => ({
          name: m.name,
          type: m.type,
          day: m.day,
          content_codes: m.content_codes,
        })),
      });
    }
  }
  return results;
}

async function main() {
  const eventId = process.argv[2] || DEFAULT_EVENT_ID;
  const outPath = path.join(REPO_ROOT, "data", "events", eventId, "raw_dealers.json");

  console.log("=".repeat(72));
  console.log(`WF2027 Official Dealer List Fetcher (Zero-Dependency Node.js)`);
  console.log(`Source: ${WONFES_URL}`);
  console.log("=".repeat(72));

  const mainRes = await getBuffer(WONFES_URL);
  if (mainRes.status !== 200) {
    throw new Error(`Failed to load ${WONFES_URL}: HTTP ${mainRes.status}`);
  }
  const html = mainRes.buf.toString("utf8");
  const pdfUrls = [...new Set([...html.matchAll(/href=["']([^"']+\.pdf)["']/gi)].map((m) => m[1]))];

  const bothUrl = pdfUrls.find((u) => u.includes("一般両日参加"));
  const sunUrl = pdfUrls.find((u) => u.includes("一般日曜のみ参加"));
  const corpUrl = pdfUrls.find((u) => u.includes("企業"));
  const allUrl = pdfUrls.find((u) => !u.includes("一般両日参加") && !u.includes("一般日曜のみ参加") && !u.includes("企業"));

  console.log("Discovered Official PDFs:");
  console.log("  - General BOTH days:", bothUrl || "NOT FOUND");
  console.log("  - General SUN only :", sunUrl || "NOT FOUND");
  console.log("  - Corporate        :", corpUrl || "NOT FOUND");
  console.log("  - Full Combined    :", allUrl || "NOT FOUND");

  const datasets = [
    { label: "General (BOTH days)", url: bothUrl, type: "general", day: "BOTH" },
    { label: "General (SUN only)", url: sunUrl, type: "general", day: "SUN" },
    { label: "Corporate (BOTH days)", url: corpUrl, type: "corporate", day: "BOTH" },
  ];

  const allDealers = [];
  const counts = {
    general_both: 0,
    general_sun: 0,
    corporate: 0,
    total: 0,
  };

  for (const ds of datasets) {
    if (!ds.url) continue;
    process.stdout.write(`\n[*] Downloading & parsing ${ds.label}... `);
    const { status, buf } = await getBuffer(ds.url);
    if (status !== 200) throw new Error(`HTTP ${status} for ${ds.url}`);
    const parsed = extractDealersFromPdf(buf, { type: ds.type, day: ds.day });
    console.log(`OK (${(buf.length / 1024).toFixed(0)} KB -> ${parsed.length} dealers)`);
    allDealers.push(...parsed);

    if (ds.type === "corporate") counts.corporate = parsed.length;
    else if (ds.day === "BOTH") counts.general_both = parsed.length;
    else if (ds.day === "SUN") counts.general_sun = parsed.length;
  }

  counts.total = allDealers.length;

  // Content code distribution
  const codeStats = {};
  for (const d of allDealers) {
    for (const c of d.content_codes) {
      codeStats[c] = (codeStats[c] || 0) + 1;
    }
  }

  const matchedBrands = matchWatchlist(allDealers);

  const output = {
    meta: {
      event_id: eventId,
      event_name: "Wonder Festival 2027 [Winter]",
      fetched_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
      source_page: WONFES_URL,
      source_pdfs: {
        all: allUrl || null,
        general_both: bothUrl || null,
        general_sun: sunUrl || null,
        corporate: corpUrl || null,
      },
      content_code_legend: {
        O: "オリジナル (Original / Designer Toy)",
        L: "版権もの (Licensed / Garage Kit)",
        So: "ソフビ (Sofubi)",
        D: "ドール (Doll)",
        Sc: "スケール (Scale Model)",
        T: "ツール・マテリアル (Tools / Materials)",
        A: "成人向け (Adult)",
        E: "その他 (Other)",
      },
      counts,
      content_code_counts: codeStats,
    },
    matched_watchlist: matchedBrands,
    dealers: allDealers,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(output, null, 2) + "\n", "utf8");

  console.log("\n" + "=".repeat(72));
  console.log("DEALER LIST SUMMARY");
  console.log(`  General BOTH days (13-14 Feb): ${counts.general_both}`);
  console.log(`  General SUN only  (14 Feb)   : ${counts.general_sun}`);
  console.log(`  Corporate Booths             : ${counts.corporate}`);
  console.log(`  TOTAL DEALERS EXTRACTED      : ${counts.total}`);
  console.log(`  Content Codes                :`, codeStats);
  console.log(`  Saved to                     : ${path.relative(REPO_ROOT, outPath)}`);
  console.log("\nPRELIMINARY WATCHLIST MATCHES:");
  for (const mb of matchedBrands) {
    const sample = mb.matches
      .slice(0, 5)
      .map((m) => `${m.name} [${m.type === "corporate" ? "CORP" : m.day}${m.content_codes.length ? ":" + m.content_codes.join("/") : ""}]`)
      .join(" | ");
    console.log(`  - [${mb.group}] ${mb.label} (${mb.count}): ${sample}`);
  }
  console.log("=".repeat(72));
}

main().catch((err) => {
  console.error("[ERROR]", err);
  process.exit(1);
});
