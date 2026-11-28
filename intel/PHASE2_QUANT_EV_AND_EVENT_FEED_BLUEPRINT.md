# Phase 2 Blueprint — Quant EV Formula, Multi-SKU Booths & Decoupled Event Feed Bot

> บันทึกสถาปัตยกรรมขั้นสูงสำหรับ **Reseller Mission Control** (ออกแบบร่วมกันวันที่ 2026-11-28)  
> ครอบคลุม 4 แกนหลัก: (1) สูตร EV รวมโอกาสได้ของ + ความต่อเนื่องเส้นทาง, (2) โมเดล Multi-SKU ต่อบูธ, (3) สถาปัตยกรรม Bot #2 แยกจาก Bot #1, (4) แหล่ง RSS/Feed ญี่ปุ่นจริงที่ทดสอบแล้วผ่าน HTTP 200 แบบ 0 Token  
> **กฎการตัดเกรด & เงื่อนไขคำนวณ EV ฉบับล็อกสเปก (Phase 2):** ดูเพิ่มเติมที่ [REGRADING_SPEC_AND_CONDITIONS.md](./REGRADING_SPEC_AND_CONDITIONS.md) *(ห้ามใช้ Grade เป็นตัวคูณในสูตร EV — ใช้ Raw Variables และ `price_status: "confirmed"` เท่านั้น)*

---

## 1. สูตรคำนวณความคุ้มค่าสมบูรณ์ (Quant Reseller EV Formula)

เดิมเราดูแค่ `Margin` ซึ่งไม่พอในสนามจริง เพราะบูธที่กำไรสูงมากอาจมีโอกาสได้ของแค่ 5% หรืออยู่คนละฟากฮอลล์ (Makuhari Messe Halls 1–8 ยาวกว่า 500 เมตร)

### 1.1 Expected Value ระดับบูธ (รองรับ Multi-SKU หลายสินค้าในคิวเดียว)
$$\text{Booth\_EV} = \sum_{i \in \text{items}} \left( P_{\text{win}, i} \times \text{Margin\_THB}_i \times \text{Qty}_i \right)$$
- $P_{\text{win}, i} \in [0.05, 0.95]$: โอกาสได้ของจริงภายใต้เงื่อนไขบัตร **Overseas Category A** (เช่น Pre-Lotto ยาก = `0.10`, คิวเช้า Indie = `0.40–0.65`, Corporate/Walk-in = `0.60–0.85`)
- $\text{Qty}_i$: โควต้าซื้อต่อคน × จำนวนคนในทีม (1 หรือ 2 คน กรณีแยกสายเดิน)

### 1.2 Route Efficiency Score (คำนวณเมื่อเลข Hall & โต๊ะออกใน Phase 2 ม.ค. 2027)
$$\text{Score}(\text{booth} \mid \text{prev}) = \frac{\text{Booth\_EV}}{\text{Est\_Queue\_Min} + \text{Walk\_Min}(\text{Hall}_{\text{prev}} \to \text{Hall}_{\text{curr}})}$$
- **หน่วยคือ `บาท (EV) ต่อนาทีของเวลาทองช่วงเช้า`**
- **Hall Cluster Bonus:** โซน Makuhari Messe แบ่งเป็น 3 บล็อกใหญ่ (`Halls 1–3`, `Halls 4–6`, `Halls 7–8`) การเดินข้ามบล็อกเสีย 8–15 นาทีท่ามกลางฝูงชน → บูธที่อยู่ **ฮอลล์เดียวกัน** จะมี `Walk_Min ≈ 1–3 นาที` ทำให้ Score พุ่งขึ้นมาก
- **2-Person Split Strategy (แยกสาย 2 คน):**
  - แทนที่ 2 คนจะเดินติดกันทุกบูธ (เสียโอกาส x2 ในบูธที่หมดไว) ให้คำนวณเปรียบเทียบระหว่าง **เดินคู่ (ได้โควต้า ×2)** vs **แยกฮอลล์ (คนหนึ่งเก็บ Sofubi Cluster, อีกคนเก็บ Corporate Multi-SKU Cluster หรือ Sofubi อีกฮอลล์)**

---

## 2. โมเดลข้อมูล Multi-SKU (`booths.json` v5 สำหรับ Phase 2)

แทนที่จะผูก 1 บูธ = 1 ราคา ให้บูธสามารถเก็บอาเรย์ `items[]` ได้ เพื่อสะท้อนความจริงของบูธที่มีของหลายเกรดในคิวเดียว (เช่น Medicos มี 1× Grade A + 2× Grade B):

