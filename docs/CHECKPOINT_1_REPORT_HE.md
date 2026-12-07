# דוח אימות בקרה 1 — שימור UX ותיקוני עברית ו-RTL בסביבה מבודדת

תאריך: 2026-12-07 · ענף: `feat/checkpoint-1-ux-rtl` · בסיס: `main` (`a99a029`)
מגיש: שוקי (`@tomzisu`) · סטטוס: ממתין לבדיקת שמעון (`@dzisu`) ולאישור מפורש של דוד לפני בקרה 2

---

## 1. היקף נקודת הבקרה והגבולות שנשמרו

- **מטרה:** אימות שימור חוויית המשתמש המקורית (`blrchen/chatgpt-lite`) עם התאמות עברית ו-RTL נקודתיות בסביבה מבודדת ועל נתוני דמה בלבד (`src/lib/mock-seed.ts`).
- **מחוץ להיקף (ללא שינוי בבקרה 1):** ללא מסד נתונים SQLite, ללא שכבת הזדהות/Proxy, ללא חיבור ל-n8n חי או שינוי workflows, ללא שינוי תלויות (`package.json`, `package-lock.json`) וללא שינוי קובץ `LICENSE`.

---

## 2. מיפוי השינויים מול תכנון בקרה 0 והכרעות PR #1

### 2.1 עברית ו-RTL נקודתיים (`dir="auto"`, בידוד LTR לקוד ו-Logical Properties)
- `src/components/chat/message.tsx`:
  - הוספת `dir="auto"` ו-`text-start` לגוף הודעות המשתמש (`UserMessage`).
- `src/components/markdown/markdown.tsx`:
  - הוספת `dir="auto"` ו-`text-start` לכותרות (`h1`–`h4`), פסקאות (`p`), רשימות (`ul`, `ol`, `li`), ציטוטים (`blockquote` עם `border-s-2 ps-4` במקום `border-l-2 pl-4`), טבלאות (`table`, `th`, `td` עם `text-start`) וקישורים (`a` עם `[unicode-bidi:isolate]`).
  - שמירה על `dir="ltr"`, `text-left` ו-`[unicode-bidi:isolate]` בקוד מוטבע (`code`) ובלוקי קוד (`pre`).
- `src/app/globals.css`:
  - תיקון `table th, table td` ל-`text-start`, הוספת `unicode-bidi: isolate` עבור `.markdown-body code`, והבטחת `direction: ltr; unicode-bidi: isolate; text-align: left;` עבור `.markdown-body pre, .markdown-body pre code`.
- `src/components/chat/composer/composer-textarea.tsx`:
  - הוספת `dir="auto"` ל-`Textarea` של תיבת הקלט ויישור `text-start` + `inset-x-4` + `dir="auto"` ל-placeholder ולתצוגת התמלול הזמני (`interimTranscript`).
- `src/components/chat/sidebar-chat-item.tsx` ו-`src/components/chat/sidebar-rename-dialog.tsx`:
  - הוספת `dir="auto"` (ו-`text-start` ב-tooltip) לכותרות שיחה בסרגל הצד ולשדה שינוי שם השיחה (`#chat-rename-title`).

### 2.2 החלטות המוצר מ-PR #1
1. **ספריית פרסונות לקריאה ובחירה בלבד (החלטה 1):**
   - `src/app/chat/persona-panel.tsx`: הסרת כפתורי `Create persona`, `Edit` ו-`Delete` (ודיולוג המחיקה), הצגת רשימת הפרסונות המוגדרת (`DefaultPersonas`) לקריאה, חיפוש והתחלת שיחה (`Start`) בלבד עם `dir="auto"` לשם ולתיאור הפרסונה.
   - `src/lib/chat-utils.ts` ו-`src/store/persona-store.ts`: הגדרת שתי פרסונות דמה לבקרה 1 (`סוכן כללי` ו-`סוכן מחקר וסיכום`) עם `supportsAttachments: false` וזיהוי אחיד שלהן דרך `DefaultPersonas` / `findDefaultPersonaById`.
2. **כפתור צרופות גלוי ומושבת עם הסבר (החלטה 2):**
   - `src/lib/types.ts`: הוספת `supportsAttachments?: boolean` לממשק `Persona`.
   - `src/components/chat/chat-composer.tsx` ו-`src/components/chat/composer/composer-toolbar.tsx`: חישוב `supportsAttachments` לפי הפרסונה הפעילה; שמירת כפתור הצרופות (`Paperclip`) גלוי אך מושבת עם הסבר ב-tooltip וב-`aria-label` (`Attachments are not supported for this agent yet`), ומניעת הדבקת קבצים כשצרופות אינן נתמכות.
3. **שפת מיקרופון (החלטה 3):**
   - `src/hooks/use-voice-recognition.ts`: הגדרת `navigator.language || 'he-IL'` עבור `recognition.lang`.
4. **גזירת כותרת אוטומטית מהודעה ראשונה בכל פרסונה (החלטה 5):**
   - `src/store/chat-store.ts`: הסרת ההגבלה ל-`DefaultPersona` בלבד מתוך `deriveConversationTitleIfNeeded`, כך שגם שיחות בפרסונות משניות מקבלות כותרת אוטומטית מההודעה הראשונה תוך שמירה על שינוי שם ידני (`Rename...`).
