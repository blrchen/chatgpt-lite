import type { DatabaseSync } from 'node:sqlite'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS chats (
  id          TEXT PRIMARY KEY,
  persona_id  TEXT NOT NULL,
  session_id  TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chats_pinned_updated
  ON chats (pinned DESC, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS messages (
  id                TEXT PRIMARY KEY,
  chat_id           TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,
  role              TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  parts_json        TEXT NOT NULL,
  text_content      TEXT NOT NULL DEFAULT '',
  client_request_id TEXT,
  status            TEXT NOT NULL DEFAULT 'completed'
                    CHECK (status IN ('pending', 'completed', 'failed', 'unknown', 'aborted')),
  created_at        TEXT NOT NULL,
  UNIQUE (chat_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_messages_chat_seq
  ON messages (chat_id, seq ASC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_chat_client_req
  ON messages (chat_id, client_request_id)
  WHERE client_request_id IS NOT NULL;
`

export function initSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL)
}
