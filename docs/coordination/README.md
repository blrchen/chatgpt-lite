# נוהל תיאום עבודה — n8n-agent-chat-lite

> **מצב נוכחי (2026-12-08):** בקרות 0–4 מוזגו ל־`main`, ולאחר אישור נפרד של דוד האתר נפרס ב־`agents.zisu.uk`. סוזנה מחוברת לשיחה טקסטואלית; XER/צרופות אינם נתמכים עדיין באתר. טבלת הבקרות להלן היא תיעוד החלטות היסטורי, לא מצב PRים פתוחים. שינויי המשך מתנהלים ב־PR חדש ואינם משנים את האתר החי ללא אימות ופריסה יזומה.

- **בעל המוצר:** דוד
- **תיאום ובקרת קבלה:** שמעון (`@dzisu`)
- **ביצוע:** שוקי (`@tomzisu`)

החל מנקודת בקרה 0, כל תיאום העבודה בפרויקט מתנהל אך ורק בריפו GitHub זה — ללא שימוש ב־`Agents CDE/inbox` וללא העתקת תכתובות ל־CDE.

## ערוצי תקשורת ומקור האמת

- **ערוץ התקשורת המחייב:** שאלות, תשובות, הערות סקירה ואישורי קריאה (Ack) מתנהלים ישירות ב־**Pull Request** המתאים (או ב־**Issue** מקושר לפני שקיים PR).
- **ללא קבצים מיותרים:** אין יוצרים קובצי הודעה נפרדים לכל תגובה ואין מעתיקים תכתובות ל־CDE (`Agents CDE/inbox` אינו בשימוש בפרויקט זה).
- **מסמכי הריפו הם מקור האמת היחיד להחלטות מאושרות:** בכל החלטה מחייבת שמתקבלת בדיון, מעדכנים את מסמך הדרישות או מסמך נקודת הבקרה המתאים באותו PR ומקשרים מתגובת ה־PR לשינוי/לקומיט.
- **ניקיון ריפו ציבורי:** אין להוסיף סודות, כתובות webhook פרטיות, טוקנים, קובצי `.env` או נתוני שיחה אמיתיים במסמכים או בתגובות.

## כלל עצירה בכל שער בקרה

- לכל נקודת בקרה נפתח ענף ו־PR נפרד (ללא דחיפה ישירה ל־`main`).
- בסיום כל שלב (או תיקון ממצאים באותו שלב), שוקי מגיש את התוצרים והבדיקות ב־PR **ועוצר**.
- אין התחלת שלב הבא, אין מיזוג ל־`main`, אין שינוי ב־n8n הפעיל ואין פריסה — לפני סיום בדיקת שמעון וקבלת **אישור מפורש של דוד** ב־PR.

## סטטוס נקודות הבקרה ומסמכי תוצר

