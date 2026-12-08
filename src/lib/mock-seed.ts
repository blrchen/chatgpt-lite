import { DefaultPersona, SecondaryMockPersona } from '@/lib/chat-utils'
import type { Chat, ChatMessage } from '@/lib/types'

export interface Checkpoint1MockSeed {
  chats: Chat[]
  messagesByChatId: Record<string, ChatMessage[]>
  activeChatId: string
}

const DEMO_CHAT_ID = 'mock-chat-rtl-demo'
const RESEARCH_CHAT_ID = 'mock-chat-research-demo'

const ASSISTANT_RTL_MARKDOWN = [
  '## סיכום הגדרת Docker Compose ו־SQLite (WAL)',
  '',
  'כדי להריץ את היישום ב־Docker עם התמדה בטוחה של מסד הנתונים `chat.sqlite` בגרסה 2.4.1, מומלץ להגדיר:',
  '',
  '- הצמדת named volume לתיקייה `/data` בהרשאות `1001:1001` וגישה פנימית דרך `127.0.0.1:3000`.',
  '- הפעלת מצב WAL באמצעות `PRAGMA journal_mode = WAL;` ואימות מול [תיעוד הדוגמה](https://example.com/docs/v2?port=3000).',
  '',
  '### שלבי הקמה מהירים',
  '',
  '1. יצירת קובץ `.env` מקומי (ללא שמירה ב־Git) והגדרת `N8N_AGENTS_CONFIG_PATH=/config/agents.json`.',
  '2. הפעלת הקונטיינר עם בדיקת בריאות מול `/api/health` כל `30s`.',
  '3. ביצוע גיבוי חם תקופתי באמצעות `.backup` לפני שדרוג גרסה.',
  '',
  '> הערת בטיחות: אין לחשוף את פורט `3000` ישירות לאינטרנט, ואין לרשום טוקנים או תוכן שיחות ללוגים.',
  '',
  '```yaml',
  'services:',
  '  chat-app:',
  '    image: n8n-agent-chat-lite:local',
  '    ports:',
  '      - "127.0.0.1:3000:3000"',
  '    volumes:',
  '      - chat_data:/data',
  '    environment:',
  '      - SQLITE_PATH=/data/chat.sqlite',
  '```',
  '',
  '| רכיב | פורט / נתיב | הערה |',
  '| --- | --- | --- |',
  '| אפליקציה | `127.0.0.1:3000` | מאחורי Reverse Proxy |',
  '| מסד נתונים | `/data/chat.sqlite` | מצב WAL פעיל (5000ms) |',
  '| בריאות | `GET /api/health` | מחזיר `200 OK` |',
  '',
  'English note: This closing paragraph verifies that LTR prose (`npm run build`, version `2.4.1`) remains left-aligned while Hebrew paragraphs stay RTL.'
].join('\n')

const RESEARCH_ASSISTANT_MARKDOWN = [
  'בוודאי! הנה ההשוואה המרכזית:',
  '',
  '- **Reverse Proxy + TLS:** אימות מוקדם לפני הגעת הבקשה ל־Next.js, יחד עם אימות header פנימי ב־`proxy.ts` וב־`requireAuth()`.',
  '- **התחברות מובנית:** מסך `/login`, עוגיית `HttpOnly` וחסימת `401 Unauthorized` לכל נתיבי `/api/*`.',
  '',
  '```ts',
  'export function requireAuth(headers: Headers): boolean {',
  '  return headers.has("x-internal-proxy-secret")',
  '}',
  '```'
].join('\n')

export function createCheckpoint1MockSeed(): Checkpoint1MockSeed {
  const now = new Date('2026-12-07T20:00:00.000Z')
  const older = new Date('2026-12-07T19:30:00.000Z')
  const nowIso = now.toISOString()
  const olderIso = older.toISOString()

  const chats: Chat[] = [
    {
      id: DEMO_CHAT_ID,
      title: 'בדיקת עברית, RTL וקוד',
      personaId: DefaultPersona.id,
      pinned: true,
      createdAt: olderIso,
      updatedAt: nowIso
    },
    {
      id: RESEARCH_CHAT_ID,
      title: 'השוואת חלופות הזדהות — סוכן מחקר',
      personaId: SecondaryMockPersona.id,
      pinned: false,
      createdAt: olderIso,
      updatedAt: olderIso
    }
  ]

  const messagesByChatId: Record<string, ChatMessage[]> = {
    [DEMO_CHAT_ID]: [
      {
        id: 'mock-msg-1',
        role: 'user',
        createdAt: older,
        parts: [
          {
            type: 'text',
            text: 'היי! אפשר סיכום קצר בעברית על הגדרת Docker Compose עם SQLite במצב WAL, כולל דוגמה לקובץ YAML וכתובת https://example.com/docs/v2?port=3000 (גרסה 2.4.1)?'
          }
        ]
      },
      {
        id: 'mock-msg-2',
        role: 'assistant',
        createdAt: now,
        parts: [
          {
            type: 'text',
            text: ASSISTANT_RTL_MARKDOWN
          }
        ]
      }
    ],
    [RESEARCH_CHAT_ID]: [
      {
        id: 'mock-msg-r1',
        role: 'user',
        createdAt: older,
        parts: [
          {
            type: 'text',
            text: 'תוכל להשוות בקצרה בין Reverse Proxy עם TLS לבין מסך התחברות מובנה ב־Next.js 16?'
          }
        ]
      },
      {
        id: 'mock-msg-r2',
        role: 'assistant',
        createdAt: older,
        parts: [
          {
            type: 'text',
            text: RESEARCH_ASSISTANT_MARKDOWN
          }
        ]
      }
    ]
  }

  return {
    chats,
    messagesByChatId,
    activeChatId: DEMO_CHAT_ID
  }
}