5. **נתוני דמה מבודדים לבקרה 1:**
   - `src/lib/mock-seed.ts` ו-`src/store/chat-store.ts`: טעינת שתי שיחות דמה בעלייה ראשונה כשזיכרון `localStorage` ריק (`בדיקת עברית, RTL וקוד` תחת `Pinned`, ו-`השוואת חלופות הזדהות — סוכן מחקר` תחת `Recent`), כולל עברית, אנגלית, כתובות URL, מספרי גרסה, רשימות, ציטוט, קוד YAML/TS וטבלה.

---

## 3. עמידה בכללי `AGENTS.md`

אומת שלא נערכו הקבצים המוגנים ושהגבולות נשמרו:
- `src/components/ui/**` — ללא שינוי.
- `src/hooks/use-mobile.ts` — ללא שינוי.
- `src/lib/themes/tweakcn-presets.ts` — ללא שינוי.
- `package.json`, `package-lock.json`, `LICENSE` — ללא שינוי, ולא התווסף framework בדיקות חדש.
- `chatRepo` ממשיך להיות מיובא מתוך `src/store/` בלבד.

---

## 4. תוצאות אימות ובדיקות

### 4.1 בדיקות קוד ובנייה
- `npm run lint` (`eslint`) — עבר ללא שגיאות (exit code `0`).
- `npx tsc --noEmit` — עבר ללא שגיאות TypeScript (exit code `0`).
- `npm run build` — עבר בהצלחה על קוד בקרה 1 ללא שינוי מקור לאחריו.

### 4.2 אימות דפדפן מבודד ב-Docker (`local-pw-runner:trixie`, Chromium headless על `http://127.0.0.1:3100/chat`)
הרצת בדיקת הדפדפן הסתיימה בהצלחה מלאה (`ALL CHECKPOINT 1 VERIFICATIONS PASSED.`):

1. **ביקורת DOM ו-RTL בדסקטופ (`1440×900`, `locale: he-IL`):**
   - `overflow: false` (`scrollWidth: 1440`, `innerWidth: 1440`) — אפס גלילה אופקית.
   - `userTextDir: 'auto'`, `h2Dir: 'auto'`, `pDir: 'auto'`, `ulDir: 'auto'`, `olDir: 'auto'`, `bqDir: 'auto'`, `tableDir: 'auto'`, `sidebarItemDir: 'auto'`.
   - `preDir: 'ltr'`, `inlineCodeDir: 'ltr'`.
2. **זרימות UX מקוריות והחלטות בקרה 1 בדסקטופ:**
   - מעבר בין שיחות (`Pinned` / `Recent`) עם בידוד תוכן נקי.
   - `Persona Library`: אפס כפתורי `Create persona` / `Edit` / `Delete`, הצגת שתי פרסונות הדמה, סינון חיפוש (`מחקר`), ופתיחת שיחה חדשה עם `סוכן מחקר וסיכום`.
   - `Composer`: `dir="auto"` בתיבת הקלט, כפתור צרופות גלוי ומושבת עם ה-tooltip המותאם, וגזירת כותרת אוטומטית בשליחת הודעה בפרסונה המשנית.
   - פעולות סרגל ושיחה: `New chat`, `Rename...` (עם `dir="auto"` בקלט), `Pin` / `Unpin`, ו-`Clear history`.
3. **אימות מובייל (`390×844`, `isMobile: true`, `locale: he-IL`):**
   - `overflow: false` (`scrollWidth: 390`, `innerWidth: 390`) — אפס גלילה אופקית.
   - אימות תצוגת טבלה, בלוק קוד, תוכן מעורב, תיבת קלט ומגירת סרגל הצד במובייל.

---

## 5. צילומי מסך להשוואה (לפני ואחרי)

כל הצילומים נשמרו בתיקייה [`docs/images/checkpoint-1/`](./images/checkpoint-1/):

- בסיס (`main` לפני השינויים):
  - [Desktop לפני](./images/checkpoint-1/baseline-desktop-mixed-rtl.png)
  - [Mobile לפני](./images/checkpoint-1/baseline-mobile-mixed-rtl.png)
- בקרה 1 (אחרי תיקוני RTL ושימור UX):
  - [Desktop תוכן מעורב — חלק עליון](./images/checkpoint-1/checkpoint1-desktop-mixed-rtl-top.png)
  - [Desktop תוכן מעורב — בלוק קוד, טבלה ופסקה באנגלית](./images/checkpoint-1/checkpoint1-desktop-mixed-rtl.png)
  - [Desktop ספריית פרסונות לקריאה בלבד](./images/checkpoint-1/checkpoint1-desktop-persona-library.png)
  - [Desktop תיבת קלט RTL + tooltip כפתור צרופות מושבת](./images/checkpoint-1/checkpoint1-desktop-composer-rtl.png)
  - [Mobile תוכן מעורב ותיבת קלט](./images/checkpoint-1/checkpoint1-mobile-mixed-rtl.png)
  - [Mobile מגירת סרגל הצד](./images/checkpoint-1/checkpoint1-mobile-sidebar.png)

---

## 6. שער עצירה

העבודה עוצרת כאן בבקרה 1 (ללא מיזוג ל-`main`, ללא פריסה, ללא שינוי ב-n8n וללא תחילת בקרה 2) עד להשלמת בדיקת שמעון ולאישור מפורש של דוד.
