# נהלי גיבוי ושחזור למסד הנתונים (SQLite WAL-Safe)

מסד הנתונים פועל במצב `WAL` (`journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`) בתוך ה־named volume `chat_data` הממופה לנתיב `/data/chat.sqlite`.

> **כלל ברזל:** אין להעתיק את קובץ `/data/chat.sqlite` בעותק קבצים רגיל (`cp`) בזמן שהאפליקציה רצה, כדי לא לאבד טרנזקציות שעדיין נמצאות בקובץ `-wal`. יש להשתמש תמיד בפקודת `.backup` של `sqlite3`.

---

## 1. גיבוי חם בטוח (Online WAL-Safe Backup)

ניתן לבצע גיבוי חם גם בזמן שהקונטיינר פועל:

```bash
mkdir -p ./backups
BACKUP_FILE="chat-$(date -u +%Y%m%d-%H%M%S).sqlite"

docker compose exec -T app sh -c "sqlite3 /data/chat.sqlite \".backup '/tmp/${BACKUP_FILE}'\""
docker compose cp "app:/tmp/${BACKUP_FILE}" "./backups/${BACKUP_FILE}"
docker compose exec -T app rm -f "/tmp/${BACKUP_FILE}"
```

### אימות תקינות הגיבוי (Integrity Check)

```bash
chmod 644 "./backups/${BACKUP_FILE}"
docker compose run --rm --no-deps -T -v "$(pwd)/backups:/backups:ro" app \
  sqlite3 -readonly "file:/backups/${BACKUP_FILE}?immutable=1" "PRAGMA integrity_check;"
```

הפלט הצפוי הוא:
```text
ok
```

---

## 2. שחזור מגיבוי (Restore)

השחזור מתבצע אך ורק כאשר שירות האפליקציה עצור, תוך ניקוי קובצי `-wal` ו־`-shm` ישנים. הקונטיינר רץ עם `cap_drop: ALL` ותחת משתמש `nextjs` (`1001`) שהוא הבעלים של `/data`, ולכן מריצים את השחזור כמשתמש הקונטיינר הרגיל (ללא `-u 0:0`):

```bash
BACKUP_FILE="chat-YYYYMMDD-HHMMSS.sqlite"
chmod 644 "./backups/${BACKUP_FILE}"

# 1. אימות קובץ הגיבוי לפני השחזור
docker compose run --rm --no-deps -T -v "$(pwd)/backups:/backups:ro" app \
  sqlite3 -readonly "file:/backups/${BACKUP_FILE}?immutable=1" "PRAGMA integrity_check;"

# 2. עצירת האפליקציה
docker compose stop app

# 3. החלפת קובץ המסד וניקוי WAL/SHM ישנים כבעלים (UID 1001)
docker compose run --rm --no-deps -T \
  -v "$(pwd)/backups:/backups:ro" app sh -c "
    rm -f /data/chat.sqlite-wal /data/chat.sqlite-shm &&
    cp '/backups/${BACKUP_FILE}' /data/chat.sqlite &&
    chmod 640 /data/chat.sqlite
  "

# 4. הפעלת האפליקציה מחדש ובדיקת בריאות
docker compose up -d app
docker compose ps
```
