# Architecture

## Request flow

Browser ใช้ SolidJS เรียก Nginx บน origin เดียวกัน Nginx เสิร์ฟ frontend และส่ง `/api/*` ให้ Rust Axum ซึ่งตรวจ session และสิทธิ์สมาชิกห้องก่อนอ่านหรือแก้ข้อมูลใน DynamoDB

```mermaid
flowchart TD
    Browser["SolidJS browser"] --> Nginx["Nginx / Docker"]
    Nginx --> Assets["Static frontend"]
    Nginx --> Axum["Rust Axum API"]
    Axum --> Auth["Session / membership checks"]
    Auth --> Game["Server game rules and clock"]
    Game --> DB["DynamoDB transactions"]
    Game --> Judge["Exact match, then Gemma via Bifrost"]
    Judge --> Game
    Auth --> Comments["Round comments / image validation"]
    Comments --> DB
    Comments --> Silo["Silo / private S3 bucket"]
```

ไม่มี game state สำคัญหรือ auth token ใน localStorage state ทุกอย่างที่ใช้ตัดสินผลอ่านจาก DynamoDB รองรับ restart backend ได้โดยยังใช้เวลารอบเดิม

## Backend modules

`main.rs` ตั้งค่า logging และเปิด HTTP server โดยรับ router จาก `routes.rs` และเชื่อมบริการผ่าน `App::connect()` ใน `state.rs`

| File | Responsibility |
| --- | --- |
| `auth.rs` | บัญชี รหัสผ่าน session cookie การตรวจผู้ใช้ และจำกัดคำขอ auth |
| `rooms.rs` | สร้าง/เข้าร่วม/ออกจากห้อง ตรวจสมาชิก อ่านสถานะ ประวัติ และอันดับ |
| `rounds.rs` | เริ่มรอบ ตั้งโจทย์ รับคำตอบ ยอมแพ้ จบรอบ ตรวจ AI และบันทึกผลแบบ transaction |
| `routes.rs` | เส้นทาง HTTP, middleware, body limit, cache header และ health check |
| `state.rs` | เชื่อม DynamoDB/Silo/Bifrost และประกอบ shared state |
| `error.rs` | รูปแบบ API error และ HTTP status |
| `clock.rs` | เวลาอ้างอิงของเซิร์ฟเวอร์ |

กติกาเกมยังอยู่ใน `game.rs`, การอ่าน/เขียนฐานข้อมูลอยู่ใน `store.rs`, การตรวจคำผ่าน AI อยู่ใน `answer_judge.rs` และคอมเมนต์/รูปอยู่ใน `comments.rs` กับ `media.rs` ทุก module อ้างอิงส่วนกลางผ่าน path ของ module โดยตรง

## State machine

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> choosing: host starts with 2+ players
    choosing --> choosing: host skips chooser
    choosing --> guessing: chooser submits unused topic
    guessing --> guessing: wrong guess or one player resolves
    guessing --> finished: all resolved or host ends
    finished --> choosing: server deadline reached / host next
    choosing --> waiting: too few players or chooser leaves
    finished --> waiting: too few players
```

ตัวนับ 8 วินาทีเป็น deadline ที่บันทึกไว้ backend ตรวจตอนอ่านห้อง ซึ่ง frontend เรียกทุกวินาทีขณะแท็บมองเห็นและเครือข่ายปกติ เมื่อซ่อนแท็บจะพัก polling และ sync ทันทีเมื่อกลับมา ไม่ใช้ background job ใน browser ตัดสินเกม เมื่อตอบถูกหรือยอมแพ้ backend คำนวณระยะเวลาจาก `server_now - started_at` และสร้าง record เพียงครั้งเดียว

## DynamoDB single-table design

ทุก item มี `pk`, `sk`, `data` ซึ่ง `data` เป็น JSON string item ห้องมี `revision` แบบ Number แยกเพิ่มด้วยเพื่อใช้ conditional write

| Entity | pk | sk | Contents |
| --- | --- | --- | --- |
| User | `USER#username` | `PROFILE` | id, display name, Argon2 hash |
| User room | `USER#username` | `ROOM#ABC234` | code, name |
| Session | `SESSION#sha256(token)` | `META` | user_id, expires_at (server ms) |
| Room | `ROOM#ABC234` | `STATE` | active members, stage, round, secret topic, current results, timestamps, revision |
| Used topic | `ROOM#ABC234` | `TOPIC#sha256(normalized)` | topic reservation and round; created atomically when topic starts |
| Player record | `ROOM#ABC234` | `RECORD#0000000001#username` | elapsed_ms, outcome, round, identity, finished_at |
| Round history | `ROOM#ABC234` | `ROUND#0000000001` | revealed topic, hint, chooser, results, finished_at |
| Round comment | `ROOM#ABC234#ROUND#0000000001` | `COMMENT#server_timestamp-uuid` | author, text, round, server timestamp, optional Silo object key + image metadata |

