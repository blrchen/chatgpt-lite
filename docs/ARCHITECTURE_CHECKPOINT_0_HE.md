# תכנון טכני ומפת שימור UX — בקרה 0

סטטוס: עודכן לאחר הערות בדיקת PR #1 — ממתין לבדיקה חוזרת של שמעון ולאישור סופי של דוד לפני בקרה 1 · 2026-12-07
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
- **דרייבר SQLite:** בבקרה 2 מומש השימוש ב־`node:sqlite` (`DatabaseSync`) המובנה ב־Node 22 בתוך `node:22-alpine` (`v22.23.5`) כדי לשמור על אפס תלויות native בבנייה (`python3`/`make`/`g++`), תוך שמירה מלאה על הסכמה, ה־WAL ו־PRAGMAs המתוכננים (`better-sqlite3` נשמרה כחלופה מתועדת).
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
  client_request_id TEXT,                    -- מזהה בקשת לקוח: מונע שורות כפולות ב-SQLite ומתאם אידמפוטנטיות רק מול workflow שאימת זאת
  status            TEXT NOT NULL DEFAULT 'completed'
                    CHECK (status IN ('pending', 'completed', 'failed', 'unknown', 'aborted')),
  created_at        TEXT NOT NULL,           -- ISO-8601 UTC
  UNIQUE (chat_id, seq)
);

CREATE INDEX idx_messages_chat_seq
  ON messages (chat_id, seq ASC);

