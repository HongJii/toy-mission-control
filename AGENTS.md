# AGENTS.md — Reseller Mission Control Standing Rules

> **Mandatory Context for Every Future Chat** (Read in 1 minute before touching any code or data)  
> Repo: `HongJii/toy-mission-control` (Public • GitHub Pages PWA: `https://hongjii.github.io/toy-mission-control/`)

---

## 1. Business Model & Field Constraints
- **Model:** ทีม **2 คน** บินไปหิ้วของกลับขายหน้าร้าน **เมก้าสะพานเหล็ก** — **ห้ามแนะนำ Proxy หรือส่งชิปปิ้งญี่ปุ่น** สำหรับสินค้า Corporate ราคาไม่สูง
- **WF2027 Ticket Constraint:** ถือบัตร **Overseas 1DAY Pass Category A** (เสาร์ 13 + อาทิตย์ 14 ก.พ. 2027) เข้าฮอลล์ **หลังกลุ่ม Priority Entry เสมอ** → ห้ามจัดคิวเช้า Walk-in บูธที่สต็อกน้อยมาก (`< 10–15 ตัว`) และไม่มี Pre-Lotto
- **Luggage Constraint:** เน้น **`Box S`** (Sofubi / กล่องเล็ก) มากกว่า **`Box L`** เว้นแต่กำไรสุทธิชัดเจน `> ฿5,000/กล่อง`
- **Mobile-Only After Departure:** ผู้ใช้ **ไม่พกคอมพิวเตอร์** ไปหน้างานทุกทริป (บิน 10 ธ.ค. = ใช้ AntiGravity ไม่ได้แล้วจนกว่าจะกลับ) ดังนั้นทุกฟิลด์ที่อาจประกาศโค้งสุดท้าย (ราคาจริง, สถานะ `Confirmed/TBD`, วิธีซื้อ `FCFS/Lotto`, เวลา `lotto_cutoff`, เลขบูธ) ต้องแก้ไขได้เองผ่านจอมือถือและบันทึกค้างไว้ในเครื่อง (`localStorage`) ได้ 100%

---

## 2. Technical, Security & Multi-Event Rules
- **Tech Stack:** **Zero-Dependency Node.js ล้วน** (ห้ามลง npm packages / Python / CLI เพิ่มลง Drive C โดยไม่ขออนุญาตก่อน; Windows PowerShell 5.1 ใช้ `;` แทน `&&`)
- **Security (Public Repo):** **0 Secret Leak** เด็ดขาด — Discord Webhook URLs (`DISCORD_WEBHOOK_URL`, `DISCORD_EVENT_WEBHOOK_URL`) เก็บใน GitHub Repository Secrets เท่านั้น ห้ามลงไฟล์หรือ commit
- **PWA Cache Busting:** ทุกครั้งที่แก้ `web/` (`index.html`, `styles.css`, `app.js`) ต้อง bump `CACHE_VERSION` ใน `web/sw.js` (ปัจจุบัน: `reseller-mc-v14` — **Pragmatic Freeze: แก้ได้เฉพาะฟีเจอร์/ข้อมูลที่จำเป็นและคุ้มค่าต่อการตัดสินใจจริง พร้อมผ่าน `verify_system.mjs` และตรวจหน้าเว็บจริงหลัง Deploy ทุกครั้ง**)
- **Multi-Event Modularity:** แยกข้อมูลแต่ละงานไว้ใน `data/events/<event-id>/` และลงทะเบียนใน `data/events.json` — **ห้าม Hardcode ชื่อหรือกติกาของ WF2027 ลงใน Core Engine** เพื่อให้เพิ่มงานใหม่ (เช่น **ทริปเวียดนาม 10 ธ.ค. 2026**) ได้โดยไม่กระทบ WF2027

---

## 3. Modular Bot Boundaries (ห้ามละเมิด)
- **Bot #1 (`watcher/check_updates.mjs` + `data/watch_targets.json`):**
  - เฝ้าเฉพาะ **Brand Lotto สาย Indie/Sofubi ตลอดปี** (`Headlock Studio`) + เว็บกลาง `wonfes.jp` + `milestones.json`
  - แจ้งเตือน Discord แยก 2 ห้อง (`#lotto-alerts` / `#event-triggers`)
  - **ห้ามนำเว็บค่าย Corporate Mass Product มาใส่ใน `watch_targets.json` เด็ดขาด**
