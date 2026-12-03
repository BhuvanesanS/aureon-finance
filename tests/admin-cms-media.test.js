import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`
const SAMPLE_PNG_BYTES = Buffer.from(SAMPLE_PNG_BASE64, 'base64')

function createMockD1() {
  const tables = {
    app_settings: new Map([[1, JSON.stringify({ telegramUrl: '', whatsappUrl: '' })]]),
    webinars: new Map(),
    spotlights: new Map(),
    registrations: new Map(),
    bookings: new Map(),
    media_assets: new Map(),
    media_chunks: new Map(),
  }

  function runStatement(sql, params) {
    const normalized = sql.trim().replace(/\s+/g, ' ')
    if (/^CREATE TABLE IF NOT EXISTS/i.test(normalized)) {
      return { results: [], success: true }
    }
    if (/^SELECT data FROM app_settings WHERE id = 1$/i.test(normalized)) {
      const data = tables.app_settings.get(1)
      return { first: data ? { data } : null }
    }
    if (/^INSERT INTO app_settings/i.test(normalized)) {
      tables.app_settings.set(1, params[0])
      return { success: true }
    }
    const selectAll = normalized.match(/^SELECT data FROM (\w+)$/i)
    if (selectAll) {
      const map = tables[selectAll[1]]
      return { results: Array.from(map.values()).map(data => ({ data })) }
    }
    const selectById = normalized.match(/^SELECT (data|id) FROM (\w+) WHERE id = \?$/i)
    if (selectById) {
      const data = tables[selectById[2]].get(params[0])
      return { first: data ? (selectById[1] === 'id' ? { id: params[0] } : { data }) : null }
    }
    const upsert = normalized.match(/^INSERT INTO (\w+) \(id, data\) VALUES \(\?, \?\)/i)
    if (upsert) {
      tables[upsert[1]].set(params[0], params[1])
      return { success: true }
    }
    const delById = normalized.match(/^DELETE FROM (\w+) WHERE id = \?$/i)
    if (delById) {
      tables[delById[1]].delete(params[0])
      return { success: true }
    }
    if (/^INSERT INTO media_assets/i.test(normalized)) {
      const [id, filename, name, content_type, size, uploaded_at] = params
      tables.media_assets.set(id, { id, filename, name, content_type, size, uploaded_at })
      return { success: true }
    }
    if (/^INSERT INTO media_chunks/i.test(normalized)) {
      const [media_id, chunk_index, data] = params
      const list = tables.media_chunks.get(media_id) || []
      list.push({ chunk_index, data })
      tables.media_chunks.set(media_id, list)
      return { success: true }
    }
    if (/^SELECT id, filename, name, content_type, size, uploaded_at FROM media_assets/i.test(normalized)) {
      const results = Array.from(tables.media_assets.values())
        .sort((a, b) => Date.parse(b.uploaded_at) - Date.parse(a.uploaded_at))
        .slice(0, 100)
      return { results }
    }
    if (/^SELECT id, content_type FROM media_assets WHERE filename = \?$/i.test(normalized)) {
      const found = Array.from(tables.media_assets.values()).find(r => r.filename === params[0]) || null
      return { first: found ? { id: found.id, content_type: found.content_type } : null }
    }
    if (/^SELECT data FROM media_chunks WHERE media_id = \? ORDER BY chunk_index ASC$/i.test(normalized)) {
      const list = (tables.media_chunks.get(params[0]) || []).sort((a, b) => a.chunk_index - b.chunk_index)
      return { results: list.map(c => ({ data: c.data })) }
    }
    if (/^DELETE FROM media_chunks WHERE media_id = \?$/i.test(normalized)) {
      tables.media_chunks.delete(params[0])
      return { success: true }
    }
    throw new Error(`Mock D1 unsupported SQL: ${normalized}`)
  }

  return {
    tables,
    prepare(sql) {
      let bound = []
      const stmt = {
        bind(...args) { bound = args; return stmt },
        async first() { return runStatement(sql, bound).first ?? null },
        async all() { return { results: runStatement(sql, bound).results ?? [] } },
        async run() { return runStatement(sql, bound) },
        _exec() { return runStatement(sql, bound) },
      }
      return stmt
    },
    async batch(statements) {
      return statements.map(s => s._exec())
    },
  }
}

test('admin can upload images via /api/media, serve them securely, and validate all CMS fields', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mubsa-cms-test-'))
  process.env.DATA_DIR = dir
  const { createApiServer, setRuntimeEnv } = await import('../server/index.js')
  const password = randomBytes(20).toString('hex')
  setRuntimeEnv({
    DATA_DIR: dir,
    ADMIN_EMAIL: 'admin@example.test',
    ADMIN_PASSWORD: password,
    ADMIN_SESSION_SECRET: randomBytes(32).toString('hex')
  })
  const server = createApiServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  let cookie = ''

  async function call(path, method = 'GET', body, auth = false, extraHeaders = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(auth ? { Cookie: cookie } : {}),
        ...extraHeaders,
      },
      ...(body !== undefined && body !== null ? { body: JSON.stringify(body) } : {})
    })
    return {
      status: response.status,
      headers: response.headers,
      data: await response.json().catch(() => ({})),
      cookie: response.headers.get('set-cookie')
    }
  }

  try {
    // 1. Default hero portrait uses Mubarak Ahmad's photo & public content omits mediaLibrary
    const initialSite = await call('/api/site-content')
    assert.equal(initialSite.status, 200)
    assert.equal(initialSite.data.content.hero.image, '/client-founder.jpg')
    assert.equal(initialSite.data.content.mediaLibrary, undefined)
    assert.equal(initialSite.headers.get('x-content-type-options'), 'nosniff')

    // 2. Sign in as admin
    const login = await call('/api/admin/login', 'POST', { email: 'admin@example.test', password })
    assert.equal(login.status, 200)
    cookie = login.cookie.split(';')[0]

    // 3. Reject invalid/spoofed image & XSS SVG uploads
    const fakePng = await call('/api/admin/upload', 'POST', {
      filename: 'fake.png',
      data: `data:image/png;base64,${Buffer.from('not a png file').toString('base64')}`
    }, true)
    assert.equal(fakePng.status, 422)

    const xssSvg = await call('/api/admin/upload', 'POST', {
      filename: 'evil.svg',
      data: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`
    }, true)
    assert.equal(xssSvg.status, 422)

    // 4. Safe SVG upload is accepted and served with sandbox CSP
    const safeSvg = await call('/api/admin/upload', 'POST', {
      filename: 'mark.svg',
      data: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>').toString('base64')}`
    }, true)
    assert.equal(safeSvg.status, 201)
    const servedSvg = await fetch(base + safeSvg.data.url)
    assert.equal(servedSvg.status, 200)
    assert.equal(servedSvg.headers.get('content-type'), 'image/svg+xml')
    assert.match(servedSvg.headers.get('content-security-policy') || '', /sandbox/)

    // 5. Upload PNG and verify serving through /api/media/:filename
    const uploadRes = await call('/api/admin/upload', 'POST', {
      filename: 'custom-hero.png',
      data: SAMPLE_PNG_DATA_URL
    }, true)
    assert.equal(uploadRes.status, 201)
    assert.match(uploadRes.data.url, /^\/api\/media\/\d+-[a-f0-9-]+-custom-hero\.png$/)
    const uploadedUrl = uploadRes.data.url
    const uploadedMediaId = uploadRes.data.item.id

    const servedPng = await fetch(base + uploadedUrl)
    assert.equal(servedPng.status, 200)
    assert.equal(servedPng.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await servedPng.arrayBuffer()), SAMPLE_PNG_BYTES)

    // 6. Both /api/admin/media and /api/admin/content list the uploaded asset
    const mediaList = await call('/api/admin/media', 'GET', null, true)
    assert.equal(mediaList.status, 200)
    assert.ok(mediaList.data.items.some(m => m.url === uploadedUrl))

    const adminContent = await call('/api/admin/content', 'GET', null, true)
    assert.equal(adminContent.status, 200)
    assert.ok(adminContent.data.mediaLibrary.some(m => m.url === uploadedUrl))

    // 7. Reject XSS URLs, path traversal, invalid policies, and oversized public bodies
    assert.equal((await call('/api/admin/content', 'PUT', { brand: { headerCtaUrl: 'javascript:alert(1)' } }, true)).status, 422)
    assert.equal((await call('/api/admin/content', 'PUT', { hero: { primaryCtaLink: 'javascript:alert(1)' } }, true)).status, 422)
    assert.equal((await call('/api/admin/content', 'PUT', { community: { buttonUrl: 'javascript:alert(1)' } }, true)).status, 422)
    assert.equal((await call('/api/admin/content', 'PUT', { hero: { image: '/../secret.png' } }, true)).status, 422)
    assert.equal((await call('/api/admin/content', 'PUT', { policies: [{ slug: '', title: 'Bad', body: '' }] }, true)).status, 422)
    assert.equal((await call('/api/admin/content', 'PUT', {
      policies: [
        { slug: 'privacy-policy', title: 'Privacy', body: 'A' },
        { slug: 'privacy-policy', title: 'Privacy 2', body: 'B' }
      ]
    }, true)).status, 422)

    const oversizedPublic = await call('/api/booking-requests', 'POST', {
      fullName: 'Big Payload',
      email: 'big@example.test',
      phone: '+919999999999',
      course: 'Basic Course',
      message: 'x'.repeat(120_000),
      consent: true,
    })
    assert.equal(oversizedPublic.status, 400)

    const invalidPhone = await call('/api/booking-requests', 'POST', {
      fullName: 'Bad Phone',
      email: 'badphone@example.test',
      phone: 'abc123456789',
      course: 'Basic Course',
      consent: true,
    })
    assert.equal(invalidPhone.status, 422)

    // 8. Update full website content including .ico favicon, external CTA, and numbered policy slug
    const updatePayload = {
      brand: {
        name: 'Apex Market Institute',
        shortName: 'Apex Institute',
        tagline: 'Mastering Market Dynamics',
        descriptor: 'FINANCIAL RESEARCH & EDUCATION',
        logo: uploadedUrl,
        favicon: '/custom-icon.ico',
        headerCtaLabel: 'EXPLORE APEX',
        headerCtaUrl: 'https://t.me/apexmarket'
      },
      hero: {
        kicker: 'STRATEGIC RISK & INTELLIGENCE',
        title: 'Master the charts.\nControl the risk.',
        text: 'Customized educational curriculum focusing on market mechanics and institutional frameworks.',
        image: uploadedUrl,
        workshopImage: uploadedUrl,
        primaryCtaText: 'Join Masterclass',
        primaryCtaLink: '/webinar',
        secondaryCtaText: 'Explore Curriculums',
        secondaryCtaLink: 'https://example.test/syllabus',
        communityCtaText: 'The VIP Desk',
        badgeText: 'INSTITUTIONAL GRADE'
      },
      about: {
        founderName: 'Ahmad Mubarak',
        founderRole: 'Chief Market Strategist',
        founderImage: uploadedUrl,
        founderMentorImage: uploadedUrl,
        founderBio: 'Over a decade of trading and instructional experience in Dubai and global equity markets.',
        founderQuote: 'Risk awareness precedes all market success.',
        visionTitle: 'OUR ASPIRATION',
        visionText: 'Empower everyday investors through disciplined market analysis.',
        missionTitle: 'OUR CHARTER',
        missionText: 'Deliver uncompromised financial education.',
        engineeringStoryTitle: 'A Decade of Precision Engineering',
        engineeringStoryText: 'Senior systems engineering foundation applied to algorithmic financial analysis.'
      },
      stats: [
        { number: '8+', label: 'Years of Trading Strategy' },
        { number: '150+', label: 'Executive Seminars' }
      ],
      stages: [
        { number: '01', title: 'Foundation', text: 'Build strong price action intuition.' },
        { number: '02', title: 'Execution', text: 'Master order blocks and liquidity.' }
      ],
      community: {
        title: 'WE SUCCEED TOGETHER.',
        text: 'Join our private trading channel for daily market prep.',
        buttonLabel: 'Join Private Channel',
        buttonUrl: 'https://t.me/apexmarket'
      },
      footer: {
        description: 'Apex Market Institute provides research-driven education.',
        disclaimer: 'Educational purposes only. No trading signals.',
        copyright: 'Apex Market Institute. All rights reserved.'
      },
      policies: [
        { slug: 'policy-2026', title: '2026 Learner Policy', body: 'Updated learner terms.' }
      ]
    }

    const saveRes = await call('/api/admin/content', 'PUT', updatePayload, true)
    assert.equal(saveRes.status, 200)
    assert.equal(saveRes.data.brand.favicon, '/custom-icon.ico')
    assert.equal(saveRes.data.policies[0].slug, 'policy-2026')

    // 9. Public site-content reflects all updates and still omits mediaLibrary
    const publicSite = await call('/api/site-content', 'GET')
    assert.equal(publicSite.status, 200)
    const liveContent = publicSite.data.content
    assert.equal(liveContent.mediaLibrary, undefined)
    assert.equal(liveContent.brand.name, 'Apex Market Institute')
    assert.equal(liveContent.brand.logo, uploadedUrl)
    assert.equal(liveContent.hero.image, uploadedUrl)
    assert.equal(liveContent.about.founderName, 'Ahmad Mubarak')
    assert.equal(liveContent.stats.length, 2)
    assert.equal(liveContent.stages.length, 2)
    assert.equal(liveContent.community.title, 'WE SUCCEED TOGETHER.')
    assert.equal(liveContent.footer.copyright, 'Apex Market Institute. All rights reserved.')

    // 10. Deleting media removes it from both list AND serving endpoint
    const deleteMedia = await call(`/api/admin/media/${uploadedMediaId}`, 'DELETE', null, true)
    assert.equal(deleteMedia.status, 200)
    const updatedMediaList = await call('/api/admin/media', 'GET', null, true)
    assert.ok(!updatedMediaList.data.items.some(m => m.id === uploadedMediaId))
    assert.equal((await fetch(base + uploadedUrl)).status, 404)

    // 11. Legacy stock hero path normalizes to founder portrait
    const legacyPut = await call('/api/admin/content', 'PUT', {
      hero: { image: '/mubsa-market-learning-hero.png' }
    }, true)
    assert.equal(legacyPut.status, 200)
    assert.equal(legacyPut.data.hero.image, '/client-founder.jpg')
    assert.equal(legacyPut.data.hero.primaryCtaText, 'Join Masterclass')

    // 12. Per-IP rate limiting isolates distinct clients via CF-Connecting-IP
    for (let i = 0; i < 12; i += 1) {
      const r = await call('/api/booking-requests', 'POST', {
        fullName: 'Rate User',
        email: 'rate@example.test',
        phone: '+919999999999',
        course: 'Basic Course',
        consent: true,
      }, false, { 'cf-connecting-ip': '203.0.113.10' })
      assert.equal(r.status, 201)
    }
    const blockedIp1 = await call('/api/booking-requests', 'POST', {
      fullName: 'Rate User',
      email: 'rate@example.test',
      phone: '+919999999999',
      course: 'Basic Course',
      consent: true,
    }, false, { 'cf-connecting-ip': '203.0.113.10' })
    assert.equal(blockedIp1.status, 429)

    const allowedIp2 = await call('/api/booking-requests', 'POST', {
      fullName: 'Different Visitor',
      email: 'visitor2@example.test',
      phone: '+919999999999',
      course: 'Basic Course',
      consent: true,
    }, false, { 'cf-connecting-ip': '203.0.113.11' })
    assert.equal(allowedIp2.status, 201)
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  }
})

