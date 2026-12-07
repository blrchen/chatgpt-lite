# תכנון טכני ומפת שימור UX — בקרה 0

סטטוס: ממתין לבדיקת שמעון ואישור דוד · 2026-12-07
בסיס קוד נבדק: `dzisu/n8n-agent-chat-lite` (`main`, קומיט `a99a029`) · מקור דרישות: `docs/PRODUCT_REQUIREMENTS_HE.md`
מגיש: שוקי · היקף שלב זה: תכנון ארכיטקטוני ומפת UX בלבד (ללא שינויי קוד)

---

## 1. תמונת מצב ועקרונות מנחים

הריפו מבוסס על `blrchen/chatgpt-lite` (Next.js `16.2.1`, React `19.2.4`, AI SDK v6 `@ai-sdk/react` + `ai`, Zustand, Tailwind v4, shadcn/ui, `output: 'standalone'`).
כיום האפליקציה שומרת שיחות, הודעות ופרסונות ב־`localStorage` (`chat-repository.ts`, `persona-store.ts`), ושולחת את כל מערך ההודעות + `prompt` מן הדפדפן אל `/api/chat` שמדבר ישירות עם OpenAI/Azure.

במעבר לסוכני n8n נשמרים העקרונות הבאים:
- **שימור UX מקורי:** אותו סרגל `Pinned / Recent`, אותה זרימת שיחות ופרסונות, ואותם פקדים — עם תיקוני עברית ו־RTL נקודתיים בלבד וללא עיצוב מחדש.
- **עצמאות מלאה מ־Cloudflare:** פריסה ב־Docker על שרת בבעלות דוד, עם SQLite על volume מתמיד.
- **בידוד מוחלט מהמערכת הפעילה:** פיתוח ובדיקות בנפרד מהאתר הפעיל ומה־workflows הקיימים; אפס סודות, כתובות webhook פרטיות או נתוני שיחה בריפו או בלוגים.
- **שימור רישיון וייחוס:** קובץ `LICENSE` (MIT) והייחוס ל־`blrchen/chatgpt-lite` נשמרים ללא שינוי.

---

## 2. ארכיטקטורת Docker ופריסה

### 2.1 רכיבים וטופולוגיית רשת
```text
[Browser (Desktop / Mobile)]
        │ HTTPS (TLS)
        ▼
[Reverse Proxy + Auth (Caddy / Nginx / Traefik)]
        │ HTTP פנימי בלבד (Docker network / 127.0.0.1)
        ▼
[Next.js Standalone App Container (node:22-alpine, port 3000, USER nextjs:1001)]
   ├── SQLite DB על Named Volume: /data/chat.sqlite (+ WAL)
   ├── קובץ קונפיגורציית סוכנים Read-Only (מחוץ לריפו): /config/agents.json (או env)
   └── HTTPS יוצא בלבד אל n8n Webhooks מאושרים (Allowlist)
```

### 2.2 פירוט קונטיינר ו־Compose (לבקרה 2)
- **בסיס Image:** שמירת `node:22-alpine` הקיים ב־`Dockerfile` (`output: 'standalone'`).
- **דרייבר SQLite:** המלצה ל־`better-sqlite3` (יציב, סינכרוני, תומך WAL וטרנזקציות ללא דגל experimental). שלב `deps` ב־`Dockerfile` יכלול כלי בנייה (`python3 make g++`) כך ש־`runner` יישאר רזה; הוספת `'better-sqlite3'` ל־`serverExternalPackages` ב־`next.config.ts`.
  *(חלופה ללא תלויות חיצוניות: `node:sqlite` המובנה ב־Node 22 — אך עדיין מסומן experimental בגרסאות Node 22 ולכן עדיף `better-sqlite3` אלא אם דוד יעדיף אפס native build).*
- **התמדת נתונים:** יצירת תיקיית `/data` ב־`Dockerfile` בבעלות `nextjs:nodejs` (UID/GID `1001`) והצמדת named volume (`chat_data:/data`) ב־`docker-compose.yml`.
- **חשיפת פורטים:** מיפוי פיתוח ל־`127.0.0.1:3000:3000` בלבד (לעולם לא `0.0.0.0:3000` חשוף לאינטרנט).
- **סודות בזמן הרצה בלבד:** `docker-compose.yml` יטען משתני סביבה מקובץ `.env` מקומי שאינו ב־git (או `env_file`), ובריפו יישמר רק `.env.example` עם ערכי דמה.
- **Healthcheck:** נתיב `/api/health` פנימי המחזיר `200 { "status": "ok" }` לאחר בדיקת `SELECT 1` מול SQLite, ללא חשיפת פרטי תצורה או נתיבי webhook.

### 2.3 גיבוי ושחזור SQLite (WAL-Safe)
- מסד הנתונים יפעל ב־`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;`.
- **גיבוי חם בטוח (ללא העתקה גולמית של קובץ פתוח):** הרצת `sqlite3 /data/chat.sqlite ".backup '/backups/chat-YYYYMMDD-HHMMSS.sqlite'"` (או `VACUUM INTO`) מתוך קונטיינר תחזוקה/פקודת Docker מתועדת.
- **שחזור:** עצירת קונטיינר האפליקציה, אימות קובץ הגיבוי (`PRAGMA integrity_check`), החלפת `/data/chat.sqlite` ומחיקת קובצי `-wal`/`-shm` ישנים, והפעלת הקונטיינר מחדש.

---

## 3. סכמת מסד הנתונים (SQLite) ומודל נתונים

