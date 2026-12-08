# דוח אימות בקרה 2 — אחסון SQLite, API מדורג, Docker והזדהות יחידה

תאריך: 2026-12-08 · ענף: `feat/checkpoint-2-storage-auth` · בסיס: `feat/checkpoint-1-ux-rtl` (`e50e444`)
מגיש: שוקי (`@tomzisu`) · סטטוס: ממתין לבדיקת שמעון (`@dzisu`) ולאישור מפורש של דוד לפני בקרה 3

---

## 1. היקף נקודת הבקרה ועמידה בהכרעות השער

- **מטרה:** החלפת אחסון ה-`localStorage` של השיחות וההודעות במסד נתונים SQLite מתמיד ב-Docker volume, מימוש API מדורג לשיחות והודעות, החלפת נתוני הדמה של בקרה 1 בספריית פרסונות בצד השרת (Allowlist), והגנה על כלל דפי האתר וכלל נתיבי ה-API באמצעות הזדהות יחידה מובנית (`AUTH_MODE=local`).
- **עמידה בהכרעת דוד (2026-12-08 ב-PR #2):**
  - מומשה **חלופה ב׳ (`AUTH_MODE=local`)** — הזדהות יחידה מינימלית למשתמש אחד, `fail-closed`, עם סיסמה כ-`scrypt` hash ומפתח חתימת session בסביבת הריצה בלבד.
  - בהתאם להנחיית שמעון ודוד לשמירת היקף שלב א׳, **`AUTH_MODE=proxy` לא מומש בשלב זה** (ללא שירות proxy ייעודי וללא אינטגרציה עם proxy חיצוני; מתועד כאפשרות עתידית בלבד).
  - **אזהרת אבטחה מפורשת:** הרצת HTTP רגיל (`APP_COOKIE_SECURE=false` על `127.0.0.1`) מיועדת לבדיקות מבודדות ופיתוח מקומי בלבד — **הגשת האפליקציה ב-HTTP ללא TLS אינה פריסה מאושרת**.
- **מחוץ להיקף (ללא שינוי בבקרה 2):**
  - ללא מיזוג של PR #1, PR #2 או PR זה ל-`main`.
  - ללא פריסת ייצור, ללא חיבור ל-n8n חי (נתיב `/api/chat` שומר את ההודעות ב-SQLite ומחזיר תשובת אימות ייעודית לבקרה 2 בלבד), וללא תחילת בקרה 3.

---

## 2. רכיבי המימוש בבקרה 2

### 2.1 התמדה ב-SQLite, סכמה, עימוד וגיבוי/שחזור
- **מנוע SQLite:** שימוש ב-`node:sqlite` (`DatabaseSync`) המובנה ב-Node 22 בתוך `node:22-alpine` (`v22.23.5`) ללא תלויות native נוספות בבנייה, עם טיפוסים ב-`src/types/node-sqlite.d.ts` (תאימות מלאה לסכמה ול-PRAGMAs מבקרה 0).
- **הגדרות עבודה (`src/server/db/sqlite.ts`):**
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
- **סכמה (`src/server/db/schema.ts`) וגישה (`src/server/db/chat-db.ts`):**
  - טבלת `chats` (כולל `id`, `persona_id`, `session_id` ייחודי לכל שיחה, `title`, `pinned`, `created_at`, `updated_at`) וטבלת `messages` (כולל `seq`, `parts_json`, `text_content`, `client_request_id` ייחודי חלקית לשיחה, ו-`status` התומך ב-`'pending' | 'completed' | 'failed' | 'unknown' | 'aborted'`).
  - שמירה מצטברת (`INSERT`) וגזירת כותרת אוטומטית מהודעה ראשונה בכל פרסונה.
  - עימוד מדורג: `GET /api/chats?cursor=...&limit=30` (מחזיר `pinned` + דף `recent`) ו-`GET /api/chats/:chatId/messages?beforeSeq=...&limit=50`.
  - פעולת `Clear history` (`POST /api/chats/:chatId/clear`): מוחקת את הודעות השיחה ומייצרת `session_id` חדש בצד השרת לבידוד הקשר עתידי.
- **תשתית Docker ותיעוד תחזוקה:**
  - `Dockerfile` מעודכן עם `sqlite` בחבילות הריצה ותיקיית `/data` בבעלות `nextjs:nodejs` (`1001:1001`).
  - `docker-compose.yml` עם מיפוי `127.0.0.1:${APP_PORT:-3000}:3000`, named volume `chat_data:/data`, ו-healthcheck מול `/api/health`.
  - [`docs/BACKUP_RESTORE_HE.md`](./BACKUP_RESTORE_HE.md) — נהלי גיבוי חם WAL-safe (`.backup`), אימות `PRAGMA integrity_check;`, ושחזור מבוקר.

### 2.2 הסרת נתוני הדמה של בקרה 1 והפרדת `localStorage`
- נמחק הקובץ `src/lib/mock-seed.ts` והוסרו כל הפניות הזריעה מהקוד (`src/store/chat-store.ts`). מסד נתונים חדש מתחיל נקי לחלוטין (`chats: []`).
- בהידרציה של `useChatStore` מתבצע ניקוי אקטיבי של מפתחות ה-`localStorage` הישנים (`chatList`, `chatCurrentID`, `persona-store`, `ms_*`). `localStorage` נשמר להעדפות תצוגה בלבד (כגון ערכת נושא `THEME_PRESET_CSS`).
- `src/store/chat-repository.ts` עבר לעבודה מול ה-API החדש תוך שמירת כלל הגבול (`chatRepo` מיובא רק מתוך `src/store/`).

### 2.3 Allowlist פרסונות בצד השרת (`src/server/personas/allowlist.ts`)
- הגדרת הפרסונות המותרות בצד השרת בלבד (`agent-general` כברירת מחדל, `agent-research`) וחשיפת שדות תצוגה בטוחים בלבד ב-`GET /api/personas` (`id`, `name`, `description`, `isDefault`, `capabilities`).
- `POST /api/chats` דוחה מזהה פרסונה לא מורשה (`400 invalid_persona`), ו-`POST /api/chat` מאמת התאמת `personaId` מול `chat.personaId` (`409 conflict`).

### 2.4 הזדהות יחידה (`AUTH_MODE=local`, Fail-Closed) והגנה כפולה
- `src/server/auth/config.ts`: מאמת `AUTH_MODE=local`, פורמט `APP_AUTH_PASSWORD_HASH` (`scrypt:<saltHex>:<hashHex>`), אורך `APP_SESSION_SECRET` (לפחות 32 תווים), `APP_SESSION_TTL_SECONDS`, ו-`APP_COOKIE_SECURE` (ברירת מחדל `true`). ללא תצורה תקינה המערכת עוברת אוטומטית למצב חסום (`503 auth_not_configured` / הפניה ל-`/login?error=auth_not_configured`).
- `scripts/hash-password.mjs` ו-`src/server/auth/password.ts`: יצירת ואימות hash ב-`scrypt` (`N=16384, r=8, p=1`) עם השוואה קבועת-זמן (`crypto.timingSafeEqual`).
- `src/server/auth/session.ts`: token חתום ב-`HMAC-SHA256` בתוך cookie בשם `n8n_chat_session` עם `HttpOnly`, `SameSite=Lax`, ו-`Secure` (מופעל כברירת מחדל).
- `src/server/auth/rate-limit.ts`: הגבלת כישלונות התחברות (5 כישלונות לכתובת IP / 10 גלובליים בחלון של 15 דקות -> `429 rate_limited` + כותרת `Retry-After`).
- `src/proxy.ts` + `src/server/auth/require-auth.ts`:
  - אכיפה כפולה: סינון כלל הדפים ונתיבי ה-API ב-`src/proxy.ts` (למעט `/api/health`, `/api/auth/login`, `/api/auth/logout`, `/login`), **ובנוסף** קריאה מפורשת ל-`requireAuth(req)` בראש כל Route Handler (כולל `/api/parse-pdf`, `/api/personas`, `/api/chats/**`, `/api/chat`).
  - בדיקת Same-Origin (`verifySameOrigin`) בפעולות משנות מצב להגנה מפני CSRF (`403 forbidden_origin`).
- `src/app/login/page.tsx`, `src/app/login/login-form.tsx`, וכפתור `Sign out` ב-`src/components/header/header.tsx`.
- `.env.example` כולל ערכי placeholder שאינם עוברים ולידציה, כך שהעתקה ללא עריכה נשארת `fail-closed`.

---

## 3. עמידה בכללי `AGENTS.md`

- `src/components/ui/**` — ללא שינוי.
- `src/hooks/use-mobile.ts` — ללא שינוי.
- `src/lib/themes/tweakcn-presets.ts` — ללא שינוי.
- `package.json`, `package-lock.json`, `LICENSE` — ללא שינוי, ולא התווסף framework בדיקות חדש.
- `chatRepo` ממשיך להיות מיובא אך ורק מתוך `src/store/`.

---

## 4. תוצאות אימות ובדיקות

### 4.1 בדיקות קוד ובנייה (לאחר העריכה האחרונה)
- `npx tsc --noEmit` — עבר ללא שגיאות (exit code `0`).
- `npm run lint` (`eslint`) — עבר ללא שגיאות (exit code `0`).
- `npm run build` — עבר בהצלחה (exit code `0`).
- `docker compose -p n8nchat_cp2_test build app` — בניית תדמית הייצור הושלמה בהצלחה (`111.7s`).

### 4.2 אימות אבטחה ותצורת ברירת מחדל בקונטיינר מבודד
1. **מצב `Fail-Closed` עם `.env.example` לא ערוך:**
   - `GET /api/health` -> `200 {"status":"ok"}`
   - `GET /api/chats`, `GET /api/personas`, `POST /api/chat`, `POST /api/parse-pdf` -> `503 {"code":"auth_not_configured"}`
   - `GET /chat` -> `307` אל `/login?error=auth_not_configured`
2. **בדיקת דגל `Secure` בברירת מחדל (`APP_COOKIE_SECURE=true`):**
   - `POST /api/auth/login` עם סיסמה נכונה החזיר כותרת `Set-Cookie` הכוללת: `n8n_chat_session=...; Path=/; Max-Age=604800; Secure; HttpOnly; SameSite=lax`.

### 4.3 אימות API מלא, Rate Limit, CSRF, Allowlist, עימוד ו-Restart ב-Docker Compose (`127.0.0.1:3102`)
*(בדיקה מבודדת עם `APP_COOKIE_SECURE=false` עבור HTTP מקומי בלבד)*
1. **חסימת גישה לא מאומתת:**
   - `GET /`, `GET /chat` -> `307` אל `/login`.
   - `GET /api/chats`, `POST /api/chats`, `GET /api/personas`, `POST /api/chat`, `POST /api/parse-pdf` -> `401 {"code":"unauthorized"}`.
2. **Rate Limit ו-Same-Origin CSRF:**
   - 5 ניסיונות כניסה שגויים מאותה כתובת (`X-Real-IP: 198.51.100.10`) החזירו `401`, והניסיון ה-6 החזיר `429 {"code":"rate_limited"}` עם כותרת `Retry-After`.
   - שליחת `POST /api/chats` עם cookie תקין וכותרת `Origin: https://evil.example` החזירה `403 {"code":"forbidden_origin"}`.
3. **מסד נקי מבקרה 1, Allowlist ובידוד סשנים:**
   - `GET /api/chats` על volume חדש החזיר `{"chats":[],"nextCursor":null,"hasMore":false}` (אפס שיחות דמה).
   - `GET /api/personas` החזיר שתי פרסונות (`agent-general`, `agent-research`) עם שדות תצוגה בטוחים בלבד (`id`, `name`, `description`, `isDefault`, `capabilities`).
   - `POST /api/chats` עם `personaId: "evil-agent"` -> `400 {"code":"invalid_persona"}`.
   - `POST /api/chat` עם `personaId` לא תואם לשיחה -> `409 {"code":"conflict"}`.
   - שליחה כפולה עם אותו `clientRequestId` החזירה זוג הודעות יחיד (ללא כפילות ב-SQLite).
4. **CRUD, עימוד, `Clear history` ו-`Logout`:**
   - אומתו `PATCH` (נעיצה + שינוי שם), עימוד הודעות (`limit=2` + `beforeSeq`), עימוד שיחות (`limit=1` + `nextCursor`), ניקוי שיחה (`POST /api/chats/:chatId/clear` איפס הודעות והחליף `sessionId` ל-UUID חדש), והתנתקות (`POST /api/auth/logout` מחק את ה-cookie כך שקריאה עוקבת ל-`/api/chats` החזירה `401`).
5. **התמדה לאחר אתחול קונטיינר (`docker compose restart app`):**
   - לאחר אתחול מלא והתחברות מחדש נשמרו במלואם כותרת השיחה, מצב `pinned: true`, מזהי `sessionId`, וכל ההודעות.

### 4.4 אימות דפדפן בשני הקשרים נפרדים (`local-pw-runner:trixie`)
1. **הקשר 1 (מכשיר ראשון):** ניקיון מפתחות `localStorage` ישנים (`chatList`, `chatCurrentID`, `persona-store`, `ms_*`), הפניה מ-`/chat` ל-`/login`, התחברות עם סיסמה, ושליחת הודעה בעברית עם קוד מוטבע (`sync-check`). אומת שב-`localStorage` נותר רק `THEME_PRESET_CSS`.
2. **הקשר 2 (מכשיר שני נקי):** ניסיון גישה ל-`/chat` הופנה ל-`/login`; לאחר התחברות הופיעו אוטומטית השיחה המוצמדת וההודעה עם `sync-check` שנשלחה מהמכשיר הראשון.
3. **בדיקת פריסה ורספונסיביות:**
   - דסקטופ (`1440×900`): `overflow: false` (`scrollWidth: 1440`, `innerWidth: 1440`).
   - מובייל (`390×844`): `overflow: false` (`scrollWidth: 390`, `innerWidth: 390`).

### 4.5 גיבוי, שחזור וניקיון לוגים
1. הופעל גיבוי חם בזמן ריצה לפי [`docs/BACKUP_RESTORE_HE.md`](./BACKUP_RESTORE_HE.md) (`sqlite3 /data/chat.sqlite ".backup ..."`).
2. בדיקת תקינות (`sqlite3 -readonly ... "PRAGMA integrity_check;"`) החזירה `ok`.
3. בוצעה מחיקת שיחה דרך `DELETE /api/chats/:id` (אימות `404`), עצירת השירות, שחזור מקובץ הגיבוי (ניקוי `-wal`/`-shm` והרשאות `1001:1001`), והפעלה מחדש — השיחה חזרה בשלמותה.
4. בדיקת `docker compose logs` אישרה אפס דליפה של סיסמאות, session cookies, סודות או תוכן שיחות ללוגים.
5. בסיום הבדיקות בוצע ניקוי מלא (`docker compose -p n8nchat_cp2_test down -v` ומחיקת תיקיית הבדיקה הזמנית).

---

## 5. צילומי מסך מאימות בקרה 2

הצילומים נשמרו בתיקייה [`docs/images/checkpoint-2/`](./images/checkpoint-2/):

- [מסך התחברות מינימלי (`/login`)](./images/checkpoint-2/login-page.png)
- [מכשיר שני מסונכרן מ-SQLite (שיחה מוצמדת + הודעה מעורבת עברית וקוד)](./images/checkpoint-2/second-device-synced.png)

---

## 6. שער עצירה

העבודה עוצרת כאן בבקרה 2 (ללא מיזוג של PR #1, PR #2 או PR #3, ללא פריסה, ללא שינוי ב-n8n הפעיל וללא תחילת בקרה 3) עד להשלמת בדיקת שמעון ולאישור מפורש של דוד.
