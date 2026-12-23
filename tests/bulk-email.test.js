import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { collectEmailRecipients, createApiServer, setRuntimeEnv } from '../server/index.js'

test('collectEmailRecipients filters by seminar/audience and deduplicates email IDs', () => {
  const store = {
    registrations: [
      { webinarId: 'w-1', name: 'Arun', email: 'Arun@example.com' },
      { webinarId: 'w-1', name: 'Arun Duplicate', email: 'arun@example.com' },
      { webinarId: 'w-2', name: 'Priya', email: 'priya@example.com' },
    ],
    bookings: [
      { fullName: 'Arun Enquiry', email: 'arun@example.com' },
      { fullName: 'Karthik', email: 'karthik@example.com' },
    ],
  }

  assert.deepEqual(
    collectEmailRecipients(store, { audienceType: 'webinar', webinarId: 'w-1' }),
    [{ name: 'Arun', email: 'arun@example.com' }],
  )
  assert.equal(collectEmailRecipients(store, { audienceType: 'all-registrations' }).length, 2)
  assert.equal(collectEmailRecipients(store, { audienceType: 'all-enquiries' }).length, 2)
  assert.equal(collectEmailRecipients(store, { audienceType: 'all-clients' }).length, 3)
})

test('POST /api/admin/send-email enforces auth, deduplicates recipients, and dispatches once per email', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mubsa-bulk-mail-'))
  const password = randomBytes(16).toString('hex')
  const sentCalls = []
  const originalFetch = globalThis.fetch

  setRuntimeEnv({
    DATA_DIR: dir,
    ADMIN_EMAIL: 'bulk@example.test',
    ADMIN_PASSWORD: password,
    ADMIN_SESSION_SECRET: randomBytes(32).toString('hex'),
    RESEND_API_KEY: 're_test_key',
    MAIL_FROM: 'Mubsa <noreply@example.test>',
  })

  const server = createApiServer()
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`

  try {
    // 1. Unauthenticated blocked
    const unauth = await fetch(`${base}/api/admin/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audienceType: 'all-clients', subject: 'Hello', message: 'Test body message.' }),
    })
    assert.equal(unauth.status, 401)

    // 2. Sign in as admin
    const login = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bulk@example.test', password }),
    })
    const cookie = login.headers.get('set-cookie').split(';')[0]

    // 3. Create webinar + register 2 people (one duplicate email) + save WhatsApp link
    const webRes = await fetch(`${base}/api/admin/webinars`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Market DNA Workshop',
        startsAt: new Date(Date.now() + 86400000).toISOString(),
        timeZone: 'Asia/Kolkata',
        durationMinutes: 60,
        joinUrl: 'https://zoom.us/j/123456789',
        status: 'published',
      }),
    })
    const { webinar } = await webRes.json()

    await fetch(`${base}/api/admin/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ telegramUrl: '', whatsappUrl: 'https://chat.whatsapp.com/TestGroup' }),
    })

    for (const [name, email] of [
      ['Arun', 'arun@example.com'],
      ['Arun Again', 'ARUN@example.com'],
      ['Priya', 'priya@example.com'],
    ]) {
      const reg = await fetch(`${base}/api/webinar-registrations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webinarId: webinar.id,
          name,
          email,
          phone: '+91 98765 43210',
          city: 'Chennai',
          profession: 'Student',
          consent: true,
        }),
      })
      assert.equal(reg.status, 201)
    }

    // Mock fetch only for Resend calls
    globalThis.fetch = async (url, options) => {
      if (String(url) === 'https://api.resend.com/emails') {
        sentCalls.push(JSON.parse(options.body))
        return new Response(JSON.stringify({ id: 'email-1' }), { status: 200 })
      }
      return originalFetch(url, options)
    }

    const sendRes = await originalFetch(`${base}/api/admin/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        audienceType: 'webinar',
        webinarId: webinar.id,
        subject: 'Reminder: Market DNA Workshop',
        message: 'Join us live using the details below.',
        includeWebinarDetails: true,
        includeWhatsAppGroup: true,
      }),
    })
    assert.equal(sendRes.status, 200)
    const sendData = await sendRes.json()
    assert.equal(sendData.totalRecipients, 2)
    assert.equal(sendData.sentCount, 2)
    assert.equal(sendData.failedCount, 0)
    assert.equal(sentCalls.length, 2)
    assert.deepEqual(sentCalls.map((c) => c.to[0]).sort(), ['arun@example.com', 'priya@example.com'])
    assert.match(sentCalls[0].html, /zoom\.us\/j\/123456789/)
    assert.match(sentCalls[0].html, /chat\.whatsapp\.com\/TestGroup/)
  } finally {
    globalThis.fetch = originalFetch
    await new Promise((r) => server.close(r))
    await rm(dir, { recursive: true, force: true })
  }
})
