#!/usr/bin/env node
import http from 'node:http'

const HOST = process.env.MOCK_N8N_HOST?.trim() || '127.0.0.1'
const PORT = Number.parseInt(process.env.MOCK_N8N_PORT?.trim() || '4100', 10)
const DEFAULT_SECRET = process.env.MOCK_N8N_SECRET?.trim() || 'mock-n8n-secret'
const GENERAL_SECRET = process.env.MOCK_N8N_SECRET_GENERAL?.trim() || DEFAULT_SECRET
const RESEARCH_SECRET = process.env.MOCK_N8N_SECRET_RESEARCH?.trim() || DEFAULT_SECRET

const recordedRequests = []
const idempotencyStore = new Map()
let execCounter = 0

function nextExecutionId() {
  execCounter += 1
  return `mock-exec-${execCounter}`
}

function expectedSecretForPath(pathname) {
  if (pathname === '/webhook/mock-general') return GENERAL_SECRET
  if (pathname === '/webhook/mock-research') return RESEARCH_SECRET
  return DEFAULT_SECRET
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(JSON.stringify(data))
}

function buildStandardPayload(body) {
  const agentId = typeof body?.agentId === 'string' ? body.agentId : 'unknown-agent'
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : 'unknown-session'
  const text = typeof body?.message?.text === 'string' ? body.message.text : ''
  const executionId = nextExecutionId()

  if (text.includes('[array-output]')) {
    return [
      {
        output: `תשובה במבנה מערך n8n מהסוכן ${agentId} (session: ${sessionId}).`,
        metadata: { executionId }
      }
    ]
  }

  const sources = []
  if (text.includes('[with-sources]')) {
    sources.push(
      {
        type: 'url',
        url: 'https://example.com/docs/hebrew-guide',
        title: 'מדריך עבודה בעברית ו-RTL'
      },
      {
        type: 'url',
        url: 'https://n8n.io/workflows',
        title: 'n8n Workflows Documentation'
      }
    )
  }
  if (text.includes('[with-unsafe-source]')) {
    sources.push({
      type: 'url',
      url: 'javascript:alert(1)',
      title: 'Unsafe Source'
    })
  }

  const replyLines = [
    `תשובת דמה מ-${agentId} (סשן: \`${sessionId}\`).`,
    '',
    `טקסט שהתקבל: ${text}`,
    '',
    '```ts',
    `const agent = "${agentId}"`,
    `const session = "${sessionId}"`,
    '```'
  ]

  return {
    reply: replyLines.join('\n'),
    sources,
    metadata: { executionId }
  }
}

function sleepCancelable(ms, onAbort) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve(true)
    }, ms)
    onAbort(() => {
      clearTimeout(timer)
      resolve(false)
    })
  })
}

async function handleStandardWebhook(req, res, entry) {
  const text = typeof entry.body?.message?.text === 'string' ? entry.body.message.text : ''

  const httpMatch = text.match(/\[http:(\d{3})\]/)
  if (httpMatch) {
    const code = Number.parseInt(httpMatch[1], 10)
    sendJson(res, code, { error: `Simulated HTTP ${code}` })
    return
  }

  if (text.includes('[drop-connection]')) {
    res.socket?.destroy()
    return
  }

  const delayMatch = text.match(/\[delay:(\d+)\]/)
  if (delayMatch) {
    const delayMs = Number.parseInt(delayMatch[1], 10)
    const completed = await sleepCancelable(delayMs, (cb) => {
      res.on('close', () => {
        if (!res.writableEnded) {
          entry.aborted = true
          cb()
        }
      })
    })
    if (!completed) return
  }

  if (text.includes('[invalid-json]')) {
    if (!res.writableEnded && !res.destroyed) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end('{ "reply": ')
    }
    return
  }

  if (text.includes('[empty-reply]')) {
    sendJson(res, 200, { reply: '   ', sources: [] })
    return
  }

  sendJson(res, 200, buildStandardPayload(entry.body))
}