ไม่ scan ทั้งตาราง Leaderboard ใช้ Query ของห้องตาม prefix `RECORD#` และรวมสถิติทุก record เมื่อไม่มี cache ของ revision ปัจจุบัน เก็บ cache สูงสุด 128 ห้องต่อ process โดยทิ้งห้องที่ไม่ได้ใช้นานที่สุดและให้คำขอห้องเดียวกันแชร์การโหลด แต่ยังอ่าน session/profile และ room state เพื่อตรวจสิทธิ์และ revision ทุกครั้ง ประวัติใช้ prefix `ROUND#` Query อ่านครบทุก page ด้วย consistent reads รายชื่อห้องของบัญชีใช้ prefix `ROOM#` แล้วอ่าน state ด้วย `BatchGetItem` แบบ consistent read และ retry เฉพาะ unprocessed keys แบบมีขีดจำกัด แสดงสมาชิกที่ยังอยู่สูงสุด 40 ห้องตามลำดับ key ห้องเดิม

Browser เก็บ object ห้องเดิมหาก revision ไม่เปลี่ยน และใช้ object ของผู้เล่น/ผลที่ไม่เปลี่ยนต่อเมื่อมี revision ใหม่ จึงไม่สร้างแถว Solid ซ้ำจาก response ที่เท่ากัน ประวัติโหลดใหม่เมื่อมีรอบจบเพิ่ม ไม่โหลดตามทุก revision ของการตอบคำถาม ตัวเลขนาฬิกาอัปเดต 1 ครั้งต่อวินาทีเฉพาะหน้าเกมที่มองเห็น โดย sync เวลาจากทุก response แยกจาก state ห้อง

Session หมดอายุถูกปฏิเสธบนเซิร์ฟเวอร์เสมอ ในเวอร์ชันนี้ยังไม่ได้เปิด DynamoDB TTL หรือ job ล้าง session ที่หมดอายุ จึงอาจมี item หมดอายุค้างอยู่จนล้างภายหลัง

การจบการเล่นรายคนใช้ transaction: เปลี่ยน room state เฉพาะเมื่อ `revision` ตรงกับที่อ่าน และสร้าง `RECORD#round#user` เฉพาะเมื่อยังไม่มี หากเป็นคนสุดท้าย จะสร้าง `ROUND#round` ใน transaction เดียวกันด้วย หากคำขอสองชุดชนกัน จะมีชุดเดียวสำเร็จ คำตอบและการยอมแพ้จะ retry สูงสุด 8 ครั้ง โดยรักษา timestamp ที่เซิร์ฟเวอร์รับคำขอครั้งแรกไว้เพื่อไม่เพิ่มเวลาของผู้เล่นจากการ retry ส่วนคำขอซ้ำจากคนเดิมจะไม่ได้ record หรือแต้มเพิ่ม

เมื่อเปิด `BIFROST_ENABLED` คำที่เทียบตรงตัวไม่ผ่านจะถูกตรวจด้วย `dgx-spark/gemma-4-31b` ผ่าน OpenAI-compatible `/v1/chat/completions` เฉพาะหลังผ่าน auth, membership, round และสถานะผู้เล่นแล้ว คำตอบกับหัวข้อเป็น JSON data แยกจาก system prompt จำกัด response 32 KiB และยอมรับเฉพาะ verdict JSON ที่ครบ schema, ไม่ถูกตัดกลาง (`finish_reason=stop`), ไม่มี refusal และ confidence อย่างน้อย 0.90 สำหรับ typo/alias/translation ไม่รับเพียงคำที่เกี่ยวข้องกันตามนโยบายของ prompt

HTTP client ไม่ตาม redirect และใช้ proxy ตาม environment (`HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`) เพื่อรองรับเครือข่ายที่ต้องเชื่อม Bifrost ผ่าน proxy เก็บ bearer key เฉพาะ backend; log ไม่พิมพ์ key, หัวข้อ, คำตอบ หรือ upstream body คำขอตรวจพร้อมกันจำกัด 4 ต่อ process และ 1 ต่อผู้เล่น/ห้อง/รอบ ใช้ guard คืน slot แม้ request ถูกยกเลิกหรือ timeout คำตรงตัวและ surrender ไม่ใช้ slot ของโมเดล