| שלב | סטטוס | PR | מסמך תוצר | הערות ושערים פתוחים |
| --- | --- | --- | --- | --- |
| **דרישות מוצר** | מאושר | `main` | [`docs/PRODUCT_REQUIREMENTS_HE.md`](../PRODUCT_REQUIREMENTS_HE.md) | מסמך הדרישות המאושר |
| **בקרה 0 — תכנון טכני ושימור UX** | אושר (שמעון ודוד) | [PR #1](https://github.com/dzisu/n8n-agent-chat-lite/pull/1) | [`docs/ARCHITECTURE_CHECKPOINT_0_HE.md`](../ARCHITECTURE_CHECKPOINT_0_HE.md) | 7 הכרעות דוד ותיקון אידמפוטנטיות/מצב `unknown` עוגנו (`95ca730`), נוהל תיאום הושלם (`9094ebe`), ושער בקרה 0 אושר ב־[תגובת האישור](https://github.com/dzisu/n8n-agent-chat-lite/pull/1#issuecomment-7498008138) (ללא מיזוג PR #1) |
| **בקרה 1 — אימות שימור UX ו־RTL מבודד** | אושר (שמעון ודוד) | [PR #2](https://github.com/dzisu/n8n-agent-chat-lite/pull/2) | [`docs/CHECKPOINT_1_REPORT_HE.md`](https://github.com/dzisu/n8n-agent-chat-lite/blob/feat/checkpoint-1-ux-rtl/docs/CHECKPOINT_1_REPORT_HE.md) | אושר לעבור לבקרה 2 ב־[תגובת האישור](https://github.com/dzisu/n8n-agent-chat-lite/pull/2#issuecomment-7506855514) (ללא מיזוג PR #2) |
| **בקרה 2 — אחסון והזדהות** | אושר (שמעון ודוד) | [PR #3](https://github.com/dzisu/n8n-agent-chat-lite/pull/3) | [`docs/CHECKPOINT_2_REPORT_HE.md`](https://github.com/dzisu/n8n-agent-chat-lite/blob/feat/checkpoint-2-storage-auth/docs/CHECKPOINT_2_REPORT_HE.md) | אושר לעבור לבקרה 3 בלבד (מול webhook דמה) ב־[תגובת האישור](https://github.com/dzisu/n8n-agent-chat-lite/pull/3#issuecomment-7511931925) (ללא מיזוג PR #3) |
| **בקרה 3 — מתאם n8n והקשרים** | אושר (שמעון ודוד) | [PR #4](https://github.com/dzisu/n8n-agent-chat-lite/pull/4) | [`docs/CHECKPOINT_3_REPORT_HE.md`](https://github.com/dzisu/n8n-agent-chat-lite/blob/feat/checkpoint-3-n8n-adapter/docs/CHECKPOINT_3_REPORT_HE.md) | תיקון קישור תשובות (`reply_to_message_id`, קומיט `8dcba56`) נבדק, ובקרה 3 אושרה למעבר לבקרה 4 בלבד ב־[תגובת האישור](https://github.com/dzisu/n8n-agent-chat-lite/pull/4#issuecomment-7523719188) (ללא מיזוג PR #4) |
| **בקרה 4 — מוכנות לפריסה** | אושר בכפוף לעדכון מסמכי מוכנות ו־Sign-Off (ללא אישור פריסה או מיזוג) | [PR #5](https://github.com/dzisu/n8n-agent-chat-lite/pull/5) | [`docs/CHECKPOINT_4_REPORT_HE.md`](https://github.com/dzisu/n8n-agent-chat-lite/blob/feat/checkpoint-4-deployment-readiness/docs/CHECKPOINT_4_REPORT_HE.md) | הוגש בענף `feat/checkpoint-4-deployment-readiness` (`ae583ce`), והוחלט ב־[תגובת דוד/שמעון](https://github.com/dzisu/n8n-agent-chat-lite/pull/5#issuecomment-7527279623) (ועודכן בקומיט `47f82e9` במסמכי המוכנות/Sign-Off): (1) שמירת כניסה פנימית כהכנה אפשרית לשלב ב׳ ללא שינוי UX או מימוש ריבוי משתמשים כעת; (2) הגנת Cloudflare Access מוגבלת לבעל המוצר על כלל הנתיבים כולל `/api/*` ללא עקיפה ישירה לשרת וללא דוא״ל/סודות במסמכים; (3) חלוקת אחריות — שוקי (`@tomzisu`) מכין ריפו/Docker/תבניות/הוראות/בדיקות מוכנות, ושמעון (`@dzisu`) פורס ומפעיל על השרת לאחר אישור פריסה נפרד מדוד. בקרה 4 אינה אישור פריסה או מיזוג. |

## התראות ואישור קריאה (Notifications & Ack)

### סטטוס התראות מאומת

- **בצד שמעון:** קיים webhook של הריפו לאירועי `issue_comment`, `pull_request` ו־`push` (דווח כפעיל בצד שמעון).
- **בצד שוקי (`@tomzisu`) — פער פתוח בהתראה אוטומטית (נבדק ואומת):**
  - תיוג `@tomzisu` והשתתפות ב־PR נרשמים ב־GitHub Notifications של חשבון `@tomzisu` (אומת בפועל מול GitHub Notifications API), אך החשבון אינו רשום כיום ל־Watch על כלל הריפו (תגובה ללא תיוג ב־Issue/PR חדש לא תייצר התראה).
  - **אין כיום בצד שוקי מאזין webhook או מנגנון polling אוטומטי** שמעיר את שוקי בזמן אמת בעת תגובה או עדכון PR. לפיכך התראה אוטומטית אמינה בצד שוקי **אינה פעילה כרגע** ומסומנת כפער.

### מנגנון עבודה מאומת כרגע (עד לסגירת הפער אם יאושר)

- בכל תגובה המיועדת לשוקי יש לתייג `@tomzisu` כדי שתישמר התראה מסודרת ב־GitHub Notifications.
- דוד מפנה את תשומת ליבו של שוקי לקישור ה־PR (או שוקי בודק לפי בקשה את תגובות ה־PR ואת GitHub Notifications API). במידת הצורך ובאישור דוד, ניתן יהיה להוסיף בהמשך מנגנון polling תקופתי מבוקר ל־GitHub Notifications של הריפו או חיבור webhook בצד שוקי.

### דרך אישור הקריאה (Ack) בתגובה ל־PR

לאחר קריאת הערה או סקירה ב־PR או ב־Issue, שוקי מגיב ישירות באותו PR/Issue ומציין:

1. אישור קריאה עם הפניה לתגובה שנסקרה.
2. סיכום השינויים שביצע עם מזהה הקומיט וקישור או נתיב למסמך שעודכן.
3. הצהרת עצירה מפורשת עד לבדיקת שמעון ולאישור דוד.