### 3.1 טבלאות ואינדקסים

```sql
CREATE TABLE chats (
  id          TEXT PRIMARY KEY,              -- UUID שנוצר בשרת
  persona_id  TEXT NOT NULL,                 -- מזהה סוכן מתוך ה-allowlist בשרת
  session_id  TEXT NOT NULL UNIQUE,          -- UUID יציב וייחודי לשיחה (נוצר בשרת)
  title       TEXT NOT NULL,                 -- כותרת מוצגת בסרגל
  pinned      INTEGER NOT NULL DEFAULT 0,    -- 0 / 1
  created_at  TEXT NOT NULL,                 -- ISO-8601 UTC
  updated_at  TEXT NOT NULL                  -- ISO-8601 UTC
);

CREATE INDEX idx_chats_pinned_updated
  ON chats (pinned DESC, updated_at DESC, id DESC);

CREATE TABLE messages (
  id                TEXT PRIMARY KEY,        -- UUID
  chat_id           TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,        -- מספר סידורי עולה בתוך השיחה
  role              TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  parts_json        TEXT NOT NULL,           -- JSON של ChatMessagePart[] (תואם UI קיים)
  text_content      TEXT NOT NULL DEFAULT '',-- טקסט נקי לעיבוד פנימי (לא נרשם ללוגים)
  client_request_id TEXT,                    -- מזהה אידמפוטנטיות מן הלקוח למניעת כפילויות
  status            TEXT NOT NULL DEFAULT 'completed'
                    CHECK (status IN ('pending', 'completed', 'failed', 'aborted')),
  created_at        TEXT NOT NULL,           -- ISO-8601 UTC
  UNIQUE (chat_id, seq)
);

CREATE INDEX idx_messages_chat_seq
  ON messages (chat_id, seq ASC);

CREATE UNIQUE INDEX idx_messages_chat_client_req
  ON messages (chat_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
```

### 3.2 עקרונות שמירה וטעינה מדורגת
- **שמירה מצטברת בלבד:** כל שליחה מבצעת `INSERT` לשורת הודעת משתמש ולשורת תשובת סוכן ועדכון `chats.updated_at` — לעולם לא שכתוב של כל השיחה.
- **עימוד וטעינה מדורגת (בלי לשנות את מבנה הסרגל והגלילה):**
  - `GET /api/chats?cursor=<updatedAt|id>&limit=30`: בעמוד הראשון מחזיר את כל ה־`pinned` + עמוד ראשון של `recent`, ומאפשר טעינת המשך מדורגת.
  - `GET /api/chats/:chatId/messages?beforeSeq=<seq>&limit=50`: טוען את 50 ההודעות האחרונות בפתיחת שיחה, ומאפשר טעינת הודעות מוקדמות יותר מעלה בלי לפגוע ב־`StickToBottom`.
- **הפרדה בין נתוני שיחה להעדפות תצוגה:**
  - `SQLite` הוא מקור האמת היחיד לשיחות, הודעות, `personaId` ו־`sessionId` — כך שמכשיר/דפדפן שני ו־restart של הקונטיינר רואים בדיוק את אותה היסטוריה.
  - `localStorage` יישמר אך ורק להעדפות UI לא־רגישות (ערכת נושא `app-store`, מצב סרגל, ואישור ניקוי) וללא שמירת הודעות או פרסונות כמקור אמת.

### 3.3 רישום פרסונות/סוכנים בצד השרת (Allowlist)
הסוכנים מוגדרים בצד השרת בלבד (קובץ JSON חיצוני מוגדר ב־`N8N_AGENTS_CONFIG_PATH` או משתנה `N8N_AGENTS_JSON`; בריפו רק `config/agents.example.json` עם ערכי דמה):

```json
[
  {
    "id": "agent-general",
    "name": "סוכן כללי",
    "description": "עוזר כללי לשאלות, סיכומים וכתיבה",
    "isDefault": true,
    "webhookUrl": "https://n8n.example.internal/webhook/dummy-general",
    "authHeaderName": "X-Webhook-Secret",
    "authTokenEnv": "N8N_SECRET_AGENT_GENERAL",
    "timeoutMs": 60000,
    "supportsStreaming": false,
    "supportsAttachments": false,
    "contextPolicy": { "mode": "none" }
  }
]
```

ה־API הפומבי (למשתמש המאומת) `GET /api/personas` מחזיר לדפדפן **רק** שדות תצוגה בטוחים: `id`, `name`, `description`, `isDefault`, `capabilities` (`{ streaming, attachments }`). כתובת `webhookUrl`, שמות headers וסודות לעולם לא נשלחים ללקוח.

---

## 4. מנגנון הזדהות למשתמש יחיד