- **Bot #2 (`watcher/collect_event_feed.mjs` + `data/events/wf2027-winter/feed_sources.json`):**
  - กวาด RSS/Atom เฉพาะงาน (ปัจจุบัน 10 แหล่ง) บังคับต้องมีคีย์เวิร์ดของงาน WF2027 (**ห้ามใช้ OR กับ `raw_dealers.json` เดี่ยว ๆ**)
  - สะสมข่าวลง `event_feed.json` เพื่อแสดงบน Dashboard / แท็บ `📰 ฟีดข่าวงาน` และ **ยิง Discord Digest เฉพาะห้อง `#event-triggers` (ไม่เกิน 1 ข้อความ/รอบ) เฉพาะเมื่อมีข่าวงานใหม่ที่ตรงกับ Watchlist เกรด `S` หรือ `A` เท่านั้น** (ข่าวทั่วไป/เกรด B/Skip ไม่ยิง Discord)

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
- **System Status:** **Pragmatic Freeze (Value-First) at `v14`** (`web/sw.js` `reseller-mc-v14`, Collapsible Upcoming Events & RADAR Dropdown + SW Auto-Reload + Global Dashboard Aggregation + Automated CI Gate `verify_system.mjs` + Discord Deploy Failure Alert + Multi-Currency + Wristband Playbook + Mobile Quick Edit + 2-Phone Plan Sync `TMC1:`) — ชะลอเฉพาะงานรื้อโครงสร้างใหญ่ แต่ **อนุญาตให้เพิ่มฟีเจอร์เล็ก-กลางที่มีมูลค่าสูงต่อการตัดสินใจก่อนบินได้ทันที** (ต้อง bump `CACHE_VERSION` + ผ่าน `verify_system.mjs` + ตรวจ Browser QA จริงหลัง Deploy)
  - `wf2027-winter`: **Phase 1 Frozen** (`86b037b` / ข้อมูลไม่ถูกแตะต้อง)
  - `vietsofvi-2026`: **COMMITTED** (`data/events/vietsofvi-2026/` Manual JSON 15 บูธ — ระหว่างนี้อัปเดตเฉพาะข้อมูลราคา/กติกาลง `booths.json` หรือแก้ด่วนบนมือถือ + ซิงก์ `TMC1:` เท่านั้น)
- **Upcoming Timeline:**
  1. **10–12 ธ.ค. 2026:** บินและลุยหน้างานจริง **VIETSOFVI FESTIVAL 2026** (ทดสอบ `v12` หน้างานจริง + ทำ Post-Mortem 13 ธ.ค.)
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

---

## 7. Brand-First Expansion, Event Lifecycle & Discovery Trigger
- **หลักคิดหลัก (Brand-First, Event-Second):** แบรนด์เป้าหมาย (**Master Anchor Brands**) คือตัวกำหนดการตัดสินใจ ไม่ใช่ตัวงาน — งานที่บินไปคืองานที่มี Anchor Brand ไปออก ส่วนบูธเกรด A/B อื่น ๆ ในงานคือ **"ของแถม (Trip ROI Multiplier)"** ที่เก็บพ่วงเพื่อเพิ่มกำไรรวมของทริป
- **เงื่อนไขเพิ่มแบรนด์เข้า Master Anchor List / Bot #1 (`watch_targets.json`):**
  - รองรับทั้ง **การประกาศออกงาน** และ **Online Direct Drop / Global Lotto ที่ค่ายส่งตรงมาไทย** *(ข้อยกเว้นของกฎห้ามใช้ Proxy: ห้ามใช้ Proxy เฉพาะของ Corporate Mass Product กำไรต่ำ แต่ **สนับสนุน Direct Online Shipping จากค่าย Indie/Sofubi กำไรสูง** เพราะไม่มีต้นทุนค่าบิน)*
  - เกณฑ์คัดเข้า: กำไรสุทธิหลังหักค่าส่งคุ้มค่า (`≥ ฿3,000–5,000+/ตัว`), สภาพคล่องสูงในไทย, มีหน้าเว็บสาธารณะที่สแกนได้โดยไม่ติด Login, และคุมเพดานไม่เกิน **8–10 แบรนด์** เพื่อกัน Alert Fatigue
