# Reseller Mission Control (Modular Multi-Event System)

ระบบติดตาม **Lotto ถาวรตลอดปี (เช่น Headlock Studio)** และวางแผนล่า **Sofubi / Designer Toy / Corporate Exclusive** สำหรับสาย **Reseller (เมก้าสะพานเหล็ก + ตลาดจีน/ไทย)** ออกแบบแบบ **Modular** รองรับการเพิ่ม/ลดแบรนด์และสลับงานในอนาคตได้ทันที เริ่มต้นด้วยงาน **Wonder Festival 2027 [Winter]** (13–14 ก.พ. 2027, Makuhari Messe)

- **Zero-Token Watcher (0 Token AI):** เขียนด้วย Node.js ล้วน ไม่ต้องติดตั้ง Python หรือ `npm install` (ประหยัดพื้นที่ Drive C)
- **PWA Offline-First:** ติดตั้งลงหน้าจอมือถือ (iOS/Android) เปิดดูและกดติ๊ก Checklist + คำนวณงบ/กำไร/พื้นที่กระเป๋าได้แม้ไม่มีสัญญาณในฮอลล์

---

## โครงสร้างโปรเจกต์ (Modular Architecture)

```text
wf2027-winter/
├── PROJECT_RULES.md
├── data/
│   ├── watch_targets.json            # เว็บเฝ้า Lotto ถาวรตลอดปี (any_post) + Trigger เว็บงานทางการ
│   ├── events.json                   # ทะเบียนรายชื่องานทั้งหมด (สลับงานบน Dropdown หน้าเว็บได้)
│   ├── bot_status.json               # สถานะบอทรันล่าสุด, Hash, บรรทัดข้อความ, Milestone ที่ส่งแล้ว และ Diff
│   └── events/
│       ├── wf2027-winter/
│       │   ├── lotto_tracker.json    # สถานะ Headlock Studio + ข้อมูลตั๋วจริง WF2027 (Overseas 1DAY Cat A ฯลฯ)
│       │   ├── booths.json           # บูธเป้าหมาย Reseller Schema (Grade S/A/B, Margin THB, Box S/M/L, โควต้า ×2)
│       │   ├── milestones.json       # วันสำคัญกันลืม (15 ธ.ค. / 17 ธ.ค. เตือนกดตั๋ว 18 ธ.ค. 10:00 น. ไทย)
│       │   └── raw_dealers.json      # รายชื่อดีลเลอร์ทางการที่กวาดจาก PDF ของ WonFes
│       └── wf2027-summer/            # โครงสร้างตัวอย่างสำหรับงานถัดไป
├── watcher/
│   ├── check_updates.mjs             # บอทเช็กเว็บ (any_post + Keyword Triggers + Text Diff + Milestones)
│   ├── fetch_dealers.mjs             # สคริปต์กวาด Dealer List PDF ของ WonFes (Node.js ล้วน ใช้ node:zlib)
│   └── serve.mjs                     # Local Static Server สำหรับเปิดดูบน localhost:8080
├── web/                              # PWA Mobile-First Offline Dashboard
│   ├── index.html, styles.css, app.js
│   ├── manifest.json, sw.js, icon.svg
└── .github/workflows/
    ├── watch-lotto.yml               # เช็กทุก 30 นาทีช่วง 08:00–21:30 JST + Weekly Heartbeat + สั่ง Deploy อัตโนมัติ
    └── deploy-web.yml                # Deploy PWA + data/ ขึ้น GitHub Pages (push / manual / workflow_call)
```

---

## 1. คำสั่งทดสอบบนเครื่อง (Node.js ล้วน — ไม่ต้องลงแพ็กเกจเพิ่ม)

```powershell
# 1) ทดสอบบอทแบบ Dry-Run (เช็กเว็บ + Milestones โดยไม่ส่งแจ้งเตือนและไม่แก้ไฟล์)
node watcher\check_updates.mjs --dry-run

# 2) กวาดรายชื่อดีลเลอร์ทางการจาก PDF ของ Wonder Festival ลง raw_dealers.json
node watcher\fetch_dealers.mjs

# 3) เปิดหน้าเว็บ Dashboard บนเครื่อง (http://localhost:8080/)
node watcher\serve.mjs
```

---

## 2. ตั้งค่า GitHub Actions, แจ้งเตือน Discord/Telegram และ GitHub Pages

1. **Push ขึ้น GitHub:** สร้าง Repo แล้ว `git init` → `git add .` → `git commit -m "feat: Reseller Mission Control"` → `git push -u origin main`
2. **ใส่ GitHub Secrets** (Settings → Secrets and variables → Actions — ห้ามใส่ Token ลงในโค้ด):
   - Discord: `DISCORD_WEBHOOK_URL`
   - Telegram: `TELEGRAM_BOT_TOKEN` และ `TELEGRAM_CHAT_ID`
3. **เปิด GitHub Pages:** Settings → Pages → Source เลือก **GitHub Actions**
4. **ความถี่และระบบกัน Cron ดับหลัง 60 วัน:**
   - [watch-lotto.yml](.github/workflows/watch-lotto.yml) รันทุก **30 นาทีช่วง 08:00–21:30 JST** (`*/30 0-12,23 * * *`) + รอบดึก 02:00 JST (`0 17 * * *`)
   - บอทจะ Auto-commit `data/bot_status.json` ทันทีเมื่อพบการเปลี่ยนแปลง/ถึงวัน Milestone และทำ **Weekly Heartbeat** ทุก 7 วัน (`--heartbeat-hours 168`) เพื่อกัน GitHub ปิด Cron หลัง 60 วัน พร้อมสั่งรัน `deploy-web.yml` ผ่าน `workflow_call` อัตโนมัติ

---

## 3. วิธีเพิ่มแบรนด์เฝ้า Lotto หรือเพิ่มงานใหม่ในอนาคต

- **เพิ่มแบรนด์เฝ้า Lotto ถาวรตลอดปี:** เพิ่มรายการใน `data/watch_targets.json` โดยตั้ง `"scope": "permanent"` และ `"alert_mode": "any_post"` บอทจะแจ้งเตือนพร้อม Diff ข้อความจริงทุกโพสต์ใหม่
- **เพิ่มงานใหม่ (เช่น WF2027 Summer / TTC / Super Festival):** สร้างโฟลเดอร์ `data/events/<event-id>/` พร้อม `lotto_tracker.json`, `booths.json`, `milestones.json` แล้วเพิ่มชื่อลงใน `data/events.json` — Dropdown บนหน้าเว็บจะสลับงานให้ทันที
- **ใช้งานออฟไลน์ที่ญี่ปุ่น:** เปิดลิงก์ GitHub Pages บนมือถือ → กด **Add to Home Screen** → ปุ่ม **📋 Copy สรุปสถานะล่าสุด** จะคัดลอกยอดบูธที่เก็บแล้ว งบคงเหลือ กำไรคาดการณ์ และพื้นที่กระเป๋า S/M/L ไปส่งคุยต่อกับ AI ได้ในปุ่มเดียว