หลังได้ verdict ที่ผ่านจะโหลดห้องใหม่ก่อนเขียน ตรวจ round, topic และสิทธิ์ตอบอีกครั้ง เพื่อปฏิเสธ verdict ค้างหลังจบรอบหรือผู้เล่นจบรอบแล้ว ใช้เวลารับคำขอเดิมคิดคะแนน ไม่รวมเวลารอ AI การ retry จาก revision ชนใช้ verdict เดิมสำหรับ topic/round เดิม หาก AI ขัดข้องตอบ 503 และไม่แก้ state; หากเกินจำนวนคำขอตรวจพร้อมกันตอบ 429 เมื่อปิด Bifrost ใช้ exact match ตามเดิม `/api/health` ไม่ผูกกับสถานะ AI

แต่ละห้องจำกัด 12 คน หัวข้อ 100 ตัวอักษร และคำใบ้ 160 ตัวอักษร state เก็บเฉพาะรอบปัจจุบัน ส่วนประวัติ record และคำที่ใช้แล้วแยก item จึงสะสมต่อได้โดยไม่ทำให้ room state โตตามจำนวนรอบ การห้ามคำซ้ำใช้ hash ของ normalized topic เป็น key พร้อม conditional put ใน transaction เดียวกับเริ่มรอบ

## HTTP API

POST ของเกมและบัญชีใช้ `Content-Type: application/json` ส่วนการส่งคอมเมนต์ใช้ `multipart/form-data` ทุกคำขอต้องมี cookie session ยกเว้น register/login ไม่ต้องมี session คำขอที่เปลี่ยนรอบหรือผลต้องส่ง `round` ปัจจุบันเพื่อปฏิเสธคำขอที่ค้างมาจากรอบก่อน

| Method | Path | Input / result |
| --- | --- | --- |
| GET | `/api/health` | Process + database read readiness; 503 if DynamoDB is unavailable |
| POST | `/api/auth/register` | `{username,name,password}` → public user + cookie |
| POST | `/api/auth/login` | `{username,password}` → public user + cookie |
| GET | `/api/auth/me` | Public user |
| POST | `/api/auth/logout` | `{}` → revoke current session |
| GET | `/api/rooms` | Current user's rooms |
| POST | `/api/rooms` | `{name}` → room |
| POST | `/api/rooms/{code}/join` | `{}` → join waiting/choosing/intermission |
| GET | `/api/rooms/{code}` | Redacted room + server_now; advances expired intermission |
| POST | `/api/rooms/{code}/next` | `{round}`; host starts/continues |
| POST | `/api/rooms/{code}/topic` | `{round,topic,hint}`; chooser only |
| POST | `/api/rooms/{code}/guess` | `{round,answer}`; active guesser only |
| POST | `/api/rooms/{code}/surrender` | `{round}`; +1 once per round |
| POST | `/api/rooms/{code}/end` | `{round}`; host ends, no surrender penalties |
| POST | `/api/rooms/{code}/skip` | `{round}`; host replaces absent chooser |
| POST | `/api/rooms/{code}/leave` | `{}`; outside guessing only |
| GET | `/api/rooms/{code}/history` | Finished rounds, newest first |
| GET | `/api/rooms/{code}/leaderboard` | Accumulated times and surrender counts |
| GET | `/api/rooms/{code}/rounds/{round}/comments` | Latest 100 comments in chronological order; current or historical topic |
| POST | `/api/rooms/{code}/rounds/{round}/comments` | Multipart `text` (optional, max 1000 Unicode characters), `image` (optional, max 5 MiB); at least one required; returns 201 |
| GET | `/api/rooms/{code}/rounds/{round}/comments/{id}/image` | Original image bytes or conditional 304; session and room membership required for both |

Room, history และ leaderboard ตรวจสมาชิกห้องเสมอ หัวข้อถูกส่งเฉพาะให้คนตั้งหัวข้อจนกว่าจะจบรอบ ไม่มีรายการคำที่ใช้แล้วหรือ topic reservation ใน response จึงไม่รั่วหัวข้อปัจจุบันผ่านรายการนั้น ไม่ส่ง password hash หรือ session token ใน response JSON

Error response ปกติคือ `{ "error": "ข้อความ" }`: 400 input/rule violation, 401 unauthenticated, 403 permission, 404 missing room, 409 concurrent change/stale round, 429 auth rate limit, 500 storage failure สำหรับ malformed JSON หรือ request ที่ใหญ่เกิน 4 KiB Axum อาจตอบ default rejection text แทน โดย frontend มีข้อความ fallback