CREATE UNIQUE INDEX idx_messages_chat_client_req
  ON messages (chat_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
```

הבחנה מחייבת בין מצבי שגיאה ב־`messages.status`:
- **`failed`:** כשל ודאי לפני הרצת לוגיקת ה־workflow ב־n8n (למשל אימות בקשה שנכשל או דחיית חיבור מיידית לפני שליחה).
- **`unknown`:** timeout, ניתוק קשר לאחר שליחת הבקשה, `502`/`503`/`504`, או תשובה קטועה/לא קריאה — מצב שבו n8n עלול להיות כבר במהלך ריצה או שהשלים את הביצוע ותשובתו אבדה.
- **`aborted`:** המשתמש עצר את ההמתנה (`Stop`); ייתכן שהריצה ב־n8n כבר החלה בצד המרוחק.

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
    "idempotencyVerified": false,
    "mayMutateState": true,
    "contextPolicy": { "mode": "none" }
  }
]
```

השדות `idempotencyVerified` (ברירת מחדל `false`; מותר להפעיל `true` רק לאחר מימוש ואימות E2E של מניעת כפילות בצד ה־workflow בבקרה 3) ו־`mayMutateState` (ברירת מחדל שמרנית `true` אלא אם הוכח שהסוכן לקריאה בלבד) הם שדות שרת פנימיים בלבד.
ה־API הפומבי (למשתמש המאומת) `GET /api/personas` מחזיר לדפדפן **רק** שדות תצוגה בטוחים: `id`, `name`, `description`, `isDefault`, `capabilities` (`{ streaming, attachments }`). כתובת `webhookUrl`, שמות headers, מדיניות פנימית וסודות לעולם לא נשלחים ללקוח.

---

## 4. מנגנון הזדהות למשתמש יחיד

כל האתר (`/`, `/chat`) וכל נתיבי ה־API (`/api/chat`, `/api/chats/**`, `/api/personas`, `/api/parse-pdf`) חייבים להיות מוגנים בהזדהות יחידה — ללא יוצא מן הכלל (למעט `/api/health` ברשת פנימית או `/login` ו־`/api/auth/login` בחלופה ב').

> **הכרעת שער ההזדהות בבקרה 2 (דוד ושמעון, 2026-12-08, [PR #2](https://github.com/dzisu/n8n-agent-chat-lite/pull/2#issuecomment-7506855514)):**
> מאחר שלא אומת Reverse Proxy קיים עם TLS + Auth המכסה את כלל נתיבי ה־API בסביבה הנוכחית, הוכרע לשלב א׳ לבחור ב**חלופה ב׳ (`AUTH_MODE=local`, `fail-closed`)** — כניסה מובנית מינימלית למשתמש יחיד. כדי לשמור על היקף שלב א׳, **`AUTH_MODE=proxy` אינו ממומש בשלב זה** (ללא שירות proxy ייעודי וללא אינטגרציה עם proxy חיצוני) ומתועד להלן כאפשרות עתידית בלבד. הגשת האתר ב־HTTP ללא TLS אינה פריסה מאושרת.

### חלופה א׳ (אפשרות עתידית בלבד — לא מומשה בשלב א׳): הזדהות ב־Reverse Proxy מאובטח ב־TLS + שכבת אימות פנימית
- חלופה זו תיבחר **רק אם יאומת** לפני בקרה 2 שבסביבת הפריסה קיים Reverse Proxy מאובטח ב־TLS עם מנגנון Auth זמין, ושהוא מגן על כלל האתר ועל **כל** נתיבי ה־API (`/api/chat`, `/api/chats/**`, `/api/personas`, `/api/parse-pdf` וכו׳) לפני שהבקשה מגיעה לקונטיינר.
- הקונטיינר מאזין רק ברשת Docker פנימית / `127.0.0.1` ולא נגיש ישירות מהאינטרנט.
- להגנת עומק (Defense in Depth): ה־Proxy מוסיף header פנימי קבוע (למשל `X-Internal-Proxy-Secret` + `X-Authenticated-User`) שהאפליקציה מאמתת ב־`proxy.ts` ובכל Route Handler (`requireAuth`) מול משתנה סביבה `PROXY_AUTH_SHARED_SECRET`.
- אם בסביבת הפריסה לא יאומת מנגנון Proxy + Auth המכסה את כלל נתיבי ה־API, **לא ממשיכים אוטומטית** אלא מציגים לדוד חלופה מלאה (כגון חלופה ב׳ להלן) לאישור לפני תחילת בקרה 2.

### חלופה ב׳ (נבחרה והוטמעה לבקרה 2 / שלב א׳): התחברות יחידה מובנית באפליקציה (`AUTH_MODE=local`)
- סיסמת משתמש יחיד מוגדרת ב־env כ־hash (`APP_AUTH_PASSWORD_HASH`, scrypt/argon2id) + `APP_SESSION_SECRET` לחתימת cookie.
- מסך `/login` מינימלי, `POST /api/auth/login` (עם rate limit), `POST /api/auth/logout`, ו־cookie מסוג `HttpOnly; Secure; SameSite=Lax`.
- אכיפה כפולה:
  1. שכבת `proxy.ts` של Next.js 16 (המחליפה את `middleware.ts` — תאומת מול `node_modules/next/dist/docs/` לפני מימוש) שמפנה דפים ל־`/login` ומחזירה `401` לכל `/api/*` לא מאומת.
  2. קריאה מפורשת ל־`requireAuth(req)` בראש כל Route Handler (כולל `/api/parse-pdf`!) כדי למנוע עקיפה גם במקרה של שינוי ניתוב.

### מדיניות Fail-Closed
- ללא הגדרה תקינה של `AUTH_MODE=local` והסודות הנדרשים לה בזמן ריצה (`APP_AUTH_PASSWORD_HASH`, `APP_SESSION_SECRET`), השרת מסרב לבקשות (`401`/`503`) ואינו נפתח לציבור כפתרון זמני.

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
   - אם `unknown` או `aborted`:
     - כאשר `idempotencyVerified === false` (ברירת המחדל): השרת **חוסם** שליחה חוזרת עם אותו `clientRequestId` (`409 outcome_unknown_retry_blocked`), **אינו** מבצע retry אוטומטי ואינו מפעיל שוב את n8n מאחורי הקלעים.
     - רק כאשר `idempotencyVerified === true` (לאחר מימוש ואימות E2E של מנגנון אידמפוטנטיות בצד ה־workflow לפי סעיף 5.4): מותרת קריאת replay עם אותו `clientRequestId` כדי לשלוף תוצאה שכבר נשמרה בצד ה־workflow או לקבל `in_progress`.
   - אם `failed` (כשל ודאי לפני הפעלת לוגיקת ה־workflow ב־n8n) — ניתן למחזר את שורת הודעת המשתמש הקיימת (ללא כפילות) לניסיון מפורש חוזר.

### 5.2 חוזה App Server → n8n Webhook (בקשה)
- **Method & URL:** `POST <webhookUrl מתוך Allowlist בשרת בלבד>`
- **Headers:**
  - `Content-Type: application/json`
  - `<authHeaderName>: <secret מ־env>` (כגון `X-Webhook-Secret` או `Authorization: Bearer ...`)
  - `X-Idempotency-Key: <clientRequestId>` *(לתשומת לב: שליחת header זה לבדה **אינה** מונעת הפעלה כפולה ב־n8n, שכן ל־n8n אין מניעת כפילויות מובנית עבורו; הוא משמש רק כמפתח קורלציה עבור workflows המיישמים במפורש את מנגנון סעיף 5.4 mode ב׳)*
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
  **לקח פריסה:** `response` אינו שם שדה נתמך בחוזה זה. שער n8n קיים שהחזיר `{ "response": "..." }` אכן הפעיל את הסוכן אך גרם ל־`502 upstream_invalid_response` באפליקציה. שער חדש חייב להחזיר `reply` (או אחד מהשדות הנתמכים) ולהיבדק בשיחת קצה לפני חשיפה למשתמש. אין לבצע retry עיוור לבקשה כזו, כי ייתכן שהסוכן כבר השלים אותה.
- **Streaming אופציונלי:** אם סוכן מסומן `supportsStreaming: true` ומחזיר `text/event-stream` או NDJSON, השרת מזרים חלקים בזמן אמת; אחרת השרת מציג לדפדפן חיווי `thinking` בזמן ההמתנה ואז שולח את התשובה המלאה דרך אותו ערוץ `createUIMessageStreamResponse` של `@ai-sdk/react` כדי לשמר את מנוע ה־UI המקורי ללא שינוי.
- **שגיאות, Timeout ומצב לא-ידוע:**
  - לכל סוכן `timeoutMs` מוגדר (ברירת מחדל 60 שניות), מקושר ל־`AbortSignal` של הבקשה.
  - בכשל רשת/timeout לאחר שליחה ל־n8n, ניתוק תשובה, שגיאת `502`/`503`/`504`, או תשובה קטועה/לא קריאה: הודעת המשתמש נשמרת בסטטוס **`unknown`** (אינה נמחקת ואינה מוצגת כהצלחה), **לא מתבצע שום retry אוטומטי**, וה־UI מציג הודעה ברורה שהתוצאה אינה ידועה וייתכן שהבקשה כבר רצה או הושלמה ב־n8n (קריטי במיוחד בסוכנים שמסוגלים לשנות מצב).
  - רק בכשל ודאי לפני ביצוע לוגיקת n8n (כגון שגיאת ולידציה מוקדמת או דחיית חיבור מיידית לפני עיבוד) ההודעה נשמרת כ־`failed`.
  - לעולם לא נחשפים לדפדפן כתובת ה־webhook, גוף שגיאה גולמי של n8n או headers פנימיים.

### 5.4 מדיניות אידמפוטנטיות, Timeout ומצב לא-ידוע (Unknown Outcome)
> **הבהרה מחייבת:** כותרת `X-Idempotency-Key` לבדה **אינה** מונעת הפעלה כפולה לאחר timeout או אובדן תשובה. מפתח `UNIQUE (chat_id, client_request_id)` ב־SQLite מונע כפילות שורות בצד האפליקציה בלבד — לא בצד ה־workflow ב־n8n. לכן **אין הבטחה לשום retry בטוח לפני מימוש ובדיקה מקצה לקצה (E2E)**, ובפרט עבור סוכנים המסוגלים לשנות מצב (`mayMutateState: true`).

לפיכך החוזה מגדיר שני מצבים מפורשים בלבד:

1. **מצב ברירת מחדל — מדיניות מצב לא-ידוע ללא retry אוטומטי (`idempotencyVerified: false`):**
   - **אפס retry אוטומטי:** לא בדפדפן ולא בשרת האפליקציה (ללא לולאת ניסיונות חוזרים אחרי timeout, ניתוק או `5xx`).
   - **תיעוד מצב אמת:** כל timeout או אי־ודאות לאחר שליחה נשמר ב־SQLite כ־`unknown`, עצירה יזומה נשמרת כ־`aborted`, ורק כשל ודאי לפני ריצה נשמר כ־`failed`.
   - **חסימת retry עיוור:** השרת דוחה ניסיון חוזר עם אותו `clientRequestId` כשהרשומה בסטטוס `unknown` או `aborted` (`409 outcome_unknown_retry_blocked`).
   - **שקיפות למשתמש בסוכנים משני מצב:** ה־UI מציג אזהרה גלויה שהפעולה ייתכן שכבר בוצעה ב־n8n ואין להפעיל retry אוטומטי; אם המשתמש מבקש לנסות שוב ביודעין לאחר בדיקה, הדבר יישלח כבקשה חדשה במודע (עם `clientRequestId` חדש).

2. **מצב אופציונלי מאומת — מנגנון אידמפוטנטיות ממשי בצד ה־workflow ב־n8n (`idempotencyVerified: true`):**
   - **אחסון אידמפוטנטיות מתמיד בצד n8n:** מאגר מתמיד (Postgres / Redis / SQLite חיצוני לריצת ה־workflow) עם מפתח ייחודי לפי `(sessionId, requestId)` או `requestId` + TTL מתאים.
   - **נעילה אטומית בכניסה ל־workflow (לפני כל node משנה מצב, כלי או קריאת LLM):** ביצוע פעולה אטומטית (`INSERT ... ON CONFLICT DO NOTHING` או `SET NX`) עם סטטוס `in_progress`.
   - **התנהגות בקריאה כפולה בזמן ריצה:** אם המפתח כבר בסטטוס `in_progress`, ה־workflow מחזיר מיד `409` / `{ "status": "in_progress" }` **בלי** להריץ מחדש כלים או סוכן.
   - **שמירת תוצאה לפני תשובה:** בסיום מוצלח ה־workflow שומר את התוצאה הסופית (`reply`, `sources`, `executionId`) תחת אותו `requestId` לפני שליחת ה־HTTP response; קריאת replay חוזרת עם אותו `requestId` מחזירה את התוצאה השמורה בלבד ללא הרצה נוספת.
   - **תנאי סף להפעלה:** סימון `idempotencyVerified: true` בקונפיגורציית סוכן מותר **רק לאחר** בדיקת E2E מתועדת בבקרה 3 המדמה timeout / אובדן תשובה לאחר השלמת n8n ומוכיחה אפס הרצה כפולה ואפס שינוי מצב כפול.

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
| **הודעות כפולות ב־Retry / Timeout / לחיצה כפולה** | לחיצה כפולה, או שליחה חוזרת לאחר timeout כשתשובת n8n אבדה לאחר ביצוע | בצד האפליקציה: `UNIQUE (chat_id, client_request_id)` + `409 request_in_progress`. בצד n8n: כברירת מחדל (`idempotencyVerified: false`) **אפס retry אוטומטי**, שמירת מצב `unknown`, וחסימת retry עיוור (`409 outcome_unknown_retry_blocked`) עם אזהרה ברורה; replay מותר רק לאחר מימוש ואימות E2E של מאגר אידמפוטנטיות אטומי ב־workflow (סעיף 5.4). |
| **XSS דרך תשובת Markdown** | סוכן מחזיר HTML/סקריפט בתשובה | שימור `react-markdown` הקיים ללא `rehype-raw`, שמירת `rel="noopener noreferrer"` בקישורים ואימות פרוטוקול (`http/https`). |
| **זליגת מידע ישן ב־`localStorage`** | מעבר מכשיר או שאריות הודעות בדפדפן | ביטול שמירת שיחות והודעות ב־`localStorage`; `SQLite` הוא מקור האמת היחיד. |

---

## 8. מפת שימור UX והכרעות דוד מ־PR #1

### 8.1 טבלת מיפוי יכולות קיימות ב־ChatGPT Lite

| יכולת קיימת במקור | קבצים רלוונטיים | סטטוס מול n8n | החלטה ב־PR #1 |
|---|---|---|---|
| **סרגל שיחות `Pinned / Recent`** (שינוי שם, נעיצה, מחיקה, פתיחה/סגירה, נייד) | `sidebar.tsx`, `sidebar-chat-groups.tsx`, `sidebar-chat-item.tsx`, `use-sidebar-chats.ts` | **נשמר במלואו** (מקור נתונים עובר ל־SQLite דרך `chatRepo`, ללא קיבוץ לפי סוכן) | מאושר |
| **כפתור `New chat` בסרגל** | `sidebar.tsx`, `use-sidebar-chats.ts`, `chat-store.ts` | **נשמר עם התאמה:** פותח שיחה חדשה בשרת עם `sessionId` חדש מול סוכן ברירת המחדל ב־allowlist | מאושר |
| **חלון `Persona Library` ובחירת פרסונה (`Start`)** | `persona-panel.tsx`, `chat-page-client.tsx` | **נשמר עם התאמה:** מציג סוכנים מ־`GET /api/personas`, חיפוש מקומי נשמר, `Start` יוצר שיחה חדשה עם `sessionId` חדש | מאושר |
| **יצירה, עריכה ומחיקה של פרסונות (`Create persona`, `Edit`, `Delete`, `PersonaModal`)** | `persona-panel.tsx`, `persona-modal.tsx`, `persona-store.ts` | בחירה מה־allowlist בשרת בלבד ב־MVP; ללא יצירה, עריכה, מחיקה או שינוי יעד דרך הממשק | **אושר ב־PR #1** (החלטה 1) |
| **צרופות (תמונות + PDF/CSV/Excel/TXT/MD) וכפתור Paperclip + `/api/parse-pdf`** | `composer-toolbar.tsx`, `use-file-attachments.ts`, `lib/file-parser.ts`, `api/parse-pdf/route.ts` | הכפתור נשאר גלוי אך מושבת עם הסבר אצל סוכן שאינו תומך בקבצים; תמיכה בהמשך לפי סוכן (ו־`/api/parse-pdf` מוגן) | **אושר ב־PR #1** (החלטה 2) |
| **קלט קולי (מיקרופון — Web Speech API)** | `composer-toolbar.tsx`, `use-voice-recognition.ts` | עובד בדפדפן בלבד עם `navigator.language` ו־fallback ל־`he-IL` | **אושר ב־PR #1** (החלטה 3) |
| **חיפוש** (`Persona Library` + `web_search_preview` + `Sources`) | `persona-panel.tsx` + `api/chat/route.ts` + `message-sources-view.tsx` | חיפוש ב־`Persona Library` ממשיך לעבוד; `web_search_preview` עובר ל־n8n עם שמירת תצוגת `Sources` אם יוחזרו והצגה שקופה של הפער | **אושר ב־PR #1** (החלטה 7) |
| **Streaming וחיוויי המתנה (`thinking` / `streaming` / `StreamingCursor`)** | `use-chat-session.ts`, `message.tsx`, `api/chat/route.ts` | מצב `thinking` פועל בזמן המתנה ל־n8n; זרימה חלקית בזמן אמת רק אם ה־workflow תומך בה, עם שקיפות למגבלות ה־MVP | **אושר ב־PR #1** (החלטה 7) |
| **עצירת תשובה (`Stop generating`)** | `composer-toolbar.tsx`, `use-chat-session.ts`, `api/chat/route.ts` | מבטל את בקשת ה־HTTP בצד השרת ומסמן `aborted`, עם הצגה מדויקת של המגבלה (אינו מבטיח עצירת ריצה שכבר רצה ב־n8n) | **אושר ב־PR #1** (החלטה 7) |
| **כפתור `Clear history` בסרגל הכלים של ה־Composer** | `chat-composer.tsx`, `composer-toolbar.tsx`, `use-chat-session.ts` | ניקוי הודעות השיחה וגם יצירת `sessionId` חדש בשרת לבידוד זיכרון | **אושר ב־PR #1** (החלטה 4) |
| **כותרת שיחה אוטומטית מהודעה ראשונה** | `chat-store.ts` (`deriveConversationTitleIfNeeded`) | גוזר כותרת אוטומטית מההודעה הראשונה **בכל פרסונה** (כדי להבחין בין שיחות מול אותו סוכן) + שמירת שינוי שם ידני (`Rename`) | **אושר ב־PR #1** (החלטה 5) |
| **עברית ו־RTL נקודתי** | `message.tsx`, `markdown.tsx`, `composer-textarea.tsx`, `sidebar-chat-item.tsx`, `persona-panel.tsx`, `globals.css` | **התאמה נקודתית בבקרה 1:** שמירת פריסת LTR חיצונית, הוספת `dir="auto"` באזורי טקסט/קלט/כותרות, שמירת `dir="ltr"` ו־`unicode-bidi: isolate` לקוד, URL ומספרים | מאושר (יאומת חזותית בבקרה 1) |
| **העתקת הודעה/קוד, ערכות נושא, Dark/Light, קישור GitHub, קיצורי מקלדת** | `header.tsx`, `message.tsx`, `markdown.tsx`, `app-store.ts` | **נשמרים במלואם** (`DeferredAnalytics` כבוי אוטומטית מחוץ ל־Vercel) | מאושר |

### 8.2 פירוט ההכרעות שאושרו על ידי דוד ב־PR #1

1. **ניהול פרסונות (`PersonaPanel` / `PersonaModal`):** בחירה מתוך `allowlist` בשרת בלבד ב־MVP; ללא יצירה, עריכה, מחיקה או שינוי יעד דרך הממשק (כפתורי `Create persona`, `Edit` ו־`Delete` מוסתרים עם ציון שהסוכנים מנוהלים בתצורת השרת).
2. **צרופות (קבצים ותמונות) ו־`/api/parse-pdf`:** כפתור הצרופות נשאר גלוי אך מושבת (`disabled`) עם הסבר ברור אצל סוכן שאינו תומך בקבצים (`supportsAttachments: false`); תמיכה בהמשך לפי סוכן. נתיב `/api/parse-pdf` נשאר מוגן ב־`requireAuth`.
3. **שפת זיהוי קול (`use-voice-recognition.ts`):** שמירת `navigator.language` עם fallback ל־`he-IL`.
4. **כפתור `Clear history` בתוך שיחה (`ComposerToolbar`):** ניקוי הודעות השיחה וגם יצירת `session_id` חדש בצד השרת (`POST /api/chats/:chatId/clear`) לבידוד זיכרון מלא ב־n8n.
5. **כותרת שיחה אוטומטית:** גזירת כותרת אוטומטית מההודעה הראשונה (4 מילים ראשונות) **בכל פרסונה** — ולא רק בפרסונת ברירת המחדל — כדי להבחין בין שיחות שונות מול אותו סוכן, תוך שמירה מלאה על שינוי שם ידני (`Rename`).
6. **מנגנון הזדהות לבקרה 2:** העדפת Reverse Proxy עם TLS ו־Auth קיים **רק אם יאומת** לפני בקרה 2 שהוא זמין בסביבת הפריסה ושגם **כל** נתיבי ה־API מוגנים; אחרת תוצג חלופה מתועדת לאישור דוד לפני בקרה 2.
7. **חיפוש, Streaming ו־Stop:** פערי ה־MVP שמופו (העברת חיפוש רשת ל־n8n תוך שמירת `Sources`, `thinking` כברירת מחדל ו־streaming רק בתמיכת workflow, ועצירת HTTP שלא מבטיחה עצירת ריצת רקע שכבר החלה ב־n8n) מקובלים, עם הצגה מדויקת ושקופה של המגבלות בממשק ובתיעוד.

---

## 9. מפת קבצים לשינוי לפי נקודות בקרה

### בקרה 1 — שימור UX ו־RTL מבודד (נתוני דמה בלבד, ללא DB/Auth/n8n)
- `src/components/chat/message.tsx` — הוספת `dir="auto"` להודעות משתמש ועוזר.
- `src/components/markdown/markdown.tsx` — תיקוני RTL נקודתיים ל־Markdown (`dir="auto"` לפסקאות/כותרות/רשימות/ציטוטים עם logical properties, ו־`dir="ltr"` + `unicode-bidi: isolate` ל־`pre`/`code`/טבלאות קוד).
- `src/components/chat/composer/composer-textarea.tsx` — `dir="auto"` לתיבת הקלט ויישור placeholder תואם.
- `src/components/chat/composer/composer-toolbar.tsx` — שמירת כפתור צרופות גלוי ומושבת עם הסבר מותאם לסוכן שאינו תומך בקבצים.
- `src/components/chat/sidebar-chat-item.tsx`, `src/components/chat/sidebar-rename-dialog.tsx` — `dir="auto"` לכותרות שיחה ושינוי שם.
- `src/app/chat/persona-panel.tsx` — `dir="auto"` לשם/תיאור פרסונה, התאמת נתוני דמה לשתי פרסונות, והצגת `Persona Library` לקריאה ובחירה בלבד (ללא `Create`/`Edit`/`Delete`).
- `src/store/chat-store.ts` — עדכון `deriveConversationTitleIfNeeded` כך שיגזור כותרת אוטומטית מההודעה הראשונה **בכל פרסונה** (תוך שמירת שינוי שם ידני).
- `src/hooks/use-voice-recognition.ts` — `navigator.language` עם fallback ל־`he-IL`.
- `src/lib/chat-utils.ts` — פרסונות דמה לבקרה 1 בלבד.
- `src/app/globals.css` — כללי CSS נקודתיים ל־bidi (`unicode-bidi: isolate` ל־inline code, תיקון `text-start` בתוך `.markdown-body`).

### בקרה 2 — אחסון SQLite, API מדורג, Docker והזדהות
- **שער כניסה לבקרה 2 (הוכרע 2026-12-08):** נבחרה חלופה ב׳ (`AUTH_MODE=local`, fail-closed) ללא מימוש `AUTH_MODE=proxy` בשלב א׳.
- `Dockerfile`, `docker-compose.yml` (חדש), `.env.example`, `src/types/node-sqlite.d.ts` (חדש — שימוש ב־`node:sqlite` המובנה ב־Node 22 ללא native build).
- `src/server/db/sqlite.ts`, `src/server/db/schema.ts`, `src/server/db/chat-db.ts` (חדשים — מודולים לשרת בלבד, כולל `messages.status` עם `'unknown'`).
- `src/server/personas/allowlist.ts` (חדש — allowlist פרסונות בצד השרת) ו־`scripts/hash-password.mjs` (חדש).
- `src/server/auth/config.ts`, `src/server/auth/password.ts`, `src/server/auth/rate-limit.ts`, `src/server/auth/session.ts`, `src/server/auth/require-auth.ts`, `src/proxy.ts` (חדשים — לאחר אימות תחביר Next.js 16 ב־`node_modules/next/dist/docs/`), `src/app/login/page.tsx`, `src/app/login/login-form.tsx`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`.
- `src/app/api/health/route.ts` (חדש).
- `src/app/api/personas/route.ts` (חדש).
- `src/app/api/chats/route.ts`, `src/app/api/chats/[chatId]/route.ts`, `src/app/api/chats/[chatId]/messages/route.ts`, `src/app/api/chats/[chatId]/clear/route.ts` (חדשים; `clear` מנקה הודעות וגם מייצר `session_id` חדש).
- `src/app/api/parse-pdf/route.ts` — הוספת `requireAuth(req)` (והתאמה לפי החלטה 2).
- `src/store/chat-repository.ts`, `src/store/chat-store.ts`, `src/store/persona-store.ts`, `src/lib/types.ts` — מעבר מ־`localStorage` לקריאות API מדורגות תוך שמירת כלל הגבול ש־`chatRepo` מיובא **אך ורק** מתוך `src/store/`.
- `docs/BACKUP_RESTORE_HE.md` (חדש) — נהלי גיבוי ושחזור SQLite.

### בקרה 3 — מתאם n8n, Allowlist ובידוד הקשרים
- `config/agents.example.json` (חדש — דוגמת תצורה עם ערכי דמה בלבד, כולל `idempotencyVerified: false` ו־`mayMutateState: true`).
- `src/server/n8n/agents-config.ts`, `src/server/n8n/client.ts`, `src/server/n8n/types.ts` (חדשים, `server-only`).
- `src/app/api/chat/schema.ts`, `src/app/api/chat/route.ts` — החלפת קריאת OpenAI/Azure ב־proxy מאובטח אל n8n עם allowlist, שמירה מצטברת ב־SQLite, מדיניות `unknown` ללא retry אוטומטי, חסימת retry עיוור ב־`unknown`/`aborted` כש־`idempotencyVerified === false`, ואפשרות replay רק לסוכנים שעברו אימות E2E בצד ה־workflow.
- `src/lib/chat-transport.ts`, `src/hooks/use-chat-session.ts`, `src/lib/errors.ts` — שליחת `chatId`, `personaId`, `clientRequestId` והודעה נוכחית בלבד; טיפול בשגיאות ובמצב `unknown` ללא retry אוטומטי ועם הודעה שקופה למשתמש.
- `src/services/ai-provider.ts` — הוצאה משימוש / הסרה נקייה (אינו נדרש מול n8n).

### בקרה 4 — מוכנות לפריסה
- `README.md` (עדכון הוראות הרצה/Docker תוך שמירת ייחוס למקור ורישיון MIT), `docs/DEPLOYMENT_CHECKLIST_HE.md` (חדש — בדיקות אבטחה, רגרסיה, RTL, אימות אידמפוטנטיות/מניעת כפילות, הפעלה ו־rollback).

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

## 11. סיכום החלטות דוד ב־PR #1 ותנאי מעבר לבקרה 1

### החלטות מאושרות ב־PR #1
1. **פרסונות (`אושר ב־PR #1`):** בחירה מתוך `allowlist` בשרת בלבד ב־MVP; ללא יצירה, עריכה, מחיקה או שינוי יעד דרך הממשק.
2. **צרופות (`אושר ב־PR #1`):** הכפתור נשאר גלוי אך מושבת עם הסבר אצל סוכן שאינו תומך בקבצים; תמיכה בהמשך לפי סוכן.
3. **מיקרופון (`אושר ב־PR #1`):** `navigator.language` עם fallback ל־`he-IL`.
4. **`Clear history` (`אושר ב־PR #1`):** ניקוי הודעות השיחה וגם יצירת `sessionId` חדש בצד השרת.
5. **כותרת שיחה (`אושר ב־PR #1`):** גזירת כותרת אוטומטית מההודעה הראשונה **בכל פרסונה** כדי להבחין בין שיחות מול אותו סוכן, תוך שמירה על שינוי שם ידני.
6. **הזדהות לבקרה 2 (`אושר ב־PR #1`):** העדפת Reverse Proxy עם TLS ו־Auth קיים **רק אם יאומת** שהוא זמין בסביבת הפריסה ושגם כל נתיבי ה־API מוגנים; אחרת תוצג חלופה לאישור לפני בקרה 2.
7. **חיפוש / זרימה / עצירה (`אושר ב־PR #1`):** פערי ה־MVP מקובלים, עם הצגה מדויקת ושקופה של המגבלות בממשק ובתיעוד.

### תיקון נדרש לסיום בקרה 0 (טופל בעדכון זה)
- **תיקון אידמפוטנטיות, timeout ומצב לא-ידוע (סעיפים 3.1, 3.3, 5.1–5.4, 7):** הובהר במפורש ש־`X-Idempotency-Key` לבדו אינו מונע הפעלה כפולה אחרי timeout; נוסף סטטוס `unknown` ב־SQLite; נקבעה מדיניות ברירת מחדל (`idempotencyVerified: false`) ללא retry אוטומטי ועם חסימת retry עיוור במצב `unknown`/`aborted` והודעה שקופה למשתמש (בפרט לסוכנים משני מצב); ותועד החוזה המחייב למימוש מאגר אידמפוטנטיות אטומי בצד ה־workflow ב־n8n כתנאי סף (יחד עם אימות E2E בבקרה 3) לפני שניתן להבטיח או לאפשר replay בטוח.

### שער יציאה מבקרה 0
עבודה ותיאום מתבצעים ב־PR #1 בלבד. **אין להתחיל בבקרה 1, אין לכתוב קוד, אין למזג ואין לפרוס** עד לסיום הבדיקה החוזרת של שמעון ולאישור מפורש של דוד ב־PR #1.
