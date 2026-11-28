# AGENTS.md — Reseller Mission Control Standing Rules

> **Mandatory Context for Every Future Chat** (Read in 1 minute before touching any code or data)  
> Repo: `HongJii/toy-mission-control` (Public • GitHub Pages PWA: `https://hongjii.github.io/toy-mission-control/`)

---

## 1. Business Model & Field Constraints
- **Model:** ทีม **2 คน** บินไปหิ้วของกลับขายหน้าร้าน **เมก้าสะพานเหล็ก** — **ห้ามแนะนำ Proxy หรือส่งชิปปิ้งญี่ปุ่น** สำหรับสินค้า Corporate ราคาไม่สูง
- **WF2027 Ticket Constraint:** ถือบัตร **Overseas 1DAY Pass Category A** (เสาร์ 13 + อาทิตย์ 14 ก.พ. 2027) เข้าฮอลล์ **หลังกลุ่ม Priority Entry เสมอ** → ห้ามจัดคิวเช้า Walk-in บูธที่สต็อกน้อยมาก (`< 10–15 ตัว`) และไม่มี Pre-Lotto
- **Luggage Constraint:** เน้น **`Box S`** (Sofubi / กล่องเล็ก) มากกว่า **`Box L`** เว้นแต่กำไรสุทธิชัดเจน `> ฿5,000/กล่อง`

---

## 2. Technical, Security & Multi-Event Rules
- **Tech Stack:** **Zero-Dependency Node.js ล้วน** (ห้ามลง npm packages / Python / CLI เพิ่มลง Drive C โดยไม่ขออนุญาตก่อน; Windows PowerShell 5.1 ใช้ `;` แทน `&&`)
- **Security (Public Repo):** **0 Secret Leak** เด็ดขาด — Discord Webhook URLs (`DISCORD_WEBHOOK_URL`, `DISCORD_EVENT_WEBHOOK_URL`) เก็บใน GitHub Repository Secrets เท่านั้น ห้ามลงไฟล์หรือ commit
- **PWA Cache Busting:** ทุกครั้งที่แก้ `web/` (`index.html`, `styles.css`, `app.js`) ต้อง bump `CACHE_VERSION` ใน `web/sw.js` (ปัจจุบัน: `reseller-mc-v9`)
- **Multi-Event Modularity:** แยกข้อมูลแต่ละงานไว้ใน `data/events/<event-id>/` และลงทะเบียนใน `data/events.json` — **ห้าม Hardcode ชื่อหรือกติกาของ WF2027 ลงใน Core Engine** เพื่อให้เพิ่มงานใหม่ (เช่น **ทริปเวียดนาม 10 ธ.ค. 2026**) ได้โดยไม่กระทบ WF2027

---

## 3. Modular Bot Boundaries (ห้ามละเมิด)
- **Bot #1 (`watcher/check_updates.mjs` + `data/watch_targets.json`):**
  - เฝ้าเฉพาะ **Brand Lotto สาย Indie/Sofubi ตลอดปี** (`Headlock Studio`) + เว็บกลาง `wonfes.jp` + `milestones.json`
  - แจ้งเตือน Discord แยก 2 ห้อง (`#lotto-alerts` / `#event-triggers`)
  - **ห้ามนำเว็บค่าย Corporate Mass Product มาใส่ใน `watch_targets.json` เด็ดขาด**
- **Bot #2 (`watcher/collect_event_feed.mjs` + `data/events/wf2027-winter/feed_sources.json`):**
  - กวาด RSS/Atom เฉพาะงาน (ปัจจุบัน 10 แหล่ง) บังคับต้องมีคีย์เวิร์ดของงาน WF2027 (**ห้ามใช้ OR กับ `raw_dealers.json` เดี่ยว ๆ**)
  - สะสมข่าวลง `event_feed.json` เพื่อแสดงบน Dashboard / แท็บ `📰 ฟีดข่าวงาน` โดย **ไม่ยิง Discord**