test('Cloudflare D1 storage persists chunked media uploads, serves binary assets, and allows drafting past webinars', async () => {
  const { createApiServer, setRuntimeEnv } = await import('../server/index.js')
  const mockDb = createMockD1()
  const password = randomBytes(20).toString('hex')
  setRuntimeEnv({
    DB: mockDb,
    ADMIN_EMAIL: 'd1admin@example.test',
    ADMIN_PASSWORD: password,
    ADMIN_SESSION_SECRET: randomBytes(32).toString('hex'),
  })
  const server = createApiServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  try {
    const loginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.1' },
      body: JSON.stringify({ email: 'd1admin@example.test', password }),
    })
    assert.equal(loginRes.status, 200)
    const cookie = loginRes.headers.get('set-cookie').split(';')[0]

    // Create a >600 KB valid-header PNG payload so chunking splits across multiple D1 rows
    const largePng = Buffer.concat([SAMPLE_PNG_BYTES, Buffer.alloc(650_000, 0x42)])
    const uploadRes = await fetch(`${base}/api/admin/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        filename: 'large-banner.png',
        data: `data:image/png;base64,${largePng.toString('base64')}`,
      }),
    })
    assert.equal(uploadRes.status, 201)
    const uploaded = await uploadRes.json()
    assert.match(uploaded.url, /^\/api\/media\/\d+-[a-f0-9-]+-large-banner\.png$/)
    assert.ok(mockDb.tables.media_chunks.get(uploaded.item.id).length >= 2, 'Expected multi-chunk D1 storage')

    // Serve directly from D1 chunks and verify byte-for-byte identity
    const served = await fetch(base + uploaded.url)
    assert.equal(served.status, 200)
    assert.equal(served.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await served.arrayBuffer()), largePng)

    // Delete from D1 removes both chunks and asset row
    const delRes = await fetch(`${base}/api/admin/media/${uploaded.item.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    })
    assert.equal(delRes.status, 200)
    assert.equal(mockDb.tables.media_assets.size, 0)
    assert.equal(mockDb.tables.media_chunks.size, 0)
    assert.equal((await fetch(base + uploaded.url)).status, 404)

    // Seed a past webinar directly in D1 and verify admin can switch it to draft without being blocked
    const pastWebinar = {
      id: 'past-webinar-1',
      title: 'Past Market Session',
      description: 'Already finished',
      startsAt: new Date(Date.now() - 3600_000).toISOString(),
      timeZone: 'Asia/Kolkata',
      durationMinutes: 60,
      speaker: 'Mubarak Ahmad',
      status: 'published',
      zoomMeetingId: '',
      joinUrl: '',
      registrationUrl: '',
      ctaLabel: '',
      createdAt: new Date(Date.now() - 7200_000).toISOString(),
    }
    mockDb.tables.webinars.set(pastWebinar.id, JSON.stringify(pastWebinar))

    const patchDraft = await fetch(`${base}/api/admin/webinars/${pastWebinar.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ...pastWebinar, status: 'draft' }),
    })
    assert.equal(patchDraft.status, 200)
    const patchedData = await patchDraft.json()
    assert.equal(patchedData.webinar.status, 'draft')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
