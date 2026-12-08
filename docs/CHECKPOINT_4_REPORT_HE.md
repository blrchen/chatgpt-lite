# דוח אימות ומוכנות לפריסה — בקרה 4 (`n8n-agent-chat-lite`)

תאריך: 2026-12-08 · ענף: `feat/checkpoint-4-deployment-readiness` · בסיס: `feat/checkpoint-3-n8n-adapter` (`8dcba56`)
מגיש: שוקי (`@tomzisu`) · סטטוס: **מוכן לבדיקת שמעון לאחר עדכון הכרעות דוד (`PR #5 #7527279623`) — בקרה 4 אינה אישור פריסה או מיזוג; ללא פריסה וללא חיבור ל-n8n חי**

---

## 1. היקף בקרה 4 ועמידה בשערי העצירה

בהתאם להנחיית שמעון ולאישור דוד ([PR #4 תגובה #7523719188](https://github.com/dzisu/n8n-agent-chat-lite/pull/4#issuecomment-7523719188)) ולהכרעות דוד להמשך בקרה 4 והפריסה ([PR #5 תגובה #7527279623](https://github.com/dzisu/n8n-agent-chat-lite/pull/5#issuecomment-7527279623)), שלב זה עוסק ב**מוכנות לפריסה בלבד**:
- לא בוצע מיזוג של PR #1, PR #2, PR #3, PR #4 או PR #5 ל-`main`.
- לא בוצעה פריסה לשרת חי, לא הוחלף האתר הקיים ולא בוצע חיבור או שינוי מול n8n ייצורי.
- כל בדיקות ה-E2E והרגרסיה הורצו בסביבה מבודדת מול `scripts/mock-n8n-webhook.mjs` בלבד.
- קבצים מוגנים לפי `AGENTS.md` (`AGENTS.md`, `LICENSE`, `src/components/ui/**`, `src/hooks/use-mobile.ts`, `src/lib/themes/tweakcn-presets.ts`) נשמרו ללא שינוי, ולא נוסף framework בדיקות חדש.

### 1.1 הכרעות דוד וחלוקת אחריות להמשך (PR #5 תגובה #7527279623)

1. **שמירת הכניסה הפנימית (`AUTH_MODE=local`):** הכניסה הפנימית לאפליקציה נשמרת בשלב א׳ (משתמש יחיד) כהכנה אפשרית לשלב ב׳ של ריבוי משתמשים; לא מומש כעת ריבוי משתמשים ולא שונה UX הצ׳אט.
2. **הגנת Cloudflare Access בפריסה:** בעת הפריסה האתר יוגן גם ב-Cloudflare Access עם מדיניות כניסה המוגבלת לכתובת הדוא״ל המורשית של בעל המוצר (דוד) בלבד, תוך כיסוי **כלל הנתיבים כולל נתיבי `/api/*`**, וחסימת כל נתיב ישיר לשרת שעוקף אותה. כתובות דוא״ל, סיסמאות וסודות אינם נרשמים בדוקומנטציה או בריפו.
3. **חלוקת אחריות:**
   - **שוקי (`@tomzisu`):** מכין את הריפו, Docker/Compose, תבנית הגדרות ללא סודות, הוראות הפעלה/גיבוי/שחזור ובדיקות מוכנות.
   - **שמעון (`@dzisu`):** אחראי לפריסה ולהפעלה בפועל על השרת לאחר אישור פריסה נפרד מדוד.
   - **בקרה 4 אינה אישור פריסה או מיזוג.**

הערכים והסעיפים המלאים עודכנו ב-[`docs/DEPLOYMENT_CHECKLIST_HE.md`](./DEPLOYMENT_CHECKLIST_HE.md) וב-`README.md`.

---

## 2. סקירת אבטחה והקשחות שיושמו

### 2.1 חיזוק הגבלת ניסיונות כניסה (ממצא שמעון מ-PR #3)
- **סכמת SQLite ([`src/server/db/schema.ts`](../src/server/db/schema.ts)):** נוספה טבלה מתמידה `login_rate_limits (rate_key, failures, reset_at, updated_at)` ואינדקס `idx_login_rate_limits_reset_at` עם מיגרציה אידמפוטנטית ב-`SCHEMA_SQL`.
- **מימוש מתמיד וללא נעילה גלובלית ([`src/server/auth/rate-limit.ts`](../src/server/auth/rate-limit.ts)):**
  - הוסר לחלוטין המצב בזיכרון התהליך (`globalThis`) והוחלף בשמירה טרנזקציונית ב-SQLite (`withTransaction`).
  - הוסרו לחלוטין `MAX_GLOBAL_FAILURES` ו-`GLOBAL_KEY`, כך שניסיונות כניסה כושלים מצד כתובות חיצוניות אינם יכולים לנעול את דוד מכתובת תקינה.
  - נשמרו מגבלת `5` כישלונות לכתובת IP בחלון של `15` דקות, נוספה תקרת `MAX_STORED_BUCKETS = 5000` עם פינוי רשומות ישנות למניעת ניפוח טבלה, והוקשח זיהוי הלקוח ב-`extractClientRateKey`: בדיקת `X-Real-IP` תחילה, ואחריו הכתובת **הימנית ביותר** התקינה ב-`X-Forwarded-For` (עם נרמול IPv4/IPv6) למניעת עקיפה באמצעות זיוף כותרת שמאלית.

### 2.2 הקשחות שרת, CSRF, כותרות HTTP ו-PDF
- **הגנת CSRF (`verifySameOrigin` ב-[`src/server/auth/require-auth.ts`](../src/server/auth/require-auth.ts)):** נוסף אימות fallback מול `Referer` כאשר כותרת `Origin` חסרה בבקשות משנות מצב (`403 forbidden_origin` על אי-התאמה), תוך שימור תאימות לקריאות API ללא כותרות דפדפן.
- **כותרות אבטחה ([`next.config.ts`](../next.config.ts)):** הוגדר `poweredByHeader: false` והוחלו על כלל הנתיבים כותרות `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `X-Permitted-Cross-Domain-Policies: none`, ו-`Permissions-Policy: camera=(), geolocation=(), payment=(), usb=()` (תוך שמירת גישה למיקרופון לדיקטציה). מדיניות `HSTS` מתועדת ברמת ה-Reverse Proxy עם TLS כדי לא לפגוע בבדיקות localhost מבודדות.
- **נתיב `POST /api/parse-pdf` ([`src/app/api/parse-pdf/route.ts`](../src/app/api/parse-pdf/route.ts)):** נוספה כותרת `Cache-Control: no-store` לתשובת ההצלחה, ורישום השגיאות צומצם ל-`error.message` בלבד ללא הדפסת אובייקט שגיאה גולמי.

### 2.3 ניקיון תדמית Docker והקשחת Compose
- **[`.dockerignore`](../.dockerignore):** הורחב להחרגת `.env*`, `.git`, `.next`, `node_modules`, `data`, `backups`, `docs`, `config/agents.json`, `config/*.local.json`, `scripts/mock-n8n-webhook.mjs`, קובצי `.sqlite*` ו-`*.tsbuildinfo` (הקשר הבנייה ירד ל-`481.75kB`).
- **[`Dockerfile`](../Dockerfile):** הוסרה ההעתקה המלאה של `node_modules` משלב `deps` (`COPY --from=deps /app/node_modules`), כך שתמונת ההרצה מכילה אך ורק את תלויות הריצה המסוננות של `.next/standalone` ורצה תחת משתמש לא-רוט `nextjs` (`UID 1001`).
- **[`docker-compose.yml`](../docker-compose.yml):** נוספו `security_opt: ["no-new-privileges:true"]` ו-`cap_drop: ["ALL"]` תוך שימור מיפוי `127.0.0.1` בלבד, volume מתמיד `/data`, ו-`healthcheck`.
- **התאמת גיבוי ושחזור ל-`cap_drop: ALL`:** בבדיקת השחזור התגלה ש-`-u 0:0` נחסם בהסרת קובצי `-wal`/`-shm` ללא `CAP_DAC_OVERRIDE`, ולכן עודכנו [`docs/BACKUP_RESTORE_HE.md`](./BACKUP_RESTORE_HE.md) ו-[`docs/DEPLOYMENT_CHECKLIST_HE.md`](./DEPLOYMENT_CHECKLIST_HE.md) לביצוע השחזור כמשתמש הקונטיינר הבעלים (`UID 1001` — ללא `-u 0:0`), ואומתו בפועל.

---

## 3. סקירת תלויות (`npm audit`)

### 3.1 שינויים שבוצעו ב-[`package.json`](../package.json) וב-[`package-lock.json`](../package-lock.json)
- הוסרו חבילות ספקים מתות מהמקור שלא יובאו בשום מקום בקוד: `@ai-sdk/openai`, `@ai-sdk/azure`.
- שודרגו בתוך אותו major version תואם:
  - `next`: `16.2.1` -> `^16.5.1`
  - `eslint-config-next`: `16.2.1` -> `^16.5.1` (וב-[`eslint.config.mjs`](../eslint.config.mjs) נוסף `"src/hooks/use-mobile.ts"` ל-`globalIgnores` לצד `"src/components/ui/**"` כקובץ shadcn מוגן ב-`AGENTS.md`)
  - `ai`: `6.0.141` -> `^6.0.343`
  - `@ai-sdk/react`: `3.0.143` -> `^3.0.346`
- הורץ `npm audit fix` (ללא `--force`).

### 3.2 השוואת מצב לפני/אחרי
| בדיקה | לפני בקרה 4 | אחרי בקרה 4 |
| --- | --- | --- |
| `npm audit` (כלל התלויות) | `27` (`2 critical`, `9 high`, `9 moderate`, `7 low`) | **`1 high` בלבד (`xlsx`)**, `0 critical`, `0 moderate`, `0 low` |
| `npm audit --omit=dev` (ייצור בלבד) | `14` (`1 critical`, `6 high`, `1 moderate`, `6 low`) | **`1 high` בלבד (`xlsx`)**, `0 critical`, `0 moderate`, `0 low` |

### 3.3 סיכון שיורי בחבילת `xlsx` (`^0.18.5`)
- **הממצאים:** `GHSA-4r6h-8v6p-xvw6` (Prototype Pollution) ו-`GHSA-5pgg-2g8v-p4x9` (ReDoS) — ללא תיקון זמין במעלה הזרם בחבילת `xlsx` החינמית ב-npm.
- **מיגון נוכחי והמלצה:** בגרסת ה-MVP הסוכנים מוגדרים כברירת מחדל עם `supportsAttachments: false` והמערכת מוגנת בהזדהות יחידה לבעל המערכת בלבד; `xlsx` רצה בדפדפן בעיבוד קובצי Excel מצורפים בלבד (`src/lib/file-parsers/excel.ts`). **המלצה לפני פתיחת צרופות אקסל (`supportsAttachments: true`):** להחליף את `xlsx` בחלופה מתוחזקת או להסיר תמיכת `.xlsx`/`.xls` באישור דוד.

---

## 4. תוצאות בדיקות ורגרסיה מלאות (Docker נקי + Mock Webhook)

1. **בדיקות סטטיות וכללי `AGENTS.md`:**
   - `npx tsc --noEmit` — עבר (exit `0`).
   - `npm run lint` (`eslint`) — עבר עם `0 errors` (`2` warnings קיימים על `window.location.assign()` ב-`header.tsx` ו-`persona-store.ts`).
   - `npm run build` (`Next.js 16.5.1`) — עבר בהצלחה (exit `0`).
   - `git diff main -- AGENTS.md LICENSE src/components/ui src/hooks/use-mobile.ts src/lib/themes/tweakcn-presets.ts` — ריק (אפס שינויים בקבצים המוגנים).
   - `grep -rn "chatRepo" src/` — בתוך `src/store/` בלבד; `grep -rn "@ai-sdk/openai\|@ai-sdk/azure" src/ package.json` — ריק.
2. **בניית Docker נקייה (`--no-cache`) ובדיקת ניקיון תדמית:**
   - נבנתה בהצלחה תדמית `n8n-agent-chat-lite:cp4-test` בגודל `419MB`.
   - אומת בתוך הקונטיינר: ריצה כ-`UID 1001` (`nextjs`), היעדר מוחלט של `eslint`, `typescript`, `prettier`, `tailwindcss`, `/app/docs`, `/app/.env*`, `/app/config/agents.json` ו-`/app/scripts/mock-n8n-webhook.mjs`.
3. **בדיקות Fail-Closed, כותרות אבטחה, CSRF ו-`/api/parse-pdf`:**
   - עם `.env.example` לא ערוך: `/api/personas`, `/api/chats`, `/api/chat` החזירו `503 auth_not_configured`; `/chat` החזיר `307` אל `/login?error=auth_not_configured`.
   - עם הזדהות תקינה וללא `agents.json`: `/api/personas` ו-`/api/chats` החזירו `503 n8n_not_configured`.
   - אומתו כותרות אבטחה מלאות ב-`/login` ו-`Cache-Control: no-store` ב-`/api/health` והיעדר `X-Powered-By`.
   - בקשות `POST` עם `Origin` זר או ללא `Origin` עם `Referer` זר נחסמו עם `403 forbidden_origin`.
   - `POST /api/parse-pdf` מאומת עם קובץ PDF תקין בתוך התדמית הרזה החזיר `200` (`Hello Checkpoint 4 PDF`) עם `Cache-Control: no-store`.
4. **אימות E2E של הגבלת ניסיונות הכניסה המוקשחת (SQLite וללא נעילה גלובלית):**
   - נרשמו `5` שגיאות (`401`) והיחס השישי (`429 rate_limited` + `Retry-After`) עבור כל אחת מ-`3` כתובות תוקף שונות (`203.0.113.10`, `203.0.113.11`, `203.0.113.12` — `15` כישלונות מצטברים).
   - מיד לאחר `15` הכישלונות, התחברות תקינה מכתובת דוד (`X-Real-IP: 198.51.100.7`) עברה בהצלחה (`200 OK` + `Set-Cookie`) — הוכחה שאין נעילה גלובלית.
   - ניסיון זיוף `X-Forwarded-For: 192.0.2.99, 203.0.113.10` (ללא `X-Real-IP`) נחסם עם `429` לפי ההופ הימני.
   - לאחר `docker compose restart app`, אומתו רשומות `login_rate_limits` ב-`/data/chat.sqlite`, הכתובת החסומה (`203.0.113.10`) נותרה חסומה (`429`), וכתובת דוד המשיכה להתחבר (`200`).
5. **רגרסיית מקביליות, `Clear history` ואבטחת מתאם n8n (מול `scripts/mock-n8n-webhook.mjs`):**
   - **מקביליות בסדר הפוך באותה שיחה:** בקשות `cp4-conc-a` (`[delay:1500] TAG_ALPHA`) ו-`cp4-conc-b` (`[delay:150] TAG_BETA`) באותה שיחה נשמרו כש-B ב-`seq 3` ו-A ב-`seq 4`, ו-replay נפרד של A ושל B החזיר לכל אחת את התשובה המדויקת שלה עם `2` קריאות webhook בלבד (`0` קריאות נוספות).
   - **מרוץ מקביל של אותו `clientRequestId`:** הבקשה השנייה נדחתה עם `409 request_in_progress`.
   - **מרוץ `Clear history` בזמן המתנה (`contextPolicy: "none"` ו-`"recent_turns"`):** הבקשה הממתינה החזירה `409 session_changed`, מספר ההודעות נותר `0` לאחר סיום העיכוב, והפנייה הבאה נשלחה ל-`sessionId` החדש ללא שום `context` מהסשן הישן.
   - **SSRF / צרופות / `unknown`:** `webhookUrl` מהלקוח -> `400`; צרופה אצל `supportsAttachments: false` -> `400 attachments_not_supported`; שגיאת `502` -> נשמרה כ-`unknown` וניסיון חוזר נחסם עם `409 outcome_unknown_retry_blocked`.
6. **התמדת נתונים וגיבוי/שחזור WAL-Safe תחת `cap_drop: ALL`:**
   - גיבוי חם (`.backup`) ו-`PRAGMA integrity_check` החזירו `ok`; מחיקת שיחת סמן (`404` ב-GET) ולאחריה עצירה ושחזור כמשתמש הקונטיינר (`UID 1001`) החזירו את השיחה בהצלחה (`200`).
7. **רגרסיית Playwright דפדפן (`local-pw-runner:trixie`) — RTL, דסקטופ ומובייל:**
   - דסקטופ (`1440×900`): `scrollWidth === 1440` (`innerWidth: 1440`, אפס גלילה אופקית), טופס `/login` ב-`dir="rtl"`, בועות ו-Markdown עם `dir="auto"` ובלוקי קוד עם `dir="ltr"`, וכן תרחיש `Clear history` בזמן המתנה + `reload()` ללא זליגת הודעה.
   - מובייל (`390×844`): `scrollWidth === 390` (`innerWidth: 390`, אפס גלילה אופקית).
   - צילומי מסך:
     - [`desktop-login-rtl.png`](./images/checkpoint-4/desktop-login-rtl.png)
     - [`desktop-rtl-regression.png`](./images/checkpoint-4/desktop-rtl-regression.png)
     - [`mobile-rtl-regression.png`](./images/checkpoint-4/mobile-rtl-regression.png)
8. **ביקורת לוגים:** נבדקו כל `40` שורות הלוג של הקונטיינר — `0` דליפות של סיסמאות, hashes, סודות סשן, cookies, סודות webhook, כתובות webhook או תוכן שיחות.

---

## 5. דוח פערים מול מסמך הדרישות (`docs/PRODUCT_REQUIREMENTS_HE.md`)

| תחום בדרישות | מצב נוכחי | סיווג וטיפול נדרש |
| --- | --- | --- |
| **אבטחה: תמיכת תלויות (`xlsx`)** | `1 high` ללא תיקון זמין במעלה הזרם (`GHSA-4r6h-8v6p-xvw6`, `GHSA-5pgg-2g8v-p4x9`) | ב-MVP צרופות כבויות (`supportsAttachments: false`) ויש משתמש מאומת יחיד; לפני הפעלת קבצי Excel מומלץ להחליף ספרייה או להסיר תמיכת `.xlsx`/`.xls`. |
| **אידמפוטנטיות בסוכני אמת (`idempotencyVerified`)** | מוגדרת כברירת מחדל `false` (חסימת retry על `unknown` למניעת כפילות) | דורש תיעוד והוכחת E2E מול workflow אמיתי בסביבת ניסוי לפני הפעלת `idempotencyVerified: true`. |
| **מארח יעד, Cloudflare Access ו-Reverse Proxy** | הוגדר מודל היעד ([`docs/DEPLOYMENT_CHECKLIST_HE.md`](./DEPLOYMENT_CHECKLIST_HE.md)): כניסה פנימית + Cloudflare Access על כלל הנתיבים כולל `/api/*` וללא נתיב עוקף ישיר לשרת | הפריסה וההפעלה בפועל על השרת הן באחריות שמעון (`@dzisu`) אך ורק לאחר אישור פריסה נפרד מדוד (בקרה 4 אינה אישור פריסה או מיזוג). |
| **צרופות, קול, חיפוש אינטרנטי ופרסונות מהממשק** | מנוהלים כפערי MVP שאושרו בבקרה 0 (`PR #1`): allowlist שרת בלבד, צרופות כבויות כברירת מחדל, דיקטציה בדפדפן תלוית שפה/דפדפן, עצירת תשובה קוטעת HTTP אך ריצת n8n קיימת ממשיכה | תואם החלטות בקרה 0; הרחבה עתידית דורשת החלטת מוצר נפרדת. |
| **תרגום מלא של תוויות הממשק** | תוויות ממשק הליבה נשארו באנגלית מקורית עם RTL נקודתי לפי הדרישה; מסך `/login` והתראות n8n בעברית | תואם סעיף 2.1 ("תרגום מלא של כל תוויות המקור אינו תנאי ל-MVP"). |
| **התראה אוטומטית לשוקי ב-GitHub** | אין מאזין webhook בצד שוקי (תועד ב-`docs/coordination/README.md`) | דוד מפנה לקישור PR או שוקי בודק לפי בקשה (`@tomzisu`). |

---

## 6. הצהרת עצירה

העבודה עוצרת כאן בסיום **בקרה 4 — מוכנות לפריסה בלבד**, בהמתנה לבדיקת שמעון ולהחלטה נפרדת של דוד. **בקרה 4 אינה אישור לפריסה או למיזוג PR #1–#5; שוקי אינו פורס, אינו מחבר ל-n8n חי ואינו מחליף את האתר הקיים.**