- **Discovery Trigger (Relation: `Anchor Brands ∩ Global News Hubs` — Backlog หลังกลับจากเวียดนาม 12 ธ.ค.):**
  - ระบบต้องไม่รอผู้ใช้ป้อนชื่องานเองฝ่ายเดียว — หลังจบทริปเวียดนามให้เพิ่มกลไก **Global Discovery Radar** โดยนำฟีดเว็บข่าวกลางสาย Sofubi/Art Toy (เช่น `Sofvi.tokyo`, `Hakaba no Garou` และสื่อกลางสากลที่มี RSS) มาจับคู่กับ **Master Anchor List (5–10 ค่ายท็อปเท่านั้น — ห้ามจับคู่กับ 2,422 ดีลเลอร์)**
  - หากพบข่าวที่กล่าวถึง Anchor Brand (ไม่ว่าจะงานใหม่ที่ไม่เคยรู้จัก, Pop-up, หรือ Online Drop) → ยิง Discord แจ้งเตือนทันที เพื่อให้ผู้ใช้ตัดสินใจว่าจะลงสุ่มออนไลน์ หรือยกระดับงานนั้นเข้าสู่ระบบ
- **Event Lifecycle (`RADAR` vs `COMMITTED`):**
  - **`RADAR` (เล็งไว้):** งานที่รู้ข่าวจาก Discovery Trigger หรือรอดู Lineup ว่าจะมี Anchor Brand ไปหรือไม่ — **ห้ามสร้างโมดูล `booths.json` เต็มรูปแบบและห้ามสร้างบอท**
  - **`COMMITTED` (ตั้งใจไปจริง):** เปลี่ยนสถานะเมื่อ Anchor Brand ยืนยันไปออกงานและผู้ใช้ตัดสินใจไป/จองตั๋วแล้ว → อนุมัติให้สร้าง `data/events/<event-id>/` เต็มรูปแบบเพื่อวางแผนเก็บ Anchor + ของแถม (Tier A/B)
  - **Bot #2 Gate:** สร้าง `feed_sources.json` เฉพาะงานสถานะ `COMMITTED` ที่เหลือเวลา **> 45 วัน** และมีฟีด RSS/Atom รองรับ หากเป็นงานอินดี้หรือเหลือเวลา **< 30 วัน** ให้ใช้ Manual JSON ล้วน
- **Pragmatic Freeze & Universal Core Principle (Pre-Trip Intel > Rigid On-Site Checklist):**
  - **Value-First over Rigid Freeze:** เพราะหน้างานจริงราคา/กติกาเปลี่ยนได้ทุกวินาที การวิเคราะห์ข้อมูลล่วงหน้าและ **โพยตัดสินใจหน้างาน (เกรด, ตลาดรอง, เพดานราคาที่ยังคุ้ม, Box S/M/L)** สำคัญกว่าการห่วงเช็กลิสต์หน้างานที่อาจไม่ได้ใช้ — จึงชะลอเฉพาะการรื้อโครงสร้างใหญ่ แต่ **อนุญาตให้ทำฟีเจอร์เล็ก-กลางที่ช่วยตัดสินใจก่อนบินได้ทันที** (ผ่าน `verify_system.mjs` ทุกครั้ง)
  - **Anti-Overengineering (ตัดสูตรใช้แล้วทิ้ง):** แต่ละอีเวนต์มีกติกาไม่เหมือนกัน **ห้ามเสียเวลาเขียนสูตร Route Score / เวลาเดิน / กติกาคิวที่ซับซ้อนเฉพาะงานใดงานหนึ่ง** ให้ยึดเฉพาะ **Universal Core ที่ใช้ซ้ำได้ตลอดชีวิต**: (1) เศรษฐศาสตร์สินค้ากลาง (`กำไรสุทธิ`, `EV = P_win × กำไร × จำนวน`, `Box S/M/L`), (2) `Upcoming Events & RADAR Board`, (3) `Master Brand Brain & Bot #1`, และ (4) `Post-Trip Ledger` (บันทึกกำไร/สภาพคล่องจริงหลังจบทริปเพื่อใช้คัดเกรดทริปถัดไป)