## Comments and Silo images

Silo รันจาก image `pgsty/silo` ภายใน Compose และเก็บไฟล์ใน volume `silo-data` Backend ใช้ S3 API แบบ path-style ที่ `http://silo:9000` ด้วย credential `SILO_ACCESS_KEY` / `SILO_SECRET_KEY` แยกจาก DynamoDB สร้าง bucket เมื่อยังไม่มี และไม่ตั้ง public policy หรือส่ง S3 credential/URL ตรงให้ browser

ตรวจสมาชิกห้องและว่ารอบนั้นมีโจทย์แล้วก่อนรับคอมเมนต์ ทั้งโจทย์ปัจจุบันและโจทย์ที่จบแล้วใช้ endpoint ที่ระบุ round ชัดเจน จึงไม่ผูกรูปผิดรอบเมื่อเกมเดินต่อระหว่างอัปโหลด รูปอ่านผ่าน authenticated API เสมอ คอมเมนต์ไม่ได้เขียน room state หรือ revision และไม่เปลี่ยนเวลา/คะแนนเกม

รูปหนึ่งไฟล์ต่อคอมเมนต์ ต้องเป็น JPG, PNG, GIF หรือ WebP ที่ decode ได้ ชนิดตรวจจากเนื้อไฟล์ ไม่ใช้ชื่อหรือนามสกุลที่ส่งมา ขนาดไม่เกิน 5 MiB, 20 ล้านพิกเซล และแต่ละด้านไม่เกิน 8192 พิกเซล จำกัดงาน decode พร้อมกัน 2 งานและย้ายไป blocking worker เพื่อไม่ขวางเกม รูป GIF เก็บไฟล์เดิมเพื่อรักษาแอนิเมชัน

Object key ใช้ `rooms/{code}/rounds/{round}/{server_timestamp-uuid}.{detected_extension}` ไม่ใช้ชื่อไฟล์ของผู้ใช้ อัปโหลด Silo ก่อนบันทึกข้อมูลอ้างอิงใน DynamoDB ถ้าเขียนฐานข้อมูลล้มเหลว จะอ่านยืนยันก่อนลบไฟล์ที่ไม่มีการอ้างอิง หากไม่อาจยืนยันผลการเขียนได้ จะคงไฟล์ไว้เพื่อไม่ลบรูปของคอมเมนต์ที่อาจบันทึกสำเร็จแล้ว

Object key ของรูปไม่ถูกใช้ซ้ำ รูปจึงใช้ hash ของ key เป็น `ETag` พร้อม `Cache-Control: private, no-cache` และ `Vary: Cookie` ทุกคำขอรวมถึง conditional request ตรวจ session, สมาชิกห้อง และข้อมูลอ้างอิงรูปก่อน หาก `If-None-Match` ตรงกันจะตอบ `304` โดยไม่อ่าน Silo JSON API และ error response ยังคง `no-store`

เฉพาะ route คอมเมนต์ขยาย body limit เป็น 5 MiB + 64 KiB สำหรับ multipart; route JSON อื่นคง 4 KiB Nginx รับ `/api/` ได้สูงสุด 6 MiB และอนุญาต `blob:` เฉพาะรูปสำหรับ preview ก่อนส่ง Browser ดึงคอมเมนต์และ leaderboard ทุก 3 วินาทีขณะแท็บมองเห็น โดยไม่เคลียร์ข้อความที่กำลังพิมพ์เมื่อห้อง sync ทุกวินาที Polling ทุกส่วนไม่ยิงซ้อน ยกเลิก GET ที่ค้างเมื่อซ่อนแท็บหรือปิดส่วนที่เกี่ยวข้อง และ retry แบบ backoff สูงสุด 30 วินาทีเมื่อผิดพลาด ส่วนการอัปโหลดไม่ถูกยกเลิกเพียงเพราะซ่อนแท็บ

หน้าบัญชี หน้าสร้างห้อง leaderboard คอมเมนต์ และตัวดูรูปแยกเป็น lazy modules พร้อม Suspense และ ErrorBoundary โดยแยกขอบเขตคอมเมนต์จากเกมเพื่อไม่ซ่อนเกมระหว่างโหลด CSS ของ leaderboard โหลดพร้อมหน้านั้น และ Nginx gzip HTML, JavaScript, CSS, JSON และ SVG ที่ขนาดถึงเกณฑ์
