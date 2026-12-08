# מדריך פריסה, הפעלה, גיבוי ו-Rollback

> **סטטוס (2026-12-08):** בקרות 0–4 מוזגו לאחר אישור דוד, והאתר נפרס ב־`agents.zisu.uk` באחריות שמעון. מסמך זה נשאר נוהל לשדרוגים ולפריסות נוספות; שערי האישור ההיסטוריים אינם הרשאה אוטומטית לפריסה עתידית. אין לפרסם בו סודות, כתובות webhook פרטיות או נתוני משתמש.

---

## 1. חלוקת אחריות ומודל הגנה (הכרעות דוד בבקרה 4)

בהתאם להחלטת בעל המוצר (דוד) ב-[PR #5 תגובה #7527279623](https://github.com/dzisu/n8n-agent-chat-lite/pull/5#issuecomment-7527279623):

1. **שמירת הכניסה הפנימית באפליקציה (`AUTH_MODE=local`):**
   - הכניסה הפנימית לאפליקציה נשמרת בשלב א׳ (אתר אישי למשתמש יחיד) כשכבת הגנה נוספת וכהכנה אפשרית לשלב ב׳ של ריבוי משתמשים.
   - **איסור הרחבה כעת:** אין לממש כעת ריבוי משתמשים ואין לשנות את UX הצ׳אט.
2. **הגנת Cloudflare Access בפריסה:**
   - בעת הפריסה האתר יוגן גם באמצעות Cloudflare Access, עם מדיניות כניסה המוגבלת לכתובת הדוא״ל המורשית של בעל המוצר (דוד) בלבד.
   - **כיסוי מלא ללא החרגות:** חובה לוודא שמדיניות Cloudflare Access חלה על **כל** הנתיבים באפליקציה, כולל כלל נתיבי `/api/*` (ללא נתיב פתוח או עקיפה).
   - **חסימת עקיפה ישירה לשרת המארח (Origin):** חובה לוודא שאין שום נתיב ישיר לשרת שעוקף את Cloudflare Access (לדוגמה: האזנת האפליקציה על `127.0.0.1` בלבד וחשיפה אך ורק דרך Cloudflare Tunnel / `cloudflared`, או חומת אש בשרת המתירה גישה מטווחי Cloudflare בלבד עם אימות מקור כגון Authenticated Origin Pulls / mTLS, ולעולם ללא חשיפת פורט `3000` או גישה ישירה ל-IP של השרת).
   - **כלל אבטחת תיעוד:** אין לרשום בריפו, במסמכים או בתגובות כתובת דוא״ל, סיסמה, טוקן או סוד כלשהו.
3. **חלוקת אחריות מחייבת:**
   - **שוקי (`@tomzisu`):** מכין את הריפו, Docker/Compose, תבניות הגדרות ללא סודות (`.env.example`, `config/agents.example.json`), הוראות הפעלה/גיבוי/שחזור ו-Rollback, ובדיקות מוכנות מבודדות מול mock webhook בלבד. אינו מבצע פריסה, אינו מחבר ל-n8n חי ואינו מחליף את האתר הקיים.
   - **שמעון (`@dzisu`):** אחראי לפריסה ולהפעלה בפועל על השרת (כולל הגדרת Cloudflare Access, ניתוב/Proxy ללא עקיפה, הזנת סודות מחוץ ל-Git והפעלת השירות), אך ורק לאחר אישור פריסה נפרד מדוד.
   - **דוד (בעל המוצר):** מאשר שערי בקרה, מאשר פריסה בנפרד, ומחליט בנפרד על מיזוג והחלפת האתר הקיים (Cutover).

---

## 2. דרישות קדם והקשחת מארח

- Docker Engine + Docker Compose v2.
- שכבת Cloudflare Access + Reverse Proxy / Cloudflare Tunnel עם TLS/HTTPS תקף (למשל `cloudflared`, Caddy או Nginx).
- **חוק ברזל ברשת:**
  - קונטיינר האפליקציה מאזין על `127.0.0.1:${APP_PORT:-3000}:3000` בלבד.
  - לעולם אין לחשוף את פורט `3000` ישירות ל-`0.0.0.0` או לאינטרנט, ואין להשאיר נתיב גישה ישיר ל-origin שעוקף את Cloudflare Access.
  - הקונטיינר רץ תחת משתמש לא-רוט `nextjs` (`UID/GID 1001`), עם `no-new-privileges:true` ו-`cap_drop: [ALL]`.

---

## 3. הגדרת Cloudflare Access, Reverse Proxy וכותרות חובה

האפליקציה מסתמכת על כותרות הפרוקסי עבור שני מנגנוני אבטחה קריטיים:
1. **הגבלת ניסיונות כניסה לפי IP (`src/server/auth/rate-limit.ts`):** השרת בודק תחילה `X-Real-IP`, ואחריו את הכתובת הימנית ביותר ב-`X-Forwarded-For`. לכן חובה שהפרוקסי **ידרוס** את `X-Real-IP` לכתובת הלקוח האמיתית (`$remote_addr` / `{remote_host}`) כדי שגורם חיצוני לא יוכל לזייף כותרות ולעקוף נעילה.
2. **הגנת CSRF (`verifySameOrigin`):** השרת משווה את `Origin`/`Referer` מול `X-Forwarded-Host` (או `Host`).

### דוגמת Caddy (`Caddyfile`)

```caddyfile
chat.example.com {
  encode zstd gzip

  header {
    Strict-Transport-Security "max-age=31536000; includeSubDomains"
  }

  reverse_proxy 127.0.0.1:3000 {
    header_up X-Real-IP {remote_host}
    header_up X-Forwarded-Host {host}
    header_up X-Forwarded-Proto {scheme}
    flush_interval -1
  }
}
```

### דוגמת Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name chat.example.com;

    # ssl_certificate / ssl_certificate_key ...
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

        # נדרש עבור SSE/streaming וזמני תגובה ארוכים של n8n (>= timeoutMs)
        proxy_buffering off;
        proxy_read_timeout 320s;
        proxy_send_timeout 320s;
    }
}
```

### שילוב עם Cloudflare Access / Cloudflare Tunnel

- **כיסוי אחיד של האפליקציה וה-API:** מדיניות Cloudflare Access (המוגבלת לכתובת הדוא״ל המורשית של בעל המוצר בלבד) חייבת לחול על הדומיין כולו ועל כל הנתיבים, כולל כל נתיבי `/api/*`. יש לוודא בחומת האש או באמצעות `cloudflared` שאין שום נתיב ישיר לשרת שעוקף את Cloudflare Access.
- **כותרות `Host` / `X-Forwarded-Host` ל-CSRF (`verifySameOrigin`):** יש לוודא ש-`Host` או `X-Forwarded-Host` המגיעים ל-Next.js משקפים את הדומיין הציבורי של האתר כדי שבדיקת `Origin`/`Referer` על בקשות `POST`/`PATCH`/`DELETE` תעבור תקין.
- **זיהוי כתובת לקוח ב-`login_rate_limits`:** כאשר התנועה עוברת דרך Cloudflare מאומת אל Reverse Proxy פנימי, יש לדרוס את `X-Real-IP` ב-Proxy הפנימי לפי `CF-Connecting-IP` כדי שהמונה יתבסס על כתובת הלקוח ולא על כתובת ה-Edge (ואם אין Cloudflare לפני ה-Proxy, לדרוס לפי `$remote_addr` / `{remote_host}`). בחיבור ישיר של `cloudflared` ל-`127.0.0.1:3000`, חסימת גישה לא מורשית מתבצעת ממילא בשכבת Cloudflare Access עוד לפני הגעה לאפליקציה.
- **זרם תשובות (`POST /api/chat`):** יש לוודא כי אין buffering בנתיב וכי זמני ה-timeout של המנהרה וה-Proxy תואמים לזמן הריצה המרבי של n8n (`>= timeoutMs`).

---

## 4. הקמת סודות ותצורה מחוץ ל-Git

1. **הכנת משתני סביבה מחוץ ל־Git:** בבדיקה מבודדת בלבד אפשר ליצור `.env` ייעודי לפי התבנית. בייצור יש להשתמש במאגר הסודות המאושר וב־Compose שמזריק לקונטיינר **רק** את המפתחות שהוא צריך. אין להוסיף `env_file` גורף אם `.env` מצביע לקובץ סודות משותף של השרת.
   ```bash
   cp .env.example .env
   chmod 600 .env
   ```
2. **הפקת ערכי אבטחה:**
   - סיסמה חזקה לבעלים:
     ```bash
     node scripts/hash-password.mjs
     ```
     יש להעתיק את הפלט (`scrypt:<saltHex>:<hashHex>`) אל `APP_AUTH_PASSWORD_HASH` ב-`.env`.
   - מפתח חתימת סשן (`32+` תווים):
     ```bash
     openssl rand -base64 32
     ```
     יש להעתיק אל `APP_SESSION_SECRET`.
3. **וידוא דגלי ייצור ב-`.env`:**
   - `AUTH_MODE=local`
   - `APP_COOKIE_SECURE=true` (חובה מאחורי HTTPS/TLS; `false` מותר אך ורק בבדיקת localhost מבודדת).
   - `N8N_ALLOW_INSECURE_HTTP_WEBHOOKS=false` (חובה בייצור — מתיר כתובות `https://` בלבד).
4. **הכנת קובץ סוכנים `/config/agents.json` (מחוץ ל-Git):**
   - להעתיק את `config/agents.example.json` אל נתיב מאובטח מחוץ לריפו (או `./config/agents.json` המוחרג ב-`.gitignore` וב-`.dockerignore`, עם הרשאות `chmod 640`).
   - להסיר הערה משורת ה-mount ב-`docker-compose.yml`:
     `- ./config/agents.json:/config/agents.json:ro`
   - להזין שמות משתני סביבה ב-`authTokenEnv` ולמלא את ערכי הסוד האמיתיים ב-`.env`.
   - למפות ב־Compose במפורש כל `authTokenEnv` של סוכן פעיל. תצורת סוכן תקינה ללא ערך הסוד תיכשל סגורה, ואין לעקוף זאת באמצעות הזרקת כל משתני הסביבה של השרת.
   - **מדיניות אידמפוטנטיות מחייבת:** להשאיר `"idempotencyVerified": false` בכל סוכן אמת עד לבדיקת E2E מלאה על workflow שאינו ייצורי.

---

## 5. נוהל הפעלה ושדרוג בטוח (Startup & Upgrade)

### הפעלה ראשונית

```bash
# ב-Compose המצורף לריפו התדמית נבנית מתוך המקור.
docker compose config --quiet
docker compose build app
docker compose up -d app
docker compose ps
```

בסטאק ייצור מומלץ להצמיד לתדמית תגית של קומיט ידוע ולשמור את התגית הקודמת ל־rollback. בניית `docker build -t ...` נפרדת אינה מצמידה את התגית הזו אוטומטית לשירות ב־Compose.

### בדיקות Smoke מיידיות לאחר הפעלה

```bash
# 1. בריאות השרת ו-SQLite
curl -fsS http://127.0.0.1:3000/api/health
# צפוי: {"status":"ok"}

# 2. אימות Fail-Closed / חסימת גישה לא מאומתת
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/chats
# צפוי: 401 (ולעולם לא 200)

# 3. בדיקת כותרות אבטחה
curl -sI http://127.0.0.1:3000/login | grep -iE "x-frame-options|x-content-type-options|referrer-policy|x-powered-by"

# 4. בדיקת ניקיון לוגים (וידוא שאין סיסמאות, cookies, כתובות webhook או תוכן שיחות)
docker compose logs --tail=100 app
```

**בדיקות מוכנות שה־healthcheck אינו מחליף:** `/api/health` בודק SQLite בלבד. אחרי כניסה יש לוודא ש־`GET /api/personas` מחזיר 200 ולפחות סוכן מאושר אחד; ללא תצורת סוכנים הוא מחזיר 503 והמשתמש אינו יכול לפתוח שיחה. לפני פתיחת האתר יש לשלוח הודעת בדיקה בטוחה וייחודית דרך `POST /api/chat`, לאמת תשובה בפועל ולא להסתפק בהצלחת ה־workflow. שער n8n חייב להחזיר JSON עם `reply`/`output`/`text` לא ריקים; השדה `response` לבדו אינו נתמך ויגרום ל־`502` גם אם הסוכן השיב. אחרי תוצאה לא ידועה **אין לשלוח שוב את אותו request באופן עיוור**. לבסוף, בקשות אנונימיות לדף הראשי ול־`/api/*` חייבות להיחסם ב־Cloudflare Access, ו־origin לא ייחשף ישירות.

### לפני כל שדרוג עתידי

1. **חובה לבצע גיבוי WAL-Safe ואימות שלמות** לפני משיכת קוד או בנייה מחדש (ראו [`docs/BACKUP_RESTORE_HE.md`](./BACKUP_RESTORE_HE.md)).
2. לתייג את התדמית היציבה הקודמת (למשל `n8n-agent-chat-lite:prev`) לפני החלפת התדמית החדשה.

---

## 6. גיבוי ושחזור

ראו נוהל מלא ומאומת ב-[`docs/BACKUP_RESTORE_HE.md`](./BACKUP_RESTORE_HE.md):
- גיבוי חם תוך כדי ריצה באמצעות `sqlite3 /data/chat.sqlite ".backup ..."` בלבד (לעולם לא `cp` גולמי בזמן עבודה).
- אימות כל גיבוי באמצעות `PRAGMA integrity_check;` (`ok`).
- שמירת עותקי גיבוי מוצפנים או בסביבה מוגנת עם גישה לבעלים בלבד.

---

## 7. נוהל Rollback (חזרה לגרסה קודמת)

במקרה של תקלה לאחר שדרוג, יש לפעול לפי הסדר הבא:

1. **עצירת השירות החדש:**
   ```bash
   docker compose stop app
   ```
2. **שחזור בסיס הנתונים מגיבוי הטרום-שדרוג** (בפרט אם הגרסה החדשה ביצעה שינוי סכמה שאינו תואם לאחור):
   ```bash
   BACKUP_FILE="chat-pre-upgrade-YYYYMMDD-HHMMSS.sqlite"
   chmod 644 "./backups/${BACKUP_FILE}"

   # אימות הגיבוי לפני שחזור
   docker compose run --rm --no-deps -T -v "$(pwd)/backups:/backups:ro" app \
     sqlite3 -readonly "file:/backups/${BACKUP_FILE}?immutable=1" "PRAGMA integrity_check;"

   # החלפה בטוחה וניקוי קובצי WAL/SHM ישנים כבעלים (UID 1001, תואם cap_drop: ALL)
   docker compose run --rm --no-deps -T \
     -v "$(pwd)/backups:/backups:ro" app sh -c "
       rm -f /data/chat.sqlite-wal /data/chat.sqlite-shm &&
       cp '/backups/${BACKUP_FILE}' /data/chat.sqlite &&
       chmod 640 /data/chat.sqlite
     "
   ```
3. **חזרה לקומיט / תדמית Docker הקודמת:**
   - לחזור לקומיט היציב הקודם או לשנות את תגית התדמית ב-`docker-compose.yml` לתגית היציבה הקודמת (למשל `n8n-agent-chat-lite:prev`), או לבנות מחדש מהקומיט הקודם.
4. **הפעלה מחדש ואימות:**
   ```bash
   docker compose up -d app
   curl -fsS http://127.0.0.1:3000/api/health
   docker compose logs --tail=50 app
   ```
5. **שימור יישום ישן (Coexistence):** היישום הקיים וה-workflows הקיימים נשארים ללא שינוי ובנפרד עד שדוד יאשר במפורש מעבר (cutover). במקרה הצורך ניתן להפנות את ה-Reverse Proxy חזרה ליישום הישן בתוך שניות.

---

## 8. רשימת תיוג לפני אישור פריסה ו-Cutover (Sign-Off)

> **הפרדת שלבים מחייבת:** בקרה 4 מאשרת את מוכנות הריפו, ה-Docker, התבניות והנהלים בלבד — **בקרה 4 אינה אישור פריסה או מיזוג**. השלמת תוצרי המוכנות בריפו היא באחריות שוקי (`@tomzisu`); הפריסה וההפעלה בפועל על השרת הן באחריות שמעון (`@dzisu`) לאחר קבלת אישור פריסה נפרד מדוד.

### א. שער מוכנות הריפו (באחריות שוקי — ללא פריסה וללא מיזוג)
- [x] קוד האפליקציה, ה-Dockerfile, `docker-compose.yml`, `.env.example`, `config/agents.example.json` ונהלי ההפעלה/גיבוי/שחזור מוכנים ומאומתים מול mock webhook בלבד.
- [x] הכניסה הפנימית (`AUTH_MODE=local`, משתמש יחיד בשלב א׳) נשמרת ללא מימוש ריבוי משתמשים וללא שינוי UX הצ׳אט.
- [x] אין בריפו או במסמכים שום כתובת דוא״ל, סיסמה, טוקן, סוד או כתובת פרטית.

### ב. תנאי סף לפריסה בפועל על השרת (באחריות שמעון, לאחר אישור פריסה נפרד מדוד)
- [ ] התקבל אישור פריסה נפרד ומפורש מבעל המוצר (דוד) ב-GitHub PR.
- [ ] Cloudflare Access מוגדר ומאומת עם מדיניות כניסה המוגבלת לכתובת הדוא״ל המורשית של בעל המוצר (דוד) בלבד (ללא שמירת כתובת הדוא״ל בריפו).
- [ ] אומת שמדיניות Cloudflare Access חלה על **כלל הנתיבים כולל כל נתיבי `/api/*`**, ונבדק אקטיבית שאין שום נתיב ישיר לשרת המארח (origin) שעוקף את Cloudflare Access.
- [ ] שכבת הכניסה הפנימית (`AUTH_MODE=local`) פעילה ומאומתת מאחורי Cloudflare Access + Reverse Proxy / Tunnel עם TLS תקף, HSTS, כותרות Host/IP תקינות ו-`proxy_buffering off`.
- [ ] `.env` מוגדר מחוץ ל-Git עם `APP_COOKIE_SECURE=true`, `N8N_ALLOW_INSECURE_HTTP_WEBHOOKS=false`, סיסמת scrypt חזקה ו-`APP_SESSION_SECRET` אקראי.
- [ ] `config/agents.json` מורכב ב-`:ro` מחוץ ל-Git, ומופנה לסוכני בדיקה/ייעוד מאושרים בלבד (עם `idempotencyVerified: false` עד הוכחת אידמפוטנטיות בצד n8n).
- [ ] גיבוי WAL-safe + שחזור נבדקו על מארח היעד, והוגדר תזמון גיבוי אוטומטי.
- [ ] הוחלט כיצד לטפל בפער `xlsx` (השבתת צרופות `supportsAttachments: false` עבור סוכנים שלא צריכים קבצים, או החלפת ספריית Excel בעתיד לפני פתיחת צרופות).

### ג. שער מיזוג ו-Cutover (באחריות דוד — החלטה נפרדת)
- [ ] התקבל אישור נפרד של דוד למיזוג PR #1–#5 ולהחלפת האתר הקיים (Cutover), כולל תיאום ניתוב n8n חי אם נדרש.