```json
{
  "id": "medicos-corp",
  "brand_en": "Medicos Entertainment",
  "hall": "TBD",
  "booth_no": "TBD",
  "est_queue_min": 35,
  "items": [
    {
      "sku": "johnny-joestar-3rd",
      "name": "Johnny Joestar 3rd (WF Bonus)",
      "grade": "A",
      "p_win": 0.55,
      "price_jpy": 9900,
      "est_margin_thb": 2800,
      "box_size": "S",
      "qty_limit": 1
    },
    {
      "sku": "killer-queen-clear-gold",
      "name": "Killer Queen Ver. CLEAR & GOLD",
      "grade": "B",
      "p_win": 0.40,
      "price_jpy": 8000,
      "est_margin_thb": 1500,
      "box_size": "S",
      "qty_limit": 1
    },
    {
      "sku": "jonathan-joestar-3rd",
      "name": "Jonathan Joestar 3rd (WF Bonus)",
      "grade": "B",
      "p_win": 0.65,
      "price_jpy": 9900,
      "est_margin_thb": 1200,
      "box_size": "S",
      "qty_limit": 1
    }
  ]
}
```
> **ตัวอย่างผลลัพธ์ Multi-SKU (Medicos, 2 คน, คิวเดียว):**
> - เดิมดูเฉพาะ Killer Queen ตัวเดียว → EV ~฿1,200 (ดูไม่คุ้ม)
> - เมื่อรวมตะกร้า 3 แบบในคิวเดียว → **Total Basket EV = `฿3,080 + ฿1,200 + ฿1,560 = ฿5,840`** (6 กล่อง Box S เล็กทั้งหมด!) และหากอยู่ฮอลล์เดียวกับ `TAMASHII` / `墓場の画廊` / `Tsuburaya` จะคุ้มมากสำหรับการแบ่งคนหรือเข้า Wave 2!

---

## 3. สถาปัตยกรรมแยกบอท 2 ตัวชัดเจน (Zero-Token, Modular)

| บอท | หน้าที่ | ความถี่ | Output / แจ้งเตือน |
| --- | --- | --- | --- |
| **Bot #1: `check_updates.mjs`** (มีอยู่แล้ว) | เฝ้า **Brand Lotto ถาวร** (`Headlock Studio`) + เว็บกลาง `wonfes.jp` + `milestones.json` | ทุก 30 นาที (08:00–21:30 JST) | แจ้งเตือนทันทีเข้า Discord (แยก 2 ห้อง) + อัปเดต `data/bot_status.json` |
| **Bot #2: `collect_event_feed.mjs`** (ตัวใหม่ในอนาคต) | กวาดข่าวสินค้า/ประกาศค่ายที่ลงชื่อในงาน **เฉพาะ Event นั้น ๆ** จากหลาย Feed ที่ต่างชนิดกัน (RSS / RDF / HTML / Dealer Match) | วันละ 1–2 รอบ (Batch, 0 Token) | บันทึกลง `data/events/<event-id>/event_feed.json` (ไม่สแปม Discord!) → หน้า Dashboard โชว์ **Summary Counter** เช่น `พบข่าวสินค้า WF2027 ใหม่ในรอบ 7 วัน: +4 รายการ` |

---

## 4. แหล่งข้อมูล Zero-Token ที่ทดสอบแล้ววันนี้ (HTTP 200 ทั้งหมด!)

ทดสอบยิงตรงด้วย Node.js แล้วผ่าน **HTTP 200** ไม่มี Cloudflare บล็อก สามารถใช้เป็นแหล่ง Feed ของ **Bot #2** ได้ทันที โดยกรองเฉพาะบทความที่มีคำว่า `WF2027` / `ワンフェス2027` / `2027冬` หรือชื่อค่ายที่ตรงกับ `raw_dealers.json` (2,422 ราย):

| แหล่ง Feed | URL (ทดสอบแล้ว HTTP 200) | ครอบคลุมกลุ่มไหน |
| --- | --- | --- |
| **Sofvi.tokyo RSS** *(ตัวทีเด็ดที่สุด!)* | `https://sofvi.tokyo/feed/` | ศูนย์รวมข่าว **Sofubi ญี่ปุ่นเกือบทุกค่าย** (`GYAROMI`, `One up.`, `Sunguts`, `MAX TOY`, `ENKA VINYL`, `Hikari Toys`, `Ankoku`, `PassionTank`, `HxS`, `Hakaba`) — ลงราคา+รูป+เลขบูธก่อนงาน WF ทุกปี! |
| **Hakaba no Garou RSS** | `https://hakabanogarou.jp/feed` | ข่าวตรงจาก `墓場の画廊` / `KAIJU SMUGGLER` |
| **Dengeki Hobby RSS** | `https://hobby.dengeki.com/feed/` | ศูนย์รวมข่าว **Corporate ทั้งหมด** (GSC, TAMASHII, Kaiyodo, Medicos, X-PLUS) |
| **Hobby Watch Impress RDF** | `https://hobby.watch.impress.co.jp/data/rss/1.0/hbw/feed.rdf` | ข่าวสินค้าลิมิเต็ด WF ของค่ายใหญ่ (รายงานข่าว Medicos WF2027 ครบแล้ว!) |
| **Medicos Official RSS** | `https://www.medicos-e.net/feed/` | ข่าวตรงของ Medicos (กรองเฉพาะโพสต์ที่มี `WF2027` / `ワンフェス`) |