---

## 8. Global vs Event-Scoped Contract & PDCA Gate
- **Scope Contract (ห้ามผสมข้ามชั้น):**
  - **Global Views (`📊 ภาพรวม Dashboard`, `🎯 Brand Lotto`, Bot #1):** ต้องรวมข้อมูลจาก **ทุกงานที่ `status === "ACTIVE"` เสมอ** (ไม่ขึ้นกับงานที่เลือกใน `Event Planner` / `📱 หน้างาน`), กรองตัด Milestone ที่เลยวันจริงแล้วอัตโนมัติ (`>= วันนี้`), และเช็ก `has_event_feed !== false` ก่อนดึงฟีดเพื่อไม่ให้เกิด 404
  - **Event-Scoped Views (`🗓️ Event Planner`, `📱 หน้างาน`, Bot #2):** แสดงและบันทึกข้อมูลเฉพาะงานที่เลือก (`state.currentEvent`) เท่านั้น
- **PDCA Release Gate & Mandatory Live Browser QA:**
  - ทุกการแก้โค้ดต้องผ่าน **`node watcher/verify_system.mjs`** (รันอัตโนมัติใน `deploy-web.yml` — บล็อก Deploy ทันทีหากไม่ผ่าน + ยิง Discord แจ้งเตือนเมื่อ Deploy พัง) และหากเจอบั๊กใหม่ต้องเพิ่ม Test Case กันเกิดซ้ำทุกครั้ง
  - **ห้ามจบงาน `web/` ด้วยแค่ `verify_system.mjs` อย่างเดียว:** ทุกครั้งที่แก้ไฟล์ใน `web/` และ Push ขึ้น GitHub Pages **บังคับเปิด Browser Subagent ตรวจหน้าเว็บ Production จริง (`Desktop 1280px` + `Mobile 390px`)** หลัง Deploy เสมอ (เช็ก Console 0 errors, Network 0 404s, Layout/Overflow และทดลองกดปุ่มจริง)
  - **Separate QA / Red-Team Conversation (สำหรับงานใหญ่):** เมื่อเข้าสู่ **งานรื้อสถาปัตยกรรม/โค้ดใหญ่** (เช่น `WF2027 Phase 2 EV Math`, รื้อ `Booth → SKUs` Parent–Child, หรือแก้ Core/UI หลายไฟล์พร้อมกัน) **บังคับแจ้งแนะนำผู้ใช้ให้เปิดอีก Conversation แยกต่างหาก (ใช้โมเดลระดับสูง High/Pro)** เพื่อทำหน้าที่เป็น **QA / Red Team** ตรวจโค้ดและกดเทสต์หน้าเว็บจริงแบบไม่มีอคติจากแชทที่เขียนโค้ดเสมอ
- **PDCA Visual & Fact-Check Rule (ห้ามเดาจากความจำเด็ดขาด):**
  - **Teaser / Product Intel:** ทุกครั้งที่ตรวจ Teaser ค่ายใหม่ต้องเปิดดู **รูปจริงทุกสไลด์** + สืบ **ชื่อรุ่น / คอลแลป / ราคาตลาดรอง / ขนาดกล่อง (`Box S/M/L`)** ก่อนสรุปเกรดเสมอ
  - **Event / Ticket / Organizer Evaluation:** ห้ามประเมินความใหญ่ ความคุ้มค่า หรือแนะนำ `GO / SKIP` อีเวนต์ใด ๆ จากความจำหรือชื่อเมืองเด็ดขาด — **บังคับค้นข้อมูลจริง (`search_web`) ครบทุกงาน** (ผู้จัด, สเกลจำนวนบูธ, ค่ายดังที่เคยออก, ระบบบัตร/VIP/วันเปิดขาย, สถานที่/การเดินทาง) ก่อนสรุปตารางและฟันธงเสมอ
- **PDCA Escalation, Model Routing & Hygiene Advisory (บังคับแจ้งทุกครั้งที่เหมาะสม):**
  - **Model Tier Routing:** งานประจำช่วงข้อมูล/ข่าวสาร (เช็ก IG, ค้นเว็บ, อัปเดต JSON, รัน Gate) ใช้โมเดลระดับกลาง (Medium) ได้อย่างมีประสิทธิภาพ; แต่เมื่อเข้าสู่ **งานรื้อสถาปัตยกรรม/โค้ดใหญ่** (เช่น เฟส `v13` รื้อ `Booth → SKUs` Parent–Child, เขียนสูตร `WF2027 Phase 2 EV Math`, หรือแก้ UI/Core หลายไฟล์พร้อมกัน) **ให้แจ้งแนะนำผู้ใช้สลับขึ้นโมเดลระดับสูง (High / Pro)** เสมอ
  - **Conversation Length & Handoff Rule (กันบริบทยาวเกิน/หลงประเด็น):** ให้แจ้งเตือนผู้ใช้ตรง ๆ เพื่อ **เปิด Conversation ใหม่ (หรือใช้ `/compact`)** ทันทีเมื่อครบเกณฑ์ใดเกณฑ์หนึ่ง: (1) แชทยาวเกิน **~15–20 รอบสนทนา** หรือปนกันเกิน **3 งาน/หัวข้อใหญ่** (เช่น แก้โค้ด + แก้บอท + ตรวจ IG หลายวัน), หรือ (2) ปิดเฟสงานชัดเจน (เช่น จบเช็ก Teaser → เข้าช่วง Final Pre-Flight Lock / Post-Mortem) โดยก่อนปิดแชทต้องบันทึกข้อมูลสำคัญลงไฟล์ใน Repo + `push` ให้ครบ และ **เตรียม Starter Prompt สั้น ๆ ให้ผู้ใช้ก๊อปวางเปิดแชทใหม่ได้ทันที**
  - **Hygiene & Red Team:** หากควรเปิด Project/Repo ใหม่ หรือใช้ Tools / AI ต่างค่ายช่วยเป็น Second Opinion / Red Team ให้แจ้งแนะนำผู้ใช้ตรง ๆ เสมอ
- **Backlog Post-Vietnam (`v15` — หลังกลับจากเวียดนาม 13 ธ.ค. เตรียมใช้เต็มรูปแบบใน WF2027):**
  - *(Shipped in `v13–v14`: Collapsible Upcoming Events & RADAR Dropdown + SW Auto-Reload + Bot #2 Watchlist S/A Discord Digest + 3 งาน RADAR ปี 2027 พร้อมไลน์อัพชุดแรก 4th DTT TOY FEAST)*
  - **3-State Field Status:** เพิ่มสถานะ **`Pending / Collected / Missed-Skipped`** บนหน้า `📱 หน้างาน` (ควบคู่กับ Discovery Trigger + Post-Trip Ledger)
  - **Parent–Child Data Model (`Booth → SKUs` Architecture):** แยกชั้นแม่ (**`Booth`**: เลขบูธ, กติกาคิว/Lotto, เวลา `lotto_cutoff`) และชั้นลูก (**`Items / SKUs`**: คัดเกรด `S/A/B`, ราคา `Confirmed/TBD`, ขนาดกล่อง `Box S/M/L`, โควต้า, และสถานะ 3-State `Pending / Collected / Missed-Skipped` แยกรายชิ้น) โดยให้เกรดและงบรวมของบูธคำนวณอัตโนมัติจาก SKU ที่เลือก เพื่อรองรับกรณี 1 บูธมีหลายเกรดปนกันหรือซื้อได้เพียงบางชิ้นหน้างาน
  - **UI Polish (จากผลตรวจ Production `v12`):** (1) ขยายความกว้าง/ย่อคอลัมน์ตาราง Phase 2 บน Desktop `1280px` ให้คอลัมน์ `งบ/ตัว` ไม่ต้องเลื่อนขวา (~48px), (2) ลบข้อความ Hardcode `(ม.ค. 2027) / Hall 1–8` ในหัวข้อรอง Phase 2 ให้เปลี่ยนตามอีเวนต์, (3) จัดปุ่ม `✕ ปิด` และปุ่ม `TBD/Confirmed` ใน `#quick-edit-modal` บนมือถือ `390px` ให้อยู่บรรทัดเดียวสวยงาม, (4) เพิ่มความสูงปุ่มชิปบนมือถือจาก ~30px เป็น ~38–40px เพื่อกดมือเดียวตอนเดินวิ่งง่ายขึ้น
