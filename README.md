# BotMusic — Discord to Roblox Creator Audio & In-Game Player

ระบบบอท Discord ที่ดึงลิงก์เพลงมาดาวน์โหลด อัปโหลดขึ้น Roblox Creator, แชร์สิทธิ์อัตโนมัติไปยังบัญชี `@oaR5Lv0`, ตรวจสอบและข้ามเพลงที่เคยอัปโหลดแล้ว, แสดงคลังเพลงบนเว็บไซต์ และเชื่อมต่อกับแมพ Roblox พร้อมปุ่มเปิดเพลงและ Mixer

## โครงสร้างโปรเจกต์
- `src/index.js` — จุดเริ่มต้นรันทั้ง Web Server และ Discord Bot
- `src/bot.js` — บอท Discord พร้อมคำสั่ง `/upload_music`
- `src/downloader.js` — ดาวน์โหลดและแปลงเสียงด้วย `yt-dlp` + `ffmpeg` และจัดรูปแบบ URL เพื่อเช็กเพลงซ้ำ
- `src/roblox.js` — อัปโหลดไฟล์เสียงขึ้น Roblox Open Cloud (`assets/v1/assets`) และแชร์สิทธิ์ (`asset-permissions-api/v1/assets/permissions`) ไปที่ `@oaR5Lv0`
- `src/db.js` — ฐานข้อมูล SQLite (`data/botmusic.db`) สำหรับเก็บประวัติเพลงและตรวจจับเพลงซ้ำ
- `src/server.js` & `public/index.html` — หน้าเว็บคลังเพลงและ API (`/api/roblox/songs`)
- `roblox/MusicServer.server.lua` — สคริปต์ฝั่ง Server ใน Roblox Studio (`ServerScriptService`)
- `roblox/MusicPlayerUI.client.lua` — UI ฝั่ง Client ใน Roblox (`StarterPlayerScripts`) มีปุ่มเปิดเพลง + ปุ่ม Mixer + รายการเพลงจากเว็บ

## การตั้งค่าและเริ่มต้นใช้งาน

1. คัดลอกไฟล์ `.env.example` เป็น `.env` แล้วกรอกค่าให้ครบ:
   - `DISCORD_TOKEN` และ `DISCORD_CLIENT_ID` จาก Discord Developer Portal (อย่าลืมเปิด **Message Content Intent** ในหน้า Bot)
   - `ROBLOX_API_KEY` จาก Roblox Creator Dashboard (`Credentials > API Keys`) โดยเปิดสิทธิ์:
     - `assets`: Read + Write
     - `asset-permissions`: Write
   - `ROBLOX_CREATOR_TYPE` (`user` หรือ `group`) และ `ROBLOX_CREATOR_ID`
   - `ROBLOX_SHARE_USERNAME=oaR5Lv0`
   - (แนะนำ) `ROBLOX_UNIVERSE_ID` ของแมพ Roblox เพื่อแชร์สิทธิ์เข้าแมพโดยตรงด้วย

2. รันระบบ:
   ```powershell
   npm start
   ```
   เว็บแดชบอร์ดจะเปิดที่ `http://localhost:3000` (หรือตาม `PORT` ใน `.env`)

3. การใช้งานคำสั่งใน Discord:
   - `/upload_music url:<ลิงก์เพลง>` — อัปโหลดเพลงจากลิงก์ที่ระบุ
   - `/upload_music` (ไม่ใส่ url) — สแกนข้อความล่าสุดในห้อง Discord เพื่อหาลิงก์เพลง/ไฟล์เสียงทั้งหมด แล้วอัปโหลดเฉพาะเพลงที่ยังไม่เคยลง (ข้ามเพลงซ้ำอัตโนมัติ)

4. การติดตั้งใน Roblox Studio:
   - เปิด **Game Settings > Security > Allow HTTP Requests**
   - นำ `roblox/MusicServer.server.lua` ไปวางใน `ServerScriptService` และแก้ `API_URL` ให้ตรงกับ URL ของเว็บเซิร์ฟเวอร์ (เช่น ngrok / cloudflare tunnel / VPS)
   - นำ `roblox/MusicPlayerUI.client.lua` ไปวางใน `StarterPlayer > StarterPlayerScripts`
"# kangban" 
"# kangban" 
