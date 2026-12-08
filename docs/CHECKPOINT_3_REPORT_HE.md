# דוח אימות בקרה 3 — מתאם n8n, Allowlist שרת, בידוד הקשרים והגנת מרוץ Clear history

תאריך: 2026-12-08 · ענף: `feat/checkpoint-3-n8n-adapter` · בסיס: `feat/checkpoint-2-storage-auth` (`87542f7`)
מגיש: שוקי (`@tomzisu`) · סטטוס: ממתין לבדיקת שמעון (`@dzisu`) ולאישור מפורש של דוד לפני בקרה 4

---

## 1. היקף נקודת הבקרה ועמידה בשערי העצירה

- **מטרה:** החלפת תשובת הדמה של בקרה 2 והשרידים של ספק OpenAI/Azure במתאם שרת מאובטח (`proxy` יחיד) מול webhooks של n8n מתוך allowlist בצד השרת בלבד, תוך שמירה על בידוד סשנים, מדיניות `unknown` ללא retry אוטומטי, תמיכה אופציונלית ב-streaming וב-`contextPolicy`, והגנה משולשת מפני מרוץ בין `Clear history` לבין תשובת n8n שעדיין ממתינה.
- **עמידה בהחלטת דוד ובהנחיות שמעון ([PR #3](https://github.com/dzisu/n8n-agent-chat-lite/pull/3#issuecomment-7511931925)):**
  - כל הבדיקות בוצעו מול **webhook דמה מבודד בלבד** (`scripts/mock-n8n-webhook.mjs`), ללא חיבור ל-n8n חי וללא נגיעה ב-workflows קיימים.
  - לא בוצע מיזוג של PR #1, PR #2, PR #3 או PR זה ל-`main`, לא בוצעה פריסה, ולא החלה בקרה 4.
  - בקרה 3 לא הורחבה לפיתוח הזדהות חדש; ממצא ההזדהות של שמעון מתועד כפריט המשך מחייב לבקרה 4 (סעיף 4 להלן).

---

## 2. עיקרי המימוש בבקרה 3

### 2.1 תצורת סוכנים בצד השרת, Allowlist והסרת ספק OpenAI/Azure
- נמחק הקובץ `src/services/ai-provider.ts` (אומת שאין אליו אף ייבוא בקוד).
- נוסף [`config/agents.example.json`](../config/agents.example.json) עם ערכי דמה בלבד (`agent-general`, `agent-research`, `idempotencyVerified: false`, `mayMutateState: true`, `contextPolicy: { "mode": "none" }`).
- עודכן [`.gitignore`](../.gitignore) לחסימת `/config/agents.json` ו-`/config/*.local.json`, עודכן [`.env.example`](../.env.example) עם `N8N_AGENTS_CONFIG_PATH`, `N8N_ALLOW_INSECURE_HTTP_WEBHOOKS=false` ומשתני סודות דמה, ועודכן [`docker-compose.yml`](../docker-compose.yml) עם דוגמה מוערת להרכבת `:ro`.
- [`src/server/n8n/types.ts`](../src/server/n8n/types.ts) ו-[`src/server/n8n/agents-config.ts`](../src/server/n8n/agents-config.ts):
  - אימות קפדני עם `zod` של תצורת הסוכנים (`N8N_AGENTS_CONFIG_PATH` עם cache לפי `mtimeMs`, או `N8N_AGENTS_JSON`).
  - אכיפת `https://` כברירת מחדל (`http://` מותר אך ורק כש-`N8N_ALLOW_INSECURE_HTTP_WEBHOOKS=true` לבדיקות דמה מבודדות).
  - מצב **fail-closed**: ללא תצורה תקינה או כאשר ערך הסוד חסר/מכיל placeholder (`replace-with-...`), השרת מחזיר `503 n8n_not_configured`.
- [`src/server/personas/allowlist.ts`](../src/server/personas/allowlist.ts), [`src/app/api/personas/route.ts`](../src/app/api/personas/route.ts), [`src/app/api/chats/route.ts`](../src/app/api/chats/route.ts):
  - חשיפה ללקוח של שדות תצוגה בטוחים בלבד (`id`, `name`, `description`, `isDefault`, `capabilities`) — ללא חשיפת `webhookUrl`, `authHeaderName`, `authTokenEnv` או מדיניות פנימית.

### 2.2 חוזה הבקשה/תשובה, מניעת SSRF ומדיניות `unknown` ללא Retry אוטומטי
- [`src/server/n8n/client.ts`](../src/server/n8n/client.ts) ו-[`src/app/api/chat/route.ts`](../src/app/api/chat/route.ts):
  - חסימה מפורשת של `webhookUrl` / `webhook_url` מן הדפדפן (`400 invalid_request`), והתעלמות מוחלטת משדות client-side כגון `prompt`, `personaName`, `messages` או `sessionId`.
  - חסימת צרופות (`400 attachments_not_supported`) כאשר הסוכן מוגדר עם `supportsAttachments: false`.
  - חוזה `POST` יוצא אל ה-webhook: `version: 1`, `agentId`, `chatId`, `sessionId`, `requestId`, `message: { text, attachments: [] }`, `timestamp`, והוספת `context.messages` אך ורק כאשר `contextPolicy.mode === "recent_turns"` (שליפה מ-SQLite של אותה שיחה בלבד תחת תקציב `maxTurns` ו-`maxChars`).
  - תמיכה בתשובת JSON רגילה (`reply` / `output` / `text` / מערך `[{ output }]`) כולל אימות URL (`http:` / `https:` בלבד) עבור `sources` והסרת כתובות לא בטוחות כגון `javascript:`, וכן תמיכה אופציונלית ב-SSE/NDJSON כאשר `supportsStreaming: true`.
  - **ניהול תורות אטומי ואידמפוטנטיות (`beginChatTurn` ב-[`src/server/db/chat-db.ts`](../src/server/db/chat-db.ts)):**
    - בקשה כפולה שכבר הושלמה (`completed`) מחזירה את התשובה השמורה מ-SQLite בלי לקרוא ל-n8n.
    - בקשה מקבילה בעיבוד (`pending`) נדחית עם `409 request_in_progress`.
    - כשל ודאי לפני ריצה (`ECONNREFUSED`, `401`/`403`/`404`/`405`) נשמר כ-`failed` ומאפשר ניסיון חוזר מפורש עם מיחזור שורת המשתמש ללא כפילות.
    - timeout (`504 upstream_timeout`), ניתוק/שגיאת `5xx`/תשובה פגומה (`502`) או עצירה (`aborted`) נשמרים כ-`unknown` / `aborted` עם **אפס retry אוטומטי**; כש-`idempotencyVerified === false` (ברירת המחדל), ניסיון חוזר עם אותו `clientRequestId` נחסם (`409 outcome_unknown_retry_blocked`).
- **קישור מפורש של תשובות לשאלות ומניעת השלמה כפולה (תיקון ממצא שמעון ב-[PR #4](https://github.com/dzisu/n8n-agent-chat-lite/pull/4#issuecomment-7521287476)):**
  - נוספה עמודת `reply_to_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL` בסכמת SQLite ([`src/server/db/schema.ts`](../src/server/db/schema.ts)), כולל מיגרציה אידמפוטנטית ב-`initSchema` למסדי נתונים קיימים (`PRAGMA table_info(messages)` + `ALTER TABLE`) ואינדקס ייחודי חלקי `idx_messages_chat_reply_to ON messages (chat_id, reply_to_message_id) WHERE reply_to_message_id IS NOT NULL`.
  - ב-[`src/server/db/chat-db.ts`](../src/server/db/chat-db.ts): `completeChatTurnIfSessionMatches` כותב את `reply_to_message_id = input.userMessageId` בכל תשובת `assistant`, הוסר החיפוש הישן מבוסס סדר השורות (`seq > existing.seq`), ובמצב `replay_saved` הפונקציה `beginChatTurn` שולפת אך ורק לפי `chat_id = ? AND reply_to_message_id = ? AND role = 'assistant'` (ללא fallback לסדר שורות).
  - מניעת השלמה כפולה והגנת שדרוג לאחור: `completeChatTurnIfSessionMatches` מאמתת תחת `BEGIN IMMEDIATE` שאין כבר תשובה משויכת ושהודעת המשתמש בסטטוס `'pending'` (ומעדכנת עם `WHERE ... AND status = 'pending'`), ואם הבקשה כבר הושלמה או אינה `pending` מחזירה `already_completed` / `not_pending` (מטופל ב-[`src/app/api/chat/route.ts`](../src/app/api/chat/route.ts) כ-`409 conflict` או שגיאת קונפליקט בזרם). `updateUserMessageStatusIfSessionMatches` מעדכנת רק כש-`status = 'pending'` כדי למנוע דריסת הודעה שכבר הושלמה.
- **הערת קבלה מבקרה 0:** סוכני אמת יישארו עם `idempotencyVerified: false` עד להוכחת E2E של יישוב ריצה תקועה ב-`in_progress` ותמיכת הפעולה החיצונית עצמה במפתח אידמפוטנטיות.
- **רישום לוגים בטוח (`logN8nEvent`):** רישום מזהים וקודי תוצאה/משך בלבד — אפס סודות, אפס כתובות webhook ואפס תוכן הודעות.

### 2.3 הגנה משולשת מפני מרוץ `Clear history` מול תשובת n8n ממתינה
1. **ביטול ריצה פעילה בצד השרת ([`src/server/n8n/in-flight.ts`](../src/server/n8n/in-flight.ts)):**
   - `POST /api/chats/:chatId/clear` ו-`DELETE /api/chats/:chatId` מפעילים `abortInFlightForChat(chatId)` מיד לאחר סיבוב ה-`session_id` / מחיקה ב-SQLite, קוטעים את קריאת ה-`fetch` ל-n8n ומחזירים `409 session_changed` ללא שמירת תשובה.
2. **אימות אטומי בטרנזקציית SQLite ([`src/server/db/chat-db.ts`](../src/server/db/chat-db.ts)):**
   - `completeChatTurnIfSessionMatches` ו-`updateUserMessageStatusIfSessionMatches` מוודאים תחת `BEGIN IMMEDIATE` ש-`chats.session_id === expectedSessionId` וששורת המשתמש עדיין קיימת; אם הסשן התחלף, הפונקציה אינה כותבת דבר ומחזירה `session_changed`.
3. **הגנה וסנכרון בצד הלקוח ([`src/store/chat-store.ts`](../src/store/chat-store.ts), [`src/hooks/use-chat-session.ts`](../src/hooks/use-chat-session.ts)):**
   - `syncMessagesFromServer` מרוקן הודעות מטמון קודמות אם `sessionId` השתנה; `sessionEpochRef` ו-`isSubmittingRef` מונעים סיום/שליחה כפולה מיושנת; `handleError` ו-`handleFinish(isAbort)` מסנכרנים מול השרת.
- **התאמות UI ממוקדות ללא שינוי פריסה:** הצגת מחוון `Thinking` בזמן המתנה לתשובה לא-מוזרמת ([`src/components/chat/message-list.tsx`](../src/components/chat/message-list.tsx)), הערת מצב ברורה מתחת להודעת משתמש בסטטוס `unknown`/`aborted`/`failed` ([`src/components/chat/message.tsx`](../src/components/chat/message.tsx)), ו-`dir="auto"` ב-[`src/components/chat/chat-stream-error.tsx`](../src/components/chat/chat-stream-error.tsx).

---

## 3. עמידה בכללי `AGENTS.md`

- `src/components/ui/**`, `src/hooks/use-mobile.ts`, `src/lib/themes/tweakcn-presets.ts`, `package.json`, `package-lock.json`, `LICENSE` — ללא שינוי, ולא נוסף framework בדיקות.
- `chatRepo` ממשיך להיות מיובא אך ורק מתוך `src/store/` (אומת ב-`grep`).

---

## 4. פריט המשך מחייב לבקרה 4 (ממצא שמעון מ-PR #3)

בהתאם להנחיית שמעון ב-[PR #3](https://github.com/dzisu/n8n-agent-chat-lite/pull/3#issuecomment-7511931925), בקרה 3 לא הורחבה לפיתוח הזדהות חדש. לפני כל פריסה ציבורית, **חובה לבצע בבקרה 4** את חיזוק הגבלת ניסיונות הכניסה (`src/server/auth/rate-limit.ts`):
1. העברת מצב ניסיונות הכניסה מזיכרון התהליך (`globalThis`) לאחסון מתמיד (כגון טבלת SQLite ייעודית) כך שיישמר גם באתחול קונטיינר.
2. תכנון מחדש או הסרה של מונה הכישלונות הגלובלי (`MAX_GLOBAL_FAILURES = 10`) כדי שניסיונות כניסה כושלים מצד גורם חיצוני לא ינעלו את דוד מכתובת תקינה.

---

## 5. תוצאות אימות ובדיקות

### 5.1 בדיקות קוד, TypeScript ובנייה
- `npx tsc --noEmit` — עבר ללא שגיאות (exit code `0`).
- `npm run lint` (`eslint`) — עבר ללא שגיאות (exit code `0`).
- `npm run build` — עבר בהצלחה (exit code `0`).
- `git diff feat/checkpoint-2-storage-auth -- src/components/ui src/hooks/use-mobile.ts src/lib/themes/tweakcn-presets.ts package.json package-lock.json LICENSE` — ריק (ללא שינוי).

### 5.2 בדיקת Fail-Closed, E2E מלא ומבחני מרוץ מול Mock Webhook (`scripts/mock-n8n-webhook.mjs`)
1. **תצורת Fail-Closed (3 תרחישים מבודדים):**
   - ללא `N8N_AGENTS_CONFIG_PATH` / `N8N_AGENTS_JSON` -> `GET /api/personas` ו-`POST /api/chats` החזירו `503 {"code":"n8n_not_configured"}`.
   - עם `N8N_ALLOW_INSECURE_HTTP_WEBHOOKS=false` וכתובת `http://` -> החזיר `503 {"code":"n8n_not_configured"}`.
   - עם סוד placeholder (`replace-with-...`) -> `POST /api/chat` החזיר `503 {"code":"n8n_not_configured"}`.
2. **גבול הזדהות, Allowlist, חוזה Payload ובידוד סשנים:**
   - גישה לא מאומתת ל-`/api/personas`, `/api/chats`, `/api/chat`, `/api/parse-pdf` החזירה `401`.
   - `GET /api/personas` החזיר שדות תצוגה בטוחים בלבד (ללא `webhookUrl`, `authHeaderName`, `authTokenEnv`, `timeoutMs` או `idempotencyVerified`).
   - חוזה `POST` אל ה-mock אומת במלואו (`version: 1`, `agentId`, `chatId`, `sessionId`, `requestId`, `message.text`, `timestamp`, `X-Webhook-Secret`); שיחות שונות קיבלו `sessionId` נפרד; הודעת `/new` שמרה על אותו `sessionId`; תשובת מערך `[{ output }]` ו-`sources` (כולל סינון `javascript:`) אומתו בהצלחה.
3. **הגנת SSRF, אימות צד שרת ואידמפוטנטיות:**
   - `webhookUrl` מן הלקוח נדחה עם `400 invalid_request`; `personaId` לא תואם נדחה עם `409`; צרופה אצל סוכן `supportsAttachments: false` נדחתה עם `400 attachments_not_supported` (0 קריאות הגיעו ל-mock).
   - `prompt`, `personaName` ו-`messages` מן הלקוח סוננו והתעלמו מהם.
   - `clientRequestId` שהושלם החזיר תשובה שמורה בלי לקרוא ל-mock; קריאה מקבילה במצב `pending` החזירה `409 request_in_progress`.
   - `timeoutMs` קצר (`504 upstream_timeout`), `502`/`503`, JSON פגום, תשובה ריקה, ניתוק חיבור ו-`abort` נשמרו כ-`unknown`/`aborted` עם 0 retries, וניסיון חוזר עם אותו `clientRequestId` נחסם עם `409 outcome_unknown_retry_blocked`.
   - כשל לפני ריצה (`[http:401]`) נשמר כ-`failed`, וניסיון חוזר מפורש עם אותו `clientRequestId` מיחזר את שורת המשתמש הקיימת ללא כפילות.
4. **בדיקה מפורשת של מרוץ `Clear history` מול תשובת n8n ממתינה (3 שכבות):**
   - **HTTP E2E (`contextPolicy: "none"`):** בעת המתנה לבקשת `[delay:2200]` בסשן `S_old`, קריאה ל-`POST /api/chats/:id/clear` החליפה ל-`S_new`; הבקשה הממתינה החזירה `409 session_changed`; לאחר המתנה של 2.5 שניות מעבר לעיכוב נותר `GET /api/chats/:id/messages` ריק (`0` הודעות), והודעה חדשה נשלחה אל `S_new` בלבד ללא זכר להודעה הקודמת.
   - **HTTP E2E (`contextPolicy: "recent_turns"`):** אותו מרוץ שוחזר לאחר שיחה קודמת בסשן `S_old`; לאחר `Clear` והמתנה, הפנייה החדשה ב-`S_new` נשלחה ל-mock **ללא** שדה `context` וללא שום הודעה מ-`S_old`.
   - **בדיקת טרנזקציית DB ישירה (`completeChatTurnIfSessionMatches` ו-`updateUserMessageStatusIfSessionMatches`):** הורצה ישירות מול `src/server/db/chat-db.ts` לאחר `clearChatMessages` והחזירה `committed: false` (`session_changed`) / `false` עם `0` שורות שנכתבו.
   - **בדיקת דפדפן מלאה (`local-pw-runner:trixie`):** שליחת הודעה עם `[delay:2500]`, הופעת `Stop generating`, הפעלת `POST /api/chats/:id/clear` בזמן ההמתנה, המתנה של 3.3 שניות וטעינת עמוד מחדש (`reload`) — אומת אפס הופעה של ההודעה או התשובה הישנות, ושליחה תקינה בסשן החדש.
5. **Streaming אופציונלי ואידמפוטנטיות מאומתת אופציונלית:**
   - סוכן `supportsStreaming: true` הזרים chunks של SSE ושמר את התשובה המלאה והמקור ב-SQLite.
   - סוכן mock עם `idempotencyVerified: true`: בתרחיש timeout איטי (`[idempotent-slow:1800]` מול `timeoutMs: 1000`) ה-replay לאחר סיום ה-mock החזיר `200` עם `executionCount: 1`; בתרחיש תקוע (`[idempotent-stuck]`) ה-replay החזיר `409 upstream_in_progress` עם `executionCount: 1`.
6. **רספונסיביות וניקיון לוגים:**
   - דסקטופ (`1440×900`): `scrollWidth: 1440`, `innerWidth: 1440` (אפס גלילה אופקית).
   - מובייל (`390×844`): `scrollWidth: 390`, `innerWidth: 390` (אפס גלילה אופקית).
   - ביקורת לוגים מלאה של קונטיינר האפליקציה אישרה `0` דליפות של סיסמאות, session cookies, סודות webhook, כתובות webhook או תוכן הודעות.

### 5.3 אימות תיקון ממצא PR #4 — קישור `reply_to_message_id`, מקביליות בסדר הפוך ומניעת השלמה כפולה
1. **בדיקות סטטיות ובנייה לאחר התיקון:**
   - `npx tsc --noEmit` — עבר (exit code `0`).
   - `npm run lint` (`eslint`) — עבר (exit code `0`).
   - `npm run build` — עבר (exit code `0`).
   - `git diff feat/checkpoint-2-storage-auth -- src/components/ui src/hooks/use-mobile.ts src/lib/themes/tweakcn-presets.ts package.json package-lock.json LICENSE` — ריק; `grep -rn "chatRepo" src/` — בתוך `src/store/` בלבד.
2. **אימות SQLite ישיר (מיגרציה, אינדקס ייחודי ומרוצי השלמה):**
   - **מיגרציה אידמפוטנטית:** מסד נתונים זמני שנבנה בסכמת `bf2d2c6` (ללא `reply_to_message_id` ועם הודעה ותשובה היסטוריות לא מקושרות) שודרג דרך `getDb()` / `initSchema()`: אומת קיום עמודת `reply_to_message_id` ואינדקס ייחודי `idx_messages_chat_reply_to`, ריצה חוזרת של `initSchema` עברה באידמפוטנטיות, ו-`beginChatTurn` עבור הודעה ישנה ללא קישור מפורש החזיר `blocked_unknown` ללא fallback ל-`seq > existing.seq`.
   - **השלמה בסדר הפוך ו-replay נפרד:** שתי בקשות (`req-A` ב-`seq 1`, `req-B` ב-`seq 2`) באותה שיחה הושלמו בסדר הפוך (B ב-`seq 3`, A ב-`seq 4`); replay של `req-A` החזיר את תשובת A (`seq 4`) ו-replay של `req-B` החזיר את תשובת B (`seq 3`).
   - **מניעת השלמה כפולה ודריסת סטטוס:** קריאה שנייה ל-`completeChatTurnIfSessionMatches` על `req-A` החזירה `committed: false, reason: 'already_completed'`; הוספה ישירה ב-SQL של שורה שנייה עם אותו `(chat_id, reply_to_message_id)` נחסמה ע"י `UNIQUE constraint failed`; `updateUserMessageStatusIfSessionMatches` על הודעה שהושלמה החזירה `false`; בקשה שסומנה `aborted` נדחתה בהשלמה עם `reason: 'not_pending'`; `clearChatMessages` ו-`deleteChat` עברו תחת `PRAGMA foreign_keys = ON`.
3. **אימות HTTP E2E ב-Docker Compose מול `scripts/mock-n8n-webhook.mjs`:**
   - **שתי בקשות מקבילות לאותה שיחה עם תשובות בסדר הפוך ו-replays נפרדים:** נשלחו במקביל לאותו `chatId` בקשה A (`concurrent-req-a`, `[delay:1500] TAG_ALPHA`) ולאחר 150ms בקשה B (`concurrent-req-b`, `[delay:150] TAG_BETA`). בקשה B חזרה והושלמה ראשונה (`seq 3`, `replyToMessageId === userB.id`, `TAG_BETA`) ובקשה A חזרה והושלמה שנייה (`seq 4`, `replyToMessageId === userA.id`, `TAG_ALPHA`), עם `2` קריאות ל-mock. לאחר מכן בוצע replay נפרד ל-`concurrent-req-a` (החזיר `messageId` של תשובה A ו-`TAG_ALPHA`) ו-replay נפרד ל-`concurrent-req-b` (החזיר `messageId` של תשובה B ו-`TAG_BETA`), ומספר הקריאות ב-`/__mock/requests` נותר `2` (**0 קריאות webhook נוספות**).
   - **מרוץ מקביל של אותו `clientRequestId`:** בקשה שנייה זהה בזמן `pending` נדחתה עם `409 request_in_progress`, הבקשה הראשונה הסתיימה ב-`200`, ה-mock קיבל קריאה `1` בלבד, וב-DB נשמרו שורת משתמש אחת ותשובה משויכת אחת.
   - **רגרסיית `Clear history` וביקורת לוגים:** מרוץ `clear` בזמן `[delay:1500]` החזיר `409 session_changed` והשאיר `0` הודעות בשיחה; בדיקת `docker logs` אימתה `0` דליפות של סודות, כתובות webhook או תוכן שיחות.

---

## 6. צילומי מסך מאימות בקרה 3

הצילומים נשמרו בתיקייה [`docs/images/checkpoint-3/`](./images/checkpoint-3/):

- [תשובת n8n דמה בעברית + קוד + `Sources` מורחבים (דסקטופ)](./images/checkpoint-3/desktop-n8n-reply-sources.png)
- [מצב `unknown` לאחר timeout — שמירת הודעת המשתמש, הערת מצב והתרעת שגיאה בעברית](./images/checkpoint-3/desktop-unknown-error-state.png)
- [מצב נקי בסשן חדש לאחר מרוץ `Clear history` בזמן המתנה](./images/checkpoint-3/desktop-clear-race-clean.png)
- [תצוגת מובייל (`390×844`) בעברית ו-RTL ללא גלילה אופקית](./images/checkpoint-3/mobile-n8n-rtl.png)

---

## 7. שער עצירה

העבודה עוצרת כאן בבקרה 3 (מול webhook דמה בלבד; ללא חיבור ל-n8n חי, ללא מיזוג של PR #1, PR #2, PR #3 או PR #4, ללא פריסה וללא תחילת בקרה 4) עד להשלמת בדיקת שמעון ולאישור מפורש של דוד.
