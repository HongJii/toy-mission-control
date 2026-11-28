# System Boundaries & Corporate Booth Evaluation Framework

> บันทึกกฎสถาปัตยกรรมและเกณฑ์คัดกรองของโปรเจกต์ **Reseller Mission Control** เพื่อไม่ให้โครงสร้างระบบปนกันในอนาคต

---

## 1. ขอบเขตโครงสร้างระบบที่ห้ามละเมิด (Strict System Boundaries)

| โซนในระบบ | ประเภทเป้าหมาย | การเชื่อมกับ Watcher Bot | ตัวอย่าง |
| --- | --- | --- | --- |
| **Zone 1: Brand Lotto (ตลอดปี)** | แบรนด์ Indie / Artisan / Sofubi ที่ผลิตน้อยมาก ออกสุ่มไม่เป็นเวลาตลอดปี กำไรต่อชิ้นสูง | ✅ ใส่ใน `data/watch_targets.json` (`scope: "permanent"`, `alert_mode: "any_post"`) | Headlock Studio (และค่าย Sofubi ระดับ Grail อื่นในอนาคต) |
| **Zone 2: Event Planner (Object ในแต่ละงาน)** | บูธดีลเลอร์และค่าย **Corporate Mass Product** ที่ออกของ Exclusive เฉพาะงานนั้น ๆ | ❌ **ห้าม** เพิ่มเว็บช็อปค่าย Corporate เข้า Bot ถาวร (เพราะจะสแปมข่าวสินค้าขายปลีกทั่วไปทั้งปี) — ให้เก็บเป็น Object ใต้ `data/events/<event-id>/booths.json` และเช็กทีเดียวใน **Phase 2** | Medicos, TAMASHII NATIONS, GSC, Kaiyodo, X-PLUS, BLOKEES |
| **Official Event Portal** | เว็บทางการของงานเพื่อจับวันเปิดตั๋ว, ผังฮอลล์ (`エリアマップ`), รายชื่อลิขสิทธิ์ (`当日版権`) | ✅ ใส่ใน `data/watch_targets.json` (`scope: "<event-id>"`, `alert_mode: "keywords_or_change"`) | `wonfes.jp/specialsite/`, `wonfes.jp/specialsite/ticket/` |

---

## 2. เกณฑ์คัดกรองบูธ Corporate สำหรับ Reseller หิ้วเอง (3-Question Gate)

เนื่องจากทีมไปเอง **2 คน (ไม่มี Proxy/Shipping ญี่ปุ่น, เข้างาน Overseas Category A หลัง Priority Entry, พื้นที่กระเป๋าจำกัด)** ก่อนกด `Include (Confirmed)` ให้บูธ Corporate ใด ๆ ใน **Phase 2 (ม.ค. 2027)** ต้องผ่านด่านคัดกรอง 3 ข้อนี้:

1. **Online Supply Trap (สัดส่วนขายออนไลน์ vs หน้างาน):**
   - ถ้าค่ายเปิด **Online Pre-order / Online Lottery > 50% ของจำนวนผลิตทั้งหมด** (เช่น Medicos 1,600 ออนไลน์ vs 550 หน้างาน หรือ GSC ที่มักเปิดพรีออนไลน์พร้อมงาน) → ราคาตลาดรองจะโดนกดเพดานทันทีหลังของออนไลน์ส่ง → **ปัดตกเป็น `Grade B` หรือ `Skip` ทันที**
2. **Queue EV vs Sofubi Morning Wave (เวลาคิวต่อกำไร):**
   - บัตร Overseas Cat A เข้าหลัง Priority Entry — ห้ามจัดบูธ Corporate ที่คิวยาว > 30 นาทีไว้ใน **Morning Wave 1** เด็ดขาด เพราะ 30 นาทีแรกของงานคือช่วงทองของ **Indie Sofubi** ที่ไม่มีรอบออนไลน์มาทุบราคา
3. **Profit per Suitcase Space (กำไรต่อขนาดกล่อง S/M/L):**
   - กล่อง `S` ทุนต่ำ (¥8,000–¥12,000) แวะเก็บเป็น **Wave 2 (Walk-up ถ้าคิวสั้น)** ได้
   - กล่อง `L` ทุนสูง (เช่น X-PLUS ¥26,000) ต้องเป็น **True Event-Only Exclusive** ที่ไม่มีขายออนไลน์และกำไรคุ้มพื้นที่กระเป๋าจริงเท่านั้น