async function handleStreamWebhook(req, res, entry) {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive'
  })

  let closed = false
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true
      entry.aborted = true
    }
  })

  const agentId = typeof entry.body?.agentId === 'string' ? entry.body.agentId : 'mock-stream'
  const sessionId = typeof entry.body?.sessionId === 'string' ? entry.body.sessionId : 'unknown'
  const chunks = [
    `שלום! זהו שידור חי מדומה מ-${agentId}.\n\n`,
    `מזהה הסשן הפעיל הוא \`${sessionId}\`.\n\n`,
    'הבדיקה הושלמה בהצלחה.'
  ]

  for (const part of chunks) {
    if (closed) return
    res.write(`data: ${JSON.stringify({ delta: part })}\n\n`)
    await new Promise((r) => setTimeout(r, 60))
  }

  if (!closed) {
    res.write(
      `data: ${JSON.stringify({
        done: true,
        sources: [{ type: 'url', url: 'https://example.com/stream-source', title: 'Stream Source' }]
      })}\n\n`
    )
    res.end()
  }
}

async function handleIdempotentWebhook(req, res, entry) {
  const body = entry.body || {}
  const requestId = typeof body.requestId === 'string' ? body.requestId : ''
  const text = typeof body?.message?.text === 'string' ? body.message.text : ''

  if (!requestId) {
    sendJson(res, 400, { error: 'Missing requestId' })
    return
  }

  const existing = idempotencyStore.get(requestId)
  if (existing) {
    if (existing.status === 'in_progress') {
      sendJson(res, 409, { status: 'in_progress' })
      return
    }
    sendJson(res, 200, existing.result)
    return
  }

  if (text.includes('[idempotent-stuck]')) {
    idempotencyStore.set(requestId, {
      status: 'in_progress',
      executionCount: 1
    })
    sendJson(res, 409, { status: 'in_progress' })
    return
  }

  const slowMatch = text.match(/\[idempotent-slow:(\d+)\]/)
  if (slowMatch) {
    const delayMs = Number.parseInt(slowMatch[1], 10)
    const record = {
      status: 'in_progress',
      executionCount: 1,
      result: undefined
    }
    idempotencyStore.set(requestId, record)

    const resultPayload = buildStandardPayload(body)
    setTimeout(() => {
      record.status = 'completed'
      record.result = resultPayload
      if (!res.writableEnded && !res.destroyed) {
        sendJson(res, 200, resultPayload)
      }
    }, delayMs)
    return
  }

  const resultPayload = buildStandardPayload(body)
  idempotencyStore.set(requestId, {
    status: 'completed',
    executionCount: 1,
    result: resultPayload
  })
  sendJson(res, 200, resultPayload)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
  const pathname = url.pathname

  if (req.method === 'GET' && pathname === '/__mock/health') {
    sendJson(res, 200, { status: 'ok' })
    return
  }

  if (req.method === 'GET' && pathname === '/__mock/requests') {
    sendJson(res, 200, {
      requests: recordedRequests,
      idempotency: Array.from(idempotencyStore.entries()).map(([requestId, val]) => ({
        requestId,
        status: val.status,
        executionCount: val.executionCount
      }))
    })
    return
  }

  if (req.method === 'POST' && pathname === '/__mock/reset') {
    recordedRequests.length = 0
    idempotencyStore.clear()
    execCounter = 0
    sendJson(res, 200, { ok: true })
    return
  }

  if (
    req.method === 'POST' &&
    (pathname === '/webhook/mock-general' ||
      pathname === '/webhook/mock-research' ||
      pathname === '/webhook/mock-stream' ||
      pathname === '/webhook/mock-idempotent')
  ) {
    const providedSecret = req.headers['x-webhook-secret']
    const expectedSecret = expectedSecretForPath(pathname)
    if (providedSecret !== expectedSecret) {
      sendJson(res, 401, { error: 'Unauthorized mock webhook secret' })
      return
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' })
      return
    }

    const entry = {
      receivedAt: new Date().toISOString(),
      path: pathname,
      headers: {
        'x-idempotency-key': req.headers['x-idempotency-key'] ?? null,
        'x-request-id': req.headers['x-request-id'] ?? null,
        'content-type': req.headers['content-type'] ?? null
      },
      body,
      aborted: false
    }
    recordedRequests.push(entry)

    if (pathname === '/webhook/mock-stream') {
      await handleStreamWebhook(req, res, entry)
      return
    }

    if (pathname === '/webhook/mock-idempotent') {
      await handleIdempotentWebhook(req, res, entry)
      return
    }

    await handleStandardWebhook(req, res, entry)
    return
  }

  sendJson(res, 404, { error: 'Not found' })
})

server.listen(PORT, HOST, () => {
  console.log(`[mock-n8n] Listening on http://${HOST}:${PORT}`)
})