---

## 4. Data Hygiene & Phase 2 Math Rules
- **Confirmed vs TBD:** แยก `price_status: "confirmed"` ออกจาก `"tbd"` (`price_jpy: null`, ใช้ `est_budget_jpy`) ขาดในทุก KPI, งบคงเหลือ, กำไรคาดการณ์ และใบพิมพ์ A4 — **ห้ามนำยอด Confirmed + TBD มาบวกรวมเป็นยอดเดียว**
- **Anti-Double-Counting:** **ห้ามใช้ `Grade (S/A/B/Skip)` เป็นตัวคูณหรือ Input ในสูตร `Booth_EV` / `Route_Score` เด็ดขาด** ให้ใช้ตัวแปรดิบเท่านั้น (`price_jpy`, `est_margin_thb`, `p_win`, `qty_limit_per_person`, `box_size`, `queue_min`, `walk_min`) โดย `Grade` เป็นแค่ **Output Decision Tier** หลังคำนวณเสร็จ
- **Full Reference Specs:**
  - `intel/SYSTEM_BOUNDARIES_AND_CORPORATE_FILTER.md`
  - `intel/PHASE2_QUANT_EV_AND_EVENT_FEED_BLUEPRINT.md`
  - `intel/REGRADING_SPEC_AND_CONDITIONS.md`

---

## 5. Current Status & Upcoming Milestones
- **WF2027 Status:** **Phase 1 Frozen** (`commit 86b037b`, 4-menu UI, `web/sw.js` `reseller-mc-v9`, CI/CD 2-Job Pages Deploy ผ่าน 100%)
- **Upcoming Timeline:**
  1. **10 ธ.ค. 2026:** บินไปงานที่เวียดนาม *(เตรียมเพิ่มเป็น Event Module ใหม่ใน `data/events/`)*
  2. **15 ธ.ค. 2026:** เตรียมบัตร/เงินเยนสำหรับกดตั๋ว WF2027
  3. **18 ธ.ค. 2026 (10:00 น. ไทย):** D-Day กดตั๋ว Overseas 1DAY Category A
  4. **กลางเดือน ม.ค. 2027:** เปิด **WF2027 Phase 2** เมื่อผังฮอลล์ (Halls 1–8) และไลน์อัพสินค้าจริงออก

---

## 6. WF2027 Phase 2 Mandatory UI & Math Fixes *(Freeze ไว้ทำช่วง ม.ค. 2027)*
1. **แยก `Max Profit` vs `Expected Value (EV)`:**
   - ตัวเลขกำไรใน Phase 1 ปัจจุบัน (เช่น Medicos `+฿11,000`) คือ **Max Profit (กรณีซื้อได้ 100% ยังไม่คูณ `P_win`)**
   - เมื่อเปิด Phase 2 ต้องเปลี่ยน KPI #5 ให้แสดง **`EV คาดหวังจริง` (`Σ P_win × margin × qty`)** เป็นตัวเลขหลัก และแยก **`Max Profit (100% Win)`** เป็นบรรทัดรองเพื่อไม่ให้ตัวเลขหลอกตา
2. **บังคับกรองวัน `SAT / SUN` ในเมนู `📱 หน้างาน`:**
   - ปัจจุบันหน้า `📱 หน้างาน` แสดงบูธ `SUN ONLY` (`HxS`, `Ankoku`, `PassionTank`) ขึ้นเป็น 3 อันดับแรกในโหมด `ทุกวัน`
   - ใน Phase 2 ต้องมีปุ่มสลับ **วันเสาร์ (13 ก.พ.) / วันอาทิตย์ (14 ก.พ.)** ชัดเจนด้านบนสุด โดยโหมดวันเสาร์ต้อง **ซ่อนบูธ `SUN ONLY` อัตโนมัติ** เพื่อป้องกันความสับสนตอนวิ่งหน้างาน