כל האתר (`/`, `/chat`) וכל נתיבי ה־API (`/api/chat`, `/api/chats/**`, `/api/personas`, `/api/parse-pdf`) חייבים להיות מוגנים בהזדהות יחידה — ללא יוצא מן הכלל (למעט `/api/health` ברשת פנימית או `/login` ו־`/api/auth/login` בחלופה ב').

### חלופה א׳ (מומלצת — בהתאם לדרישה 2.4): הזדהות ב־Reverse Proxy מאובטח ב־TLS + שכבת אימות פנימית
- ה־Reverse Proxy (כגון Caddy / Nginx + Authelia / Authentik / Basic Auth מעל TLS) מגן על `/*` לפני שהבקשה מגיעה לקונטיינר.
- הקונטיינר מאזין רק ברשת Docker פנימית / `127.0.0.1` ולא נגיש ישירות מהאינטרנט.
- להגנת עומק (Defense in Depth): ה־Proxy מוסיף header פנימי קבוע (למשל `X-Internal-Proxy-Secret` + `X-Authenticated-User`) שהאפליקציה מאמתת ב־`proxy.ts` ובכל Route Handler מול משתנה סביבה `PROXY_AUTH_SHARED_SECRET`.
- **יתרונות:** אפס לוגיקת סיסמאות בקוד האפליקציה, אחיד עם תשתיות שרת קיימות, מאובטח ב־TLS.

### חלופה ב׳ (חלופה מלאה אם אין מנגנון Auth קיים ב־Reverse Proxy): התחברות יחידה מובנית באפליקציה
- סיסמת משתמש יחיד מוגדרת ב־env כ־hash (`APP_AUTH_PASSWORD_HASH`, scrypt/argon2id) + `APP_SESSION_SECRET` לחתימת cookie.
- מסך `/login` מינימלי, `POST /api/auth/login` (עם rate limit), `POST /api/auth/logout`, ו־cookie מסוג `HttpOnly; Secure; SameSite=Lax`.
- אכיפה כפולה:
  1. שכבת `proxy.ts` של Next.js 16 (המחליפה את `middleware.ts` — תאומת מול `node_modules/next/dist/docs/` לפני מימוש) שמפנה דפים ל־`/login` ומחזירה `401` לכל `/api/*` לא מאומת.
  2. קריאה מפורשת ל־`requireAuth(req)` בראש כל Route Handler (כולל `/api/parse-pdf`!) כדי למנוע עקיפה גם במקרה של שינוי ניתוב.

### מדיניות Fail-Closed
- ללא הגדרה תקינה של `AUTH_MODE` (`proxy` או `local`) והסודות הנדרשים לה בזמן ריצה (מחוץ למצב mock מבוקר של בקרה 1), השרת מסרב לבקשות (`401`/`503`) ואינו נפתח לציבור כפתרון זמני.

---

## 5. חוזה Webhook מול n8n

### 5.1 חוזה Client ↔ App Server (`/api/chat`)
הדפדפן **לא** שולח יותר `prompt` כמקור ניתוב, **לא** שולח `webhookUrl`, ו**לא** שולח את מערך ה־`messages` ההיסטורי.
במקום זאת `src/lib/chat-transport.ts` שולח:

```json
{
  "chatId": "uuid-of-chat",
  "personaId": "agent-general",
  "clientRequestId": "uuid-of-this-send-attempt",
  "message": {
    "text": "תוכן ההודעה הנוכחית",
    "parts": [{ "type": "text", "text": "תוכן ההודעה הנוכחית" }]
  }
}
```

אימותים מחייבים בצד השרת:
1. אימות זהות המשתמש (`requireAuth`).
2. טעינת השיחה מ־SQLite לפי `chatId`.
3. וידוא ש־`chat.persona_id` קיים ב־allowlist השרת, ואם נשלח `personaId` מן הלקוח — וידוא התאמה מוחלטת (`personaId === chat.persona_id`, אחרת `409`).
4. אימות אידמפוטנטיות לפי `(chat_id, client_request_id)`:
   - אם כבר `completed` — מחזיר את תשובת הסוכן שנשמרה בלי לשכפל הודעה ובלי לקרוא שוב ל־n8n.
   - אם `pending` — מחזיר `409 request_in_progress` למניעת קריאה מקבילה כפולה.
   - אם `failed` / `aborted` — ממחזר את שורת הודעת המשתמש הקיימת (ללא כפילות!) ומנסה שוב מול n8n.

### 5.2 חוזה App Server → n8n Webhook (בקשה)
- **Method & URL:** `POST <webhookUrl מתוך Allowlist בשרת בלבד>`
- **Headers:**
  - `Content-Type: application/json`
  - `<authHeaderName>: <secret מ־env>` (כגון `X-Webhook-Secret` או `Authorization: Bearer ...`)
  - `X-Idempotency-Key: <clientRequestId>`
  - `X-Request-Id: <serverRequestId>`
- **Body (ברירת מחדל — `contextPolicy.mode = "none"`):**

```json
{
  "version": 1,
  "agentId": "agent-general",
  "chatId": "uuid-of-chat",
  "sessionId": "uuid-of-session",
  "requestId": "uuid-of-this-send-attempt",
  "message": {
    "text": "תוכן ההודעה הנוכחית",
    "attachments": []
  },
  "timestamp": "2026-12-07T20:00:00.000Z"
}
```

### 5.3 חוזה n8n Webhook → App Server (תשובה)
- **תשובת JSON סטנדרטית (`200 OK`, ברירת מחדל):**
  ```json
  {
    "reply": "תשובת הסוכן ב-Markdown",
    "sources": [
      { "type": "url", "url": "https://example.com", "title": "כותרת אופציונלית" }
    ],
    "metadata": {
      "executionId": "optional-id"
    }
  }
  ```
  המתאם יתמוך באופן מבוקר גם בשמות השדות הנפוצים ב־n8n (`reply` / `output` / `text` / מערך עם איבר ראשון) ויבצע אימות מחמיר שהתקבל טקסט לא ריק; אחרת יחזיר שגיאת `upstream_invalid_response`.
- **Streaming אופציונלי:** אם סוכן מסומן `supportsStreaming: true` ומחזיר `text/event-stream` או NDJSON, השרת מזרים חלקים בזמן אמת; אחרת השרת מציג לדפדפן חיווי `thinking` בזמן ההמתנה ואז שולח את התשובה המלאה דרך אותו ערוץ `createUIMessageStreamResponse` של `@ai-sdk/react` כדי לשמר את מנוע ה־UI המקורי ללא שינוי.
- **שגיאות ו־Timeout:**
  - לכל סוכן `timeoutMs` מוגדר (ברירת מחדל 60 שניות), מקושר ל־`AbortSignal` של הבקשה.
  - בכשל HTTP (`4xx`/`5xx`), timeout או תשובה לא תקינה: הודעת המשתמש נשמרת בסטטוס `failed` (לא אובדת!), לא מוצגת הצלחה שגויה, וה־UI מציג שגיאה נקייה המאפשרת retry בטוח עם אותו `clientRequestId`.
  - לעולם לא נחשפים לדפדפן כתובת ה־webhook, גוף שגיאה גולמי של n8n או headers פנימיים.

---

## 6. בידוד זיכרון בין שיחות ומדיניות העברת הקשר

1. **שיחה חדשה = `sessionId` חדש בצד השרת:** לחיצה על `New chat` או בחירת פרסונה ב־`Persona Library` קוראת ל־`POST /api/chats` שמייצר `id` ו־`session_id` (UUID v4) חדשים בשרת. שיחות קודמות נשמרות ואינן משתתפות בהקשר של השיחה החדשה.
2. **המשך שיחה קיימת:** בחירת שיחה מהסרגל טוענת את הודעותיה וממשיכה תחת אותו `session_id` ואותו `persona_id`.
3. **אין `/new` ואין איפוס אוטומטי:** טקסט `/new` נשלח כהודעה רגילה אם הוקלד; רענון/פתיחה מחדש של האתר אינה מאפסת שיחה או `session_id`.
4. **ללא חלון קשיח של 5 חילופי דברים וללא שליחת היסטוריה מהדפדפן:** כברירת מחדל (`contextPolicy.mode = "none"`) נשלחים רק `message` הנוכחי ו־`sessionId`, ו־n8n מנהל את זיכרון השיחה לפי `sessionId`.
5. **מדיניות הקשר אופציונלית ל־workflow שזקוק להיסטוריה מצורפת:** אם workflow מסוים ב־n8n אינו שומר זיכרון משלו, ניתן להגדיר **בצד השרת בלבד** עבור אותו סוכן `contextPolicy: { mode: "recent_turns", maxTurns: N, maxChars: M }`. במקרה כזה השרת שולף **מ־SQLite של אותה שיחה (`chat_id`) בלבד** את `N` החילופים האחרונים שהושלמו ומצרף אותם בשדה `context.messages`. שיחות אחרות לעולם לא ייכללו.
6. **דרישת תיאום בצד n8n (לקראת בקרה 3):** כל node זיכרון ב־workflow (כגון Simple/Postgres/Redis Chat Memory) חייב להשתמש ב־`={{ $json.sessionId }}` כמפתח סשן (ולא במזהה קבוע או מזהה משתמש כללי), כדי שזיכרון של שיחה אחת לא יזלוג לאחרת.

---

## 7. סיכוני אבטחה ואמצעי הגנה

| סיכון | תרחיש תקיפה / כשל | אמצעי הגנה בתכנון |
|---|---|---|
| **SSRF / שינוי יעד Webhook** | לקוח מנסה להזריק `webhookUrl` או מזהה סוכן לא מורשה | אין שדה `webhookUrl` ב־API; פתרון יעד אך ורק מול Allowlist בצד השרת + אימות `personaId === chat.persona_id`. |
| **עקיפת ניתוב דרך עריכת שם/Prompt** | שינוי שם או prompt ב־DOM/DevTools | `prompt` ושם פרסונה מהדפדפן מתעלמים לחלוטין בשרת; הניתוב נקבע לפי `chats.persona_id` בלבד. |
| **API לא מוגן (כולל `/api/parse-pdf`)** | קריאה ישירה לנתיבי API בעקיפת ה־UI | הגנת הזדהות על כלל הנתיבים ב־Reverse Proxy + `proxy.ts` + `requireAuth()` בכל Route Handler, fail-closed. |
| **חשיפת סודות בריפו או בלוגים** | דליפת webhook URL, token או תוכן שיחות ל־git/stdout | אפס סודות בריפו (`.env.example` ו־`agents.example.json` דמה בלבד); לוגים מובנים ללא גוף הודעות, ללא tokens וללא URL מלא. |
| **חשיפת קונטיינר / SQLite** | האזנה ציבורית לפורט 3000 או קובץ DB פתוח | האזנה ל־`127.0.0.1`/רשת Docker פנימית בלבד; קובץ SQLite ב־volume ייעודי בהרשאות `1001:1001`. |
| **CSRF / קריאות מאתר חיצוני** | שימוש ב־session cookie מאתר צד ג׳ | `SameSite=Lax` + בדיקת `Origin`/`Host` בפעולות משנות מצב (`POST`/`PATCH`/`DELETE`). |
| **הודעות כפולות ב־Retry / לחיצה כפולה** | רשת איטית גורמת לשליחה חוזרת של אותה הודעה | `clientRequestId` עם `UNIQUE INDEX (chat_id, client_request_id)` ו־`X-Idempotency-Key` אל n8n. |
| **XSS דרך תשובת Markdown** | סוכן מחזיר HTML/סקריפט בתשובה | שימור `react-markdown` הקיים ללא `rehype-raw`, שמירת `rel="noopener noreferrer"` בקישורים ואימות פרוטוקול (`http/https`). |
| **זליגת מידע ישן ב־`localStorage`** | מעבר מכשיר או שאריות הודעות בדפדפן | ביטול שמירת שיחות והודעות ב־`localStorage`; `SQLite` הוא מקור האמת היחיד. |

---

## 8. מפת שימור UX והכרעות פתוחות לאישור דוד לפני קוד

### 8.1 טבלת מיפוי יכולות קיימות ב־ChatGPT Lite

| יכולת קיימת במקור | קבצים רלוונטיים | סטטוס מול n8n | דרוש אישור / הכרעת דוד? |
|---|---|---|---|
| **סרגל שיחות `Pinned / Recent`** (שינוי שם, נעיצה, מחיקה, פתיחה/סגירה, נייד) | `sidebar.tsx`, `sidebar-chat-groups.tsx`, `sidebar-chat-item.tsx`, `use-sidebar-chats.ts` | **נשמר במלואו** (מקור נתונים עובר ל־SQLite דרך `chatRepo`, ללא קיבוץ לפי סוכן) | לא (מאושר בדרישות) |
| **כפתור `New chat` בסרגל** | `sidebar.tsx`, `use-sidebar-chats.ts`, `chat-store.ts` | **נשמר עם התאמה:** פותח שיחה חדשה בשרת עם `sessionId` חדש מול סוכן ברירת המחדל ב־allowlist | לא (מאושר בדרישות) |
| **חלון `Persona Library` ובחירת פרסונה (`Start`)** | `persona-panel.tsx`, `chat-page-client.tsx` | **נשמר עם התאמה:** מציג סוכנים מ־`GET /api/personas`, חיפוש מקומי נשמר, `Start` יוצר שיחה חדשה עם `sessionId` חדש | לא (מאושר בדרישות) |
| **יצירה, עריכה ומחיקה של פרסונות (`Create persona`, `Edit`, `Delete`, `PersonaModal`)** | `persona-panel.tsx`, `persona-modal.tsx`, `persona-store.ts` | **פער מול Allowlist שרת** (ראו החלטה 1 להלן) | **כן — הכרעת דוד נדרשת** |
| **צרופות (תמונות + PDF/CSV/Excel/TXT/MD) וכפתור Paperclip + `/api/parse-pdf`** | `composer-toolbar.tsx`, `use-file-attachments.ts`, `lib/file-parser.ts`, `api/parse-pdf/route.ts` | **פער מול אינטגרציית n8n טקסטואלית ראשונית** (ראו החלטה 2 להלן) | **כן — הכרעת דוד נדרשת** |
| **קלט קולי (מיקרופון — Web Speech API)** | `composer-toolbar.tsx`, `use-voice-recognition.ts` | **ממשיך לעבוד** (רץ בדפדפן ומזין טקסט לתיבת ההודעה). התאמה נקודתית: תמיכה ב־`he-IL` (לצד שפת הדפדפן) | לא (למעט אישור ברירת מחדל לשפת זיהוי — ראו החלטה 3) |
| **חיפוש** (שני מנגנונים נפרדים במקור!) | `persona-panel.tsx` + `api/chat/route.ts` (`web_search_preview`) + `message-sources-view.tsx` | 1. חיפוש ב־Persona Library — **ממשיך לעבוד במלואו**. 2. `web_search_preview` של OpenAI מוחלף ב־n8n; תצוגת `Sources` ב־`Message` **נשמרת** ותוצג אם n8n יחזיר `sources` | **כן — אישור שקיפות פער** (ראו החלטה 4) |
| **Streaming וחיוויי המתנה (`thinking` / `streaming` / `StreamingCursor`)** | `use-chat-session.ts`, `message.tsx`, `api/chat/route.ts` | **נשמר ב־UI:** מצב `thinking` פועל בזמן המתנה ל־n8n; זרימה חלקית בזמן אמת רק אם ה־workflow תומך בה (ראו החלטה 5) | **כן — אישור התנהגות** (ראו החלטה 5) |
| **עצירת תשובה (`Stop generating`)** | `composer-toolbar.tsx`, `use-chat-session.ts`, `api/chat/route.ts` | **נשמר עם מגבלת n8n גלויה:** מבטל את בקשת ה־HTTP בצד השרת ולא שומר תשובה פגומה, אך אינו מבטיח עצירת ריצה פנימית שכבר רצה ב־n8n (ראו החלטה 6) | **כן — אישור שקיפות פער** (ראו החלטה 6) |
| **כפתור `Clear history` בסרגל הכלים של ה־Composer** | `chat-composer.tsx`, `composer-toolbar.tsx`, `use-chat-session.ts` | **פער בידוד זיכרון מול `sessionId`** (ראו החלטה 7 להלן) | **כן — הכרעת דוד נדרשת** |
| **כותרת שיחה אוטומטית מהודעה ראשונה** | `chat-store.ts` (`deriveConversationTitleIfNeeded`) | במקור גוזר כותרת מ־4 מילים ראשונות רק ב־`DefaultPersona`; בשאר הפרסונות נשאר שם הפרסונה בלבד | **כן — העדפת דוד** (ראו החלטה 8) |
| **עברית ו־RTL נקודתי** | `message.tsx`, `markdown.tsx`, `composer-textarea.tsx`, `sidebar-chat-item.tsx`, `persona-panel.tsx`, `globals.css` | **התאמה נקודתית בבקרה 1:** שמירת פריסת LTR חיצונית, הוספת `dir="auto"` באזורי טקסט/קלט/כותרות, שמירת `dir="ltr"` ו־`unicode-bidi: isolate` לקוד, URL ומספרים | לא (יאומת חזותית בבקרה 1) |
| **העתקת הודעה/קוד, ערכות נושא, Dark/Light, קישור GitHub, קיצורי מקלדת** | `header.tsx`, `message.tsx`, `markdown.tsx`, `app-store.ts` | **נשמרים במלואם** (`DeferredAnalytics` כבוי אוטומטית מחוץ ל־Vercel) | לא |

### 8.2 פירוט ההכרעות הנדרשות מדוד לפני מעבר לבקרה 1

1. **יצירה, עריכה ומחיקה של פרסונות (`PersonaPanel` / `PersonaModal`):**
   - *הפער:* במקור המשתמש יוצר/עורך/מוחק פרסונות ב־`localStorage` (שם + system prompt). מול n8n, הפרסונות הן סוכנים מורשים מה־allowlist בשרת ואי אפשר ליצור בדפדפן סוכן חדש שמצביע ל־webhook.
   - *חלופה א׳ (מומלצת):* להציג את `Persona Library` לקריאה ובחירה בלבד (`Start` + חיפוש), ולהסתיר את כפתורי `Create persona`, `Edit` ו־`Delete` (עם טקסט משנה ברור שהסוכנים מנוהלים בתצורת השרת).
   - *חלופה ב׳:* להשאיר כפתור `Edit` המאפשר עריכת שם תצוגה/תיאור מקומיים בלבד (בלי לשנות ניתוב), ולהסתיר `Create` ו־`Delete`.
   - *מחיר שינוי:* חלופה א׳ פשוטה, נקייה ומונעת בלבול; חלופה ב׳ מוסיפה טבלת override ב־SQLite.

2. **צרופות (קבצים ותמונות) ו־`/api/parse-pdf`:**
   - *הפער:* האינטגרציה הראשונית מול n8n נבדקת בטקסט, ולא כל workflow מקבל קבצים/תמונות.
   - *חלופה א׳ (מומלצת ל־MVP):* לשמור את כפתור הצרופות גלוי אך מושבת (disabled) עם tooltip ברור (`"Attachments are not enabled for this agent yet"`) עבור סוכנים שבהם `supportsAttachments: false`, ולהפעיל בעתיד per-agent בלי שינוי UI. בנוסף, נתיב `/api/parse-pdf` נשאר מוגן ב־auth (או מוחזר `501` כשאין סוכן תומך צרופות).
   - *חלופה ב׳:* לאפשר כבר בבקרה 3 צירוף מסמכי טקסט (`txt/md/csv/xlsx/pdf`) שחולצו לטקסט והעברתם בשדה `message.attachments` לסוכנים שמסומנים `supportsAttachments: true`, ולחסום תמונות בלבד עד תמיכת workflow.
   - *מחיר שינוי:* חלופה א׳ שומרת על MVP ממוקד ונקי בלי הסרה שקטה; חלופה ב׳ מרחיבה את היקף בדיקות בקרה 3.

3. **שפת זיהוי קול (`use-voice-recognition.ts`):**
   - *המצב:* המיקרופון עובד בדפדפן בלבד (Web Speech API) ולכן נשאר פעיל מול n8n. כיום הוא בוחר `navigator.language || document.documentElement.lang || 'en-US'`.
   - *המלצה:* להשאיר `navigator.language` כברירת מחדל עם fallback ל־`he-IL` (או הגדרת `he-IL` מפורשת אם הדפדפן של דוד מוגדר באנגלית אך ההכתבה בעברית). נדרש אישור קצר האם להעדיף `he-IL` קבוע או `navigator.language`.

4. **חיפוש אינטרנט (`web_search_preview`) ומקורות (`Sources`):**
   - *הפער:* ב־`api/chat/route.ts` המקורי מופעל כלי `web_search_preview` של OpenAI/Azure. מול n8n אין הפעלה של OpenAI מהאפליקציה — יכולת חיפוש רשת היא אחריות ה־workflow ב־n8n.
   - *המלצה:* לשמר את רכיבי תצוגת המקורות (`SourcesToggle`, `SourcesList`, `InlineCitationBadge`) כך שאם סוכן n8n מחזיר `sources[]` בתשובה הם יוצגו כבמקור, וכאשר אינו מחזיר — לא מוצג פקד מיותר. אין פקד חיפוש גלוי שמוסר (החיפוש ב־`Persona Library` ממשיך לעבוד כרגיל).

5. **Streaming (זרימת תשובה):**
   - *המצב:* הדפדפן (`useChat`) ממשיך לקבל UI Message Stream מ־`/api/chat`, כך שחיווי ה־`thinking` והעיצוב נשמרים.
   - *המלצה:* כברירת מחדל סוכני n8n יעבדו במצב Request/Response JSON (`thinking` בזמן ההמתנה -> הצגת התשובה המלאה), ועבור סוכנים שיוגדרו `supportsStreaming: true` בשרת נתמוך בהזרמת chunks בזמן אמת.

6. **עצירת תשובה (`Stop generating`):**
   - *הפער:* לחיצה על Stop מבטלת את חיבור ה־HTTP ל־`/api/chat`, והשרת מפעיל `AbortController.abort()` על הקריאה ל־n8n ומסמן את הניסיון כ־`aborted` בלי לשמור הודעת assistant חלקית/ריקה. עם זאת, ב־n8n ביטול חיבור HTTP אינו עוצר בהכרח workflow שכבר רץ ברקע.
   - *המלצה:* לשמר את כפתור Stop עם ביטול מלא בצד הצ׳אט והשרת, ולהכיר מראש במגבלת n8n בצד השרת המרוחק.

7. **כפתור `Clear history` בתוך שיחה (`ComposerToolbar`):**
   - *הפער:* במקור `Clear history` מוחק את הודעות השיחה ומשאיר את אותו `chatId`. מול n8n, מחיקת הודעות בלי החלפת `sessionId` תגרום לזליגת זיכרון ישן מ־n8n אל שיחה שנראית ריקה!
   - *חלופה א׳ (מומלצת):* לשמר את הכפתור, אך בעת אישור ניקוי בשרת (`POST /api/chats/:chatId/clear`) למחוק את ההודעות **וגם לסובב (rotate) ל־`session_id` חדש** ב־SQLite כדי להבטיח בידוד זיכרון מלא גם ב־n8n.
   - *חלופה ב׳:* להשבית/להסיר בגלוי את `Clear history` ולהשתמש ב־`New chat` + מחיקת שיחה מהסרגל (בפרט לאור הרצון להימנע ממחיקות מיותרות).

8. **גזירת כותרת שיחה אוטומטית (Auto-title):**
   - *המצב:* במקור כותרת השיחה נגזרת מ־4 המילים הראשונות של ההודעה הראשונה **רק** בפרסונת ברירת המחדל, בעוד שבפרסונות אחרות הכותרת נשארת שם הפרסונה.
   - *חלופה א׳:* לשמר במדויק את התנהגות המקור (שם הסוכן ככותרת, עם אפשרות `Rename` ידנית בסרגל).
   - *חלופה ב׳ (מומלצת לנוחות):* לגזור כותרת ראשונית מ־4 המילים הראשונות בכל פרסונה (למשל `"[שם סוכן]: <תקציר>"` או `"<תקציר>"`), כך שקל להבחין בין שיחות מרובות מול אותו סוכן בסרגל `Pinned/Recent` (בלי לשנות את מבנה הסרגל).

9. **בחירת מנגנון הזדהות ל־בקרה 2:**
   - לאשר האם בסביבת היעד של דוד כבר קיים Reverse Proxy עם Auth (חלופה א׳ בסעיף 4) או שנדרשת שכבת התחברות יחידה באפליקציה (חלופה ב׳).

---

## 9. מפת קבצים לשינוי לפי נקודות בקרה

### בקרה 1 — שימור UX ו־RTL מבודד (נתוני דמה בלבד, ללא DB/Auth/n8n)
- `src/components/chat/message.tsx` — הוספת `dir="auto"` להודעות משתמש ועוזר.
- `src/components/markdown/markdown.tsx` — תיקוני RTL נקודתיים ל־Markdown (`dir="auto"` לפסקאות/כותרות/רשימות/ציטוטים עם logical properties, ו־`dir="ltr"` + `unicode-bidi: isolate` ל־`pre`/`code`/טבלאות קוד).
- `src/components/chat/composer/composer-textarea.tsx` — `dir="auto"` לתיבת הקלט ויישור placeholder תואם.
- `src/components/chat/sidebar-chat-item.tsx`, `src/components/chat/sidebar-rename-dialog.tsx` — `dir="auto"` לכותרות שיחה ושינוי שם.
- `src/app/chat/persona-panel.tsx` — `dir="auto"` לשם/תיאור פרסונה, והתאמת נתוני דמה לשתי פרסונות (והסתרת/התאמת פעולות בהתאם להכרעת דוד בבקרה 0).
- `src/lib/chat-utils.ts` — פרסונות דמה לבקרה 1 בלבד.
- `src/app/globals.css` — כללי CSS נקודתיים ל־bidi (`unicode-bidi: isolate` ל־inline code, תיקון `text-start` בתוך `.markdown-body`).

### בקרה 2 — אחסון SQLite, API מדורג, Docker והזדהות
- `Dockerfile`, `docker-compose.yml` (חדש), `.env.example`, `next.config.ts` (`serverExternalPackages: [..., 'better-sqlite3']`).
- `src/server/db/sqlite.ts`, `src/server/db/schema.ts`, `src/server/db/chat-db.ts` (חדשים — מודולים עם `import 'server-only'`).
- `src/server/auth/require-auth.ts`, `src/proxy.ts` (חדש — לאחר אימות תחביר Next.js 16 ב־`node_modules/next/dist/docs/`), ואם נבחרה חלופה ב׳: `src/app/login/page.tsx`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`.
- `src/app/api/health/route.ts` (חדש).
- `src/app/api/personas/route.ts` (חדש).
- `src/app/api/chats/route.ts`, `src/app/api/chats/[chatId]/route.ts`, `src/app/api/chats/[chatId]/messages/route.ts` (חדשים; ו־`clear/route.ts` אם נבחרה חלופה א׳ בהחלטה 7).
- `src/app/api/parse-pdf/route.ts` — הוספת `requireAuth(req)` (והתאמה לפי החלטה 2).
- `src/store/chat-repository.ts`, `src/store/chat-store.ts`, `src/store/persona-store.ts`, `src/lib/types.ts` — מעבר מ־`localStorage` לקריאות API מדורגות תוך שמירת כלל הגבול ש־`chatRepo` מיובא **אך ורק** מתוך `src/store/`.
- `docs/BACKUP_RESTORE_HE.md` (חדש) — נהלי גיבוי ושחזור SQLite.

### בקרה 3 — מתאם n8n, Allowlist ובידוד הקשרים
- `config/agents.example.json` (חדש — דוגמת תצורה עם ערכי דמה בלבד).
- `src/server/n8n/agents-config.ts`, `src/server/n8n/client.ts`, `src/server/n8n/types.ts` (חדשים, `server-only`).
- `src/app/api/chat/schema.ts`, `src/app/api/chat/route.ts` — החלפת קריאת OpenAI/Azure ב־proxy מאובטח אל n8n עם allowlist, אידמפוטנטיות (`clientRequestId`), שמירה מצטברת ב־SQLite, ו־timeout/abort.
- `src/lib/chat-transport.ts`, `src/hooks/use-chat-session.ts`, `src/lib/errors.ts` — שליחת `chatId`, `personaId`, `clientRequestId` והודעה נוכחית בלבד; טיפול בשגיאה ו־retry ללא כפילות.
- `src/services/ai-provider.ts` — הוצאה משימוש / הסרה נקייה (אינו נדרש מול n8n).

### בקרה 4 — מוכנות לפריסה
- `README.md` (עדכון הוראות הרצה/Docker תוך שמירת ייחוס למקור ורישיון MIT), `docs/DEPLOYMENT_CHECKLIST_HE.md` (חדש — בדיקות אבטחה, רגרסיה, RTL, הפעלה ו־rollback).

---

## 10. השפעת `AGENTS.md` המקורי

| כלל ב־`AGENTS.md` | יישום בפרויקט |
|---|---|
| **Next.js 16 breaking changes (`node_modules/next/dist/docs/`)** | **נשמר במלואו.** לפני כתיבת קוד (ובפרט לפני `proxy.ts`, Route Handlers ו־`next.config.ts`) נבדוק את תיעוד Next.js `16.2.1` מתוך `node_modules/next/dist/docs/`. |
| **אין לערוך ידנית `src/components/ui/**` ו־`src/hooks/use-mobile.ts`** | **נשמר במלואו.** כל התאמות ה־UX/RTL יתבצעו בקובצי האפליקציה (`src/components/chat/**`, `src/components/markdown/**`, `src/app/globals.css`) ולא בקובצי shadcn. |
| **אין לערוך `src/lib/themes/tweakcn-presets.ts`** | **נשמר במלואו.** |
| **אין להוסיף framework בדיקות ללא אישור מפורש** | **נשמר במלואו.** בדיקות בכל שלב יתבססו על `npm run lint`, `npm run build`, בדיקות TypeScript, `curl`/סקריפטי אימות נקודתיים ובדיקות קבלה ידניות מתועדות. |
| **`chatRepo` לא מיובא מחוץ ל־`src/store/`** | **נשמר במלואו.** רכיבי UI ו־hooks יעבדו רק מול actions/selectors ב־`src/store/chat-store.ts`. |
| **Client-side persistence only** | **מוחרג במפורש לפי דרישת בעל המוצר (`PRODUCT_REQUIREMENTS_HE.md` סעיף 5):** אחסון צד־שרת ב־SQLite על Docker volume מחליף את `localStorage` עבור שיחות והודעות. |

---

## 11. סיכום נקודות לאישור דוד לפני מעבר לבקרה 1

כדי שנוכל לעבור בצורה נקייה ומדויקת לבקרה 1 (ולתכנן נכון את בקרות 2–3), נבקש את הכרעתך בנקודות הבאות (בסוגריים ההמלצה שלנו):

1. **ניהול פרסונות (`Create` / `Edit` / `Delete`):** חלופה א׳ — קריאה ובחירה בלבד מה־allowlist בשרת *(מומלץ)* / חלופה ב׳ — עריכת שם תצוגה בלבד.
2. **צרופות (Paperclip) ב־MVP:** חלופה א׳ — כפתור גלוי ומושבת עם הסבר לסוכנים שלא תומכים *(מומלץ)* / חלופה ב׳ — העברת טקסט ממסמכים כבר בבקרה 3.
3. **שפת קלט קולי (מיקרופון):** להשאיר `navigator.language` עם fallback ל־`he-IL` *(מומלץ)* / לקבע `he-IL`.
4. **כפתור `Clear history`:** חלופה א׳ — ניקוי הודעות + יצירת `sessionId` חדש *(מומלץ)* / חלופה ב׳ — השבתת הכפתור והסתמכות על `New chat` ומחיקת שיחה.
5. **כותרת שיחה אוטומטית:** חלופה א׳ — שימור מקור (שם הסוכן בלבד) / חלופה ב׳ — תקציר 4 מילים ראשונות בכל פרסונה *(מומלץ)*.
6. **מנגנון הזדהות לבקרה 2:** חלופה א׳ — Reverse Proxy TLS קיים + אימות header פנימי *(מומלץ)* / חלופה ב׳ — מסך התחברות יחיד מובנה באפליקציה.
7. **אישור שקיפות פערים:** מקובל עליך ש־`web_search_preview` מוחלף ב־n8n (עם שמירת תצוגת `Sources` אם יוחזרו), ש־Streaming פעיל כ־`thinking`->תשובה (או live אם ה־workflow תומך), וש־`Stop` מבטל בצד האפליקציה אך לא מבטיח עצירת ריצת רקע ב־n8n.
