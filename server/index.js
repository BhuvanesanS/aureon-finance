import { createServer } from 'node:http'
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { defaultContent, validateContent } from './content.js'
import { createClientExportWorkbook } from './excel.js'
import { isValidEmail, isValidMobileNumber } from '../src/formValidation.js'

const staticDirectory = resolve('dist')
let runtimeEnv = process.env
const cookieName = 'mfi_admin_session'
const sessionTtlSeconds = 8 * 60 * 60
const MEDIA_CHUNK_SIZE = 500_000
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
const initializedMediaDbs = new WeakSet()

const registrationCities = new Set([
  'Chennai', 'Coimbatore', 'Madurai', 'Bengaluru', 'Hyderabad', 'Mumbai', 'Delhi', 'Dubai', 'UAE', 'Other',
  'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh',
  'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal'
])
const registrationProfessions = new Set(['Student', 'Business owner', 'Salaried professional', 'Finance professional', 'Homemaker', 'Educator', 'Other'])
const requestCounts = new Map()
let writeQueue = Promise.resolve()

const getDataDir = () => runtimeEnv.DATA_DIR || process.env.DATA_DIR || join(resolve('.'), 'server', 'data')
const getStorePath = () => join(getDataDir(), 'records.json')
const getMediaDir = () => join(getDataDir(), 'media')

const emptyStore = () => ({ settings: { telegramUrl: '', whatsappUrl: '' }, webinars: [], spotlights: [], registrations: [], bookings: [] })

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
}

function corsHeaders(request, isPreflight = false) {
  const origin = request?.headers?.origin || ''
  const allowedOrigin = runtimeEnv.CORS_ORIGIN || 'http://localhost:5173'
  if (!origin || origin !== allowedOrigin) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
    ...(isPreflight ? { 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } : {}),
  }
}

function send(response, status, body, extraHeaders = {}, request = null) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...securityHeaders,
    ...corsHeaders(request),
    ...extraHeaders,
  })
  response.end(JSON.stringify(body))
}

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const mediaMimeByExt = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
}

async function serveFrontend(request, response, pathname) {
  let requestedPath
  try { requestedPath = decodeURIComponent(pathname) } catch { requestedPath = '/' }
  const candidate = resolve(staticDirectory, `.${requestedPath}`)
  const safePath = candidate === staticDirectory || candidate.startsWith(`${staticDirectory}${sep}`)
  let filePath = safePath ? candidate : resolve(staticDirectory, 'index.html')
  let body
  try {
    body = await readFile(filePath)
  } catch {
    const publicDir = resolve('public')
    const publicCandidate = resolve(publicDir, `.${requestedPath}`)
    const safePublic = publicCandidate === publicDir || publicCandidate.startsWith(`${publicDir}${sep}`)
    if (safePublic) {
      try {
        body = await readFile(publicCandidate)
        filePath = publicCandidate
      } catch {}
    }

    if (!body) {
      if (extname(requestedPath)) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...securityHeaders })
        response.end('Not found.')
        return
      }
      filePath = resolve(staticDirectory, 'index.html')
      try { body = await readFile(filePath) } catch {
        response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...securityHeaders })
        response.end('The frontend build is not available.')
        return
      }
    }
  }
  const extension = extname(filePath).toLowerCase()
  const cacheControl = filePath.includes(`${sep}assets${sep}`) || filePath.includes(`${sep}uploads${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'
  response.writeHead(200, {
    'Content-Type': contentTypes[extension] || 'application/octet-stream',
    'Cache-Control': cacheControl,
    ...securityHeaders,
  })
  response.end(request.method === 'HEAD' ? undefined : body)
}

async function ensureMediaTables() {
  if (!runtimeEnv.DB || initializedMediaDbs.has(runtimeEnv.DB)) return
  await runtimeEnv.DB.batch([
    runtimeEnv.DB.prepare('CREATE TABLE IF NOT EXISTS media_assets (id TEXT PRIMARY KEY, filename TEXT NOT NULL UNIQUE, name TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, uploaded_at TEXT NOT NULL)'),
    runtimeEnv.DB.prepare('CREATE TABLE IF NOT EXISTS media_chunks (media_id TEXT NOT NULL, chunk_index INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (media_id, chunk_index))'),
  ])
  initializedMediaDbs.add(runtimeEnv.DB)
}

async function readLocalStore() {
  try {
    return { ...emptyStore(), ...JSON.parse(await readFile(getStorePath(), 'utf8')) }
  } catch (error) {
    if (error.code === 'ENOENT') return emptyStore()
    throw error
  }
}

async function writeLocalStore(store) {
  const storePath = getStorePath()
  await mkdir(dirname(storePath), { recursive: true })
  const temporaryPath = `${storePath}.${randomUUID()}.tmp`
  await writeFile(temporaryPath, JSON.stringify(store, null, 2), 'utf8')
  await rename(temporaryPath, storePath)
}

async function readStore() {
  if (runtimeEnv.DB) {
    const [settings, ...collections] = await Promise.all([
      runtimeEnv.DB.prepare('SELECT data FROM app_settings WHERE id = 1').first(),
      ...['webinars', 'spotlights', 'registrations', 'bookings'].map((table) => runtimeEnv.DB.prepare(`SELECT data FROM ${table}`).all()),
    ])
    return {
      ...emptyStore(),
      settings: settings ? JSON.parse(settings.data) : emptyStore().settings,
      ...Object.fromEntries(['webinars', 'spotlights', 'registrations', 'bookings'].map((key, index) => [key, (collections[index].results || []).map((row) => JSON.parse(row.data))])),
    }
  }
  return readLocalStore()
}

async function readSettings() {
  if (runtimeEnv.DB) {
    const row = await runtimeEnv.DB.prepare('SELECT data FROM app_settings WHERE id = 1').first()
    return row ? JSON.parse(row.data) : emptyStore().settings
  }
  return (await readLocalStore()).settings
}

async function updateSettings(mutator) {
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    if (runtimeEnv.DB) {
      const current = await readSettings()
      const next = structuredClone(current)
      const result = await mutator(next)
      if (JSON.stringify(current) !== JSON.stringify(next)) {
        await runtimeEnv.DB.prepare('INSERT INTO app_settings (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').bind(JSON.stringify(next)).run()
      }
      return result
    }
    const store = await readLocalStore()
    const result = await mutator(store.settings)
    await writeLocalStore(store)
    return result
  })
  return writeQueue
}

async function readTableItem(table, id) {
  if (runtimeEnv.DB) {
    const row = await runtimeEnv.DB.prepare(`SELECT data FROM ${table} WHERE id = ?`).bind(id).first()
    return row ? JSON.parse(row.data) : null
  }
  const store = await readLocalStore()
  return (store[table] || []).find((item) => item.id === id) || null
}

async function upsertTableItem(table, item) {
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    if (runtimeEnv.DB) {
      await runtimeEnv.DB.prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data`).bind(item.id, JSON.stringify(item)).run()
      return item
    }
    const store = await readLocalStore()
    store[table] ||= []
    const index = store[table].findIndex((entry) => entry.id === item.id)
    if (index === -1) store[table].unshift(item)
    else store[table][index] = item
    await writeLocalStore(store)
    return item
  })
  return writeQueue
}

async function deleteTableItem(table, id) {
  writeQueue = writeQueue.catch(() => {}).then(async () => {
    if (runtimeEnv.DB) {
      const existing = await runtimeEnv.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(id).first()
      if (!existing) return false
      await runtimeEnv.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run()
      return true
    }
    const store = await readLocalStore()
    store[table] ||= []
    const index = store[table].findIndex((entry) => entry.id === id)
    if (index === -1) return false
    store[table].splice(index, 1)
    await writeLocalStore(store)
    return true
  })
  return writeQueue
}

async function listMediaAssets() {
  if (runtimeEnv.DB) {
    await ensureMediaTables()
    const rows = await runtimeEnv.DB.prepare('SELECT id, filename, name, content_type, size, uploaded_at FROM media_assets ORDER BY uploaded_at DESC LIMIT 100').all()
    return (rows.results || []).map((row) => ({
      id: row.id,
      name: row.name,
      url: `/api/media/${row.filename}`,
      size: row.size,
      uploadedAt: row.uploaded_at,
    }))
  }
  const settings = await readSettings()
  return Array.isArray(settings.mediaLibrary) ? settings.mediaLibrary : []
}

async function saveMediaAsset({ id, filename, name, contentType, buffer, uploadedAt }) {
  const mediaItem = {
    id,
    name,
    url: `/api/media/${filename}`,
    size: buffer.length,
    uploadedAt,
  }
  if (runtimeEnv.DB) {
    await ensureMediaTables()
    const encoded = buffer.toString('base64')
    const statements = [
      runtimeEnv.DB.prepare('INSERT INTO media_assets (id, filename, name, content_type, size, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, filename, name, contentType, buffer.length, uploadedAt),
    ]
    for (let offset = 0, index = 0; offset < encoded.length; offset += MEDIA_CHUNK_SIZE, index += 1) {
      statements.push(
        runtimeEnv.DB.prepare('INSERT INTO media_chunks (media_id, chunk_index, data) VALUES (?, ?, ?)').bind(id, index, encoded.slice(offset, offset + MEDIA_CHUNK_SIZE))
      )
    }
    await runtimeEnv.DB.batch(statements)
    return mediaItem
  }
  const mediaDir = getMediaDir()
  await mkdir(mediaDir, { recursive: true })
  await writeFile(join(mediaDir, filename), buffer)
  await updateSettings((settings) => {
    settings.mediaLibrary ||= []
    settings.mediaLibrary.unshift({ ...mediaItem, filename })
    if (settings.mediaLibrary.length > 100) settings.mediaLibrary = settings.mediaLibrary.slice(0, 100)
  })
  return mediaItem
}

async function readMediaAsset(filename) {
  if (!filename || filename.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(filename)) return null
  if (runtimeEnv.DB) {
    await ensureMediaTables()
    const asset = await runtimeEnv.DB.prepare('SELECT id, content_type FROM media_assets WHERE filename = ?').bind(filename).first()
    if (!asset) return null
    const chunks = await runtimeEnv.DB.prepare('SELECT data FROM media_chunks WHERE media_id = ? ORDER BY chunk_index ASC').bind(asset.id).all()
    const joined = (chunks.results || []).map((row) => row.data).join('')
    if (!joined) return null
    return { contentType: asset.content_type, buffer: Buffer.from(joined, 'base64') }
  }
  const mediaDir = resolve(getMediaDir())
  const filePath = resolve(mediaDir, filename)
  if (!filePath.startsWith(`${mediaDir}${sep}`)) return null
  try {
    const buffer = await readFile(filePath)
    const ext = extname(filename).slice(1).toLowerCase()
    return { contentType: mediaMimeByExt[ext] || contentTypes[`.${ext}`] || 'application/octet-stream', buffer }
  } catch {
    return null
  }
}

async function deleteMediaAsset(id) {
  if (runtimeEnv.DB) {
    await ensureMediaTables()
    await runtimeEnv.DB.batch([
      runtimeEnv.DB.prepare('DELETE FROM media_chunks WHERE media_id = ?').bind(id),
      runtimeEnv.DB.prepare('DELETE FROM media_assets WHERE id = ?').bind(id),
    ])
    return
  }
  let removedFilename = ''
  await updateSettings((settings) => {
    settings.mediaLibrary ||= []
    const found = settings.mediaLibrary.find((item) => item.id === id)
    if (found) {
      removedFilename = found.filename || (found.url?.startsWith('/api/media/') ? found.url.slice('/api/media/'.length) : '')
    }
    settings.mediaLibrary = settings.mediaLibrary.filter((item) => item.id !== id)
  })
  if (removedFilename && !removedFilename.includes('..') && /^[a-zA-Z0-9._-]+$/.test(removedFilename)) {
    await unlink(join(getMediaDir(), removedFilename)).catch(() => {})
  }
}

function validateImagePayload(ext, buffer) {
  if (!buffer || buffer.length === 0) return 'Invalid image data.'
  if (buffer.length > MAX_UPLOAD_BYTES) return 'Image must be smaller than 5 MB.'
  if (ext === 'png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    if (buffer.length < 8 || !sig.every((b, i) => buffer[i] === b)) return 'File content is not a valid PNG image.'
  } else if (ext === 'jpg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return 'File content is not a valid JPEG image.'
  } else if (ext === 'gif') {
    const header = buffer.subarray(0, 6).toString('ascii')
    if (header !== 'GIF87a' && header !== 'GIF89a') return 'File content is not a valid GIF image.'
  } else if (ext === 'webp') {
    if (buffer.length < 12 || buffer.subarray(0, 4).toString('ascii') !== 'RIFF' || buffer.subarray(8, 12).toString('ascii') !== 'WEBP') return 'File content is not a valid WEBP image.'
  } else if (ext === 'ico') {
    if (buffer.length < 4 || buffer[0] !== 0x00 || buffer[1] !== 0x00 || (buffer[2] !== 0x01 && buffer[2] !== 0x02) || buffer[3] !== 0x00) return 'File content is not a valid ICO icon.'
  } else if (ext === 'svg') {
    const source = buffer.toString('utf8').trim()
    if (!/^(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(source)) return 'File content is not a valid SVG image.'
    if (/<script[\s>]|on[a-z]+\s*=|javascript:|<foreignObject[\s>]/i.test(source)) return 'SVG images cannot contain scripts or event handlers.'
  } else {
    return 'Only PNG, JPG, WEBP, SVG, GIF, and ICO images are allowed.'
  }
  return ''
}

const normalise = (value, max = 500) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : ''
const emailIsValid = (value) => isValidEmail(value)
const phoneIsValid = (value) => isValidMobileNumber(value)
const isFutureDate = (value) => Number.isFinite(Date.parse(value)) && Date.parse(value) > Date.now()
const isTimeZone = (value) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(); return true }
  catch { return false }
}

function validHttpsUrl(value, allowedHosts = []) {
  try {
    const url = new URL(value)
    const hostname = url.hostname.toLowerCase()
    const zoomHost = hostname === 'zoom.us' || hostname.endsWith('.zoom.us') || hostname === 'zoom.com' || hostname.endsWith('.zoom.com')
    return url.protocol === 'https:' && !url.username && !url.password && (!allowedHosts.length || allowedHosts.includes(hostname) || (allowedHosts.includes('*.zoom.us') && zoomHost))
  } catch {
    return false
  }
}

function safeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const digestA = createHash('sha256').update(a).digest()
  const digestB = createHash('sha256').update(b).digest()
  return timingSafeEqual(digestA, digestB)
}

async function readJson(request, maxBytes = 100_000) {
  let body = ''
  for await (const chunk of request) {
    body += chunk
    if (body.length > maxBytes) throw new Error('Request body is too large.')
  }
  try {
    return JSON.parse(body || '{}')
  } catch {
    throw new Error('Request body must be valid JSON.')
  }
}

function getClientIp(request) {
  const cfIp = request.headers['cf-connecting-ip']
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim()
  const forwarded = request.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim()
  const realIp = request.headers['x-real-ip']
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim()
  return request.socket?.remoteAddress || 'unknown'
}

function rateLimited(request, limit, keySuffix = '') {
  const now = Date.now()
  const windowMs = 15 * 60 * 1000
  if (requestCounts.size > 500) {
    for (const [k, v] of requestCounts) {
      if (now - v.started > windowMs) requestCounts.delete(k)
    }
  }
  const key = `${getClientIp(request)}:${keySuffix}`
  const record = requestCounts.get(key) || { started: now, count: 0 }
  if (now - record.started > windowMs) {
    requestCounts.set(key, { started: now, count: 1 })
    return false
  }
  record.count += 1
  requestCounts.set(key, record)
  return record.count > limit
}

function sign(value) {
  return createHmac('sha256', runtimeEnv.ADMIN_SESSION_SECRET || '').update(value).digest('base64url')
}

function makeSession() {
  const expires = Math.floor(Date.now() / 1000) + sessionTtlSeconds
  const payload = Buffer.from(JSON.stringify({ exp: expires, nonce: randomUUID() })).toString('base64url')
  return `${payload}.${sign(payload)}`
}

function hasAdminSession(request) {
  const token = (request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  if (!token || !runtimeEnv.ADMIN_SESSION_SECRET) return false
  const [payload, signature] = token.split('.')
  if (!payload || !signature) return false
  const expected = Buffer.from(sign(payload))
  const received = Buffer.from(signature)
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return false
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).exp > Math.floor(Date.now() / 1000)
  } catch {
    return false
  }
}

function adminCookie(value, maxAge = sessionTtlSeconds) {
  const secure = runtimeEnv.NODE_ENV === 'production' ? '; Secure' : ''
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
}

function requireAdmin(request, response) {
  if (hasAdminSession(request)) return true
  send(response, 401, { message: 'Please sign in to manage webinars.' }, {}, request)
  return false
}

async function zoomRequest(path, options = {}) {
  const { ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET } = runtimeEnv
  if (!ZOOM_ACCOUNT_ID || !ZOOM_CLIENT_ID || !ZOOM_CLIENT_SECRET) {
    const error = new Error('Zoom is not configured. Add the Zoom Server-to-Server OAuth credentials to the backend environment.')
    error.status = 503
    throw error
  }
  const credentials = Buffer.from(`${ZOOM_CLIENT_ID}:${ZOOM_CLIENT_SECRET}`).toString('base64')
  const tokenResponse = await fetch(`https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(ZOOM_ACCOUNT_ID)}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${credentials}` },
    signal: AbortSignal.timeout(10_000),
  })
  if (!tokenResponse.ok) throw new Error('Zoom authentication failed. Check the Server-to-Server OAuth app credentials and scopes.')
  const { access_token: accessToken } = await tokenResponse.json()
  const response = await fetch(`https://api.zoom.us/v2${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...options.headers },
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error('Zoom could not complete the meeting request. Check account permissions, meeting fields, and rate limits.')
  return response.status === 204 ? null : response.json()
}

export function collectEmailRecipients(store, { audienceType, webinarId = '' }) {
  const registrations = Array.isArray(store?.registrations) ? store.registrations : []
  const bookings = Array.isArray(store?.bookings) ? store.bookings : []
  const rawList = []

  if (audienceType === 'webinar' && webinarId) {
    for (const r of registrations) {
      if (r.webinarId === webinarId && r.email) {
        rawList.push({ name: r.name || '', email: r.email })
      }
    }
  } else if (audienceType === 'all-registrations') {
    for (const r of registrations) {
      if (r.email) rawList.push({ name: r.name || '', email: r.email })
    }
  } else if (audienceType === 'all-enquiries') {
    for (const b of bookings) {
      if (b.email) rawList.push({ name: b.fullName || '', email: b.email })
    }
  } else if (audienceType === 'all-clients') {
    for (const r of registrations) {
      if (r.email) rawList.push({ name: r.name || '', email: r.email })
    }
    for (const b of bookings) {
      if (b.email) rawList.push({ name: b.fullName || '', email: b.email })
    }
  }

  const deduped = new Map()
  for (const item of rawList) {
    const cleanEmail = String(item.email || '').trim().toLowerCase()
    if (!isValidEmail(cleanEmail)) continue
    if (!deduped.has(cleanEmail)) {
      deduped.set(cleanEmail, { name: normalise(item.name, 120) || 'Learner', email: cleanEmail })
    }
  }
  return Array.from(deduped.values())
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

async function sendEmail(registration, webinar) {
  const { RESEND_API_KEY, MAIL_FROM } = runtimeEnv
  if (!RESEND_API_KEY || !MAIL_FROM) return 'not_configured'
  const title = escapeHtml(webinar.title)
  const date = escapeHtml(new Date(webinar.startsAt).toLocaleString('en-IN', { dateStyle: 'long', timeStyle: 'short', timeZone: webinar.timeZone || 'Asia/Kolkata' }))
  const joinParagraph = webinar.joinUrl
    ? `<p><a href="${escapeHtml(webinar.joinUrl)}">Join the webinar on Zoom</a></p>`
    : '<p>Joining details will be shared with you before the session.</p>'
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: MAIL_FROM,
      to: [registration.email],
      subject: `Your webinar details: ${webinar.title}`,
      html: `<p>Hello ${escapeHtml(registration.name)},</p><p>Your registration is confirmed for <strong>${title}</strong> on ${date}.</p>${joinParagraph}<p>We will send a reminder before the session.</p>`,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    console.error('Resend notification failed:', response.status)
    return 'failed'
  }
  return 'accepted'
}

async function sendWhatsApp(registration, webinar) {
  const { WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE_NAME, WHATSAPP_TEMPLATE_LANGUAGE_CODE, WHATSAPP_GRAPH_API_VERSION } = runtimeEnv
  if (!WHATSAPP_ACCESS_TOKEN || !WHATSAPP_PHONE_NUMBER_ID || !WHATSAPP_TEMPLATE_NAME || !WHATSAPP_GRAPH_API_VERSION) return 'not_configured'
  const to = registration.phone.replace(/\D/g, '')
  const date = new Date(webinar.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: webinar.timeZone || 'Asia/Kolkata' })
  const joinText = webinar.joinUrl || webinar.registrationUrl || 'Joining details will be shared before the session.'
  const response = await fetch(`https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: {
        name: WHATSAPP_TEMPLATE_NAME,
        language: { code: WHATSAPP_TEMPLATE_LANGUAGE_CODE || 'en' },
        components: [{ type: 'body', parameters: [
          { type: 'text', text: registration.name },
          { type: 'text', text: webinar.title },
          { type: 'text', text: date },
          { type: 'text', text: joinText },
        ] }],
      },
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    console.error('WhatsApp template delivery failed:', response.status)
    return 'failed'
  }
  return 'accepted'
}

function publicWebinar(webinar) {
  if (!webinar) return null
  const { id, title, description, startsAt, durationMinutes, timeZone, speaker, joinUrl, registrationUrl, ctaLabel } = webinar
  return { id, title, description, startsAt, durationMinutes, timeZone, speaker, joinUrl, registrationUrl, ctaLabel }
}

function normalizeHeroImage(content) {
  if (content.hero?.image === '/mubsa-market-learning-hero.png') {
    return { ...content, hero: { ...content.hero, image: '/client-founder.jpg' } }
  }
  return content
}

function mergeContentSections(previousContent, incoming) {
  const merged = { ...defaultContent, ...previousContent, ...incoming }
  for (const key of ['brand', 'hero', 'about', 'contact', 'community', 'footer', 'sections']) {
    if (incoming && typeof incoming[key] === 'object' && incoming[key] !== null && !Array.isArray(incoming[key])) {
      merged[key] = { ...defaultContent[key], ...(previousContent?.[key] || {}), ...incoming[key] }
    }
  }
  return merged
}

export function createApiServer() {
  return createServer(async (request, response) => {
    const reply = (status, body, extraHeaders = {}) => send(response, status, body, extraHeaders, request)

    if (request.method === 'OPTIONS') {
      const headers = corsHeaders(request, true)
      response.writeHead(Object.keys(headers).length ? 204 : 403, { ...securityHeaders, ...headers })
      response.end()
      return
    }

    try {
      const host = request.headers.host || 'localhost'
      const url = new URL(request.url || '/', `http://${host}`)
      const method = request.method

      if (method === 'GET' && url.pathname === '/api/health') {
        reply(200, { ok: true, service: 'mubsa-webinar-api' })
        return
      }

      if ((method === 'GET' || method === 'HEAD') && url.pathname.startsWith('/api/media/')) {
        const rawName = decodeURIComponent(url.pathname.slice('/api/media/'.length))
        const asset = await readMediaAsset(rawName)
        if (!asset) {
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...securityHeaders })
          response.end('Media not found.')
          return
        }
        const isSvg = asset.contentType === 'image/svg+xml'
        response.writeHead(200, {
          'Content-Type': asset.contentType,
          'Content-Length': String(asset.buffer.length),
          'Cache-Control': 'public, max-age=31536000, immutable',
          ...securityHeaders,
          ...(isSvg ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
        })
        response.end(method === 'HEAD' ? undefined : asset.buffer)
        return
      }

      if (method === 'GET' && url.pathname === '/api/site-content') {
        const store = await readStore()
        const webinars = store.webinars.filter((item) => item.status === 'published' && Date.parse(item.startsAt) > Date.now()).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
        const spotlights = (store.spotlights || []).filter((item) => item.status === 'published' && (!item.expiresAt || Date.parse(item.expiresAt) > Date.now()))
        const rawContent = normalizeHeroImage({ ...defaultContent, ...store.settings.content })
        const { mediaLibrary: _ignoredMedia, ...content } = rawContent
        const evergreenSlides = content.courses.map(course => ({ id: `course-${course.slug}`, type: 'promotion', label: 'COURSE SPOTLIGHT', title: course.name, description: course.description, ctaLabel: 'Explore course', href: `/courses/${course.slug}` }))
        const slides = [
          ...webinars.map((item) => ({ id: item.id, type: 'session', label: 'UPCOMING LIVE SESSION', title: item.title, description: item.description, startsAt: item.startsAt, timeZone: item.timeZone, speaker: item.speaker, durationMinutes: item.durationMinutes, joinUrl: item.joinUrl, registrationUrl: item.registrationUrl || '', ctaLabel: item.ctaLabel || content.registrationLabel, href: '' })),
          ...spotlights.map(({ id, type, title, description, ctaLabel, href }) => ({ id, type, label: type === 'collaboration' ? 'COLLABORATION' : 'FEATURED ANNOUNCEMENT', title, description, ctaLabel, href })),
          ...evergreenSlides,
        ].slice(0, 8)
        const webinar = webinars[0] || null
        reply(200, { webinar: publicWebinar(webinar), slides, telegramUrl: store.settings.telegramUrl, whatsappUrl: store.settings.whatsappUrl, content, webinars: webinars.map(publicWebinar) })
        return
      }

      if (method === 'POST' && url.pathname === '/api/webinar-registrations') {
        if (rateLimited(request, 12, 'webinar-registration')) {
          reply(429, { message: 'Too many registration requests. Please try again later.' })
          return
        }
        const payload = await readJson(request)
        const registration = {
          id: randomUUID(),
          reference: `MFI-W-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`,
          webinarId: normalise(payload.webinarId, 100),
          name: normalise(payload.name, 120),
          email: normalise(payload.email, 254).toLowerCase(),
          phone: normalise(payload.phone, 30),
          city: normalise(payload.state || payload.city, 100),
          profession: normalise(payload.profession, 100),
          consent: payload.consent === true,
          createdAt: new Date().toISOString(),
        }
        const errors = {}
        if (registration.name.length < 2) errors.name = 'Enter your full name.'
        if (!emailIsValid(registration.email)) errors.email = 'Enter a valid email address.'
        if (!phoneIsValid(registration.phone, 10)) errors.phone = 'Enter a valid mobile or WhatsApp number with country code.'
        if (!registrationCities.has(registration.city)) errors.city = 'Choose a city from the list.'
        if (!registrationProfessions.has(registration.profession)) errors.profession = 'Choose a profession from the list.'
        if (!registration.consent) errors.consent = 'Consent is required to send webinar details.'
        const webinar = registration.webinarId ? await readTableItem('webinars', registration.webinarId) : null
        const validWebinar = webinar && webinar.status === 'published' && Date.parse(webinar.startsAt) > Date.now()
        if (!validWebinar) errors.webinarId = 'There is no upcoming webinar available for registration.'
        if (Object.keys(errors).length) {
          reply(422, { message: 'Please correct the highlighted information.', errors })
          return
        }
        registration.delivery = { email: 'pending', whatsapp: 'pending' }
        await upsertTableItem('registrations', registration)
        const [email, whatsapp] = await Promise.all([
          sendEmail(registration, webinar).catch((error) => { console.error('Email provider request failed:', error.message); return 'failed' }),
          sendWhatsApp(registration, webinar).catch((error) => { console.error('WhatsApp provider request failed:', error.message); return 'failed' }),
        ])
        registration.delivery = { email, whatsapp }
        await upsertTableItem('registrations', registration)
        reply(201, {
          reference: registration.reference,
          delivery: { email, whatsapp },
          message: email === 'accepted' && whatsapp === 'accepted'
            ? 'You are registered. Webinar details have been accepted by the email and WhatsApp providers.'
            : 'Your registration is saved. Please keep your reference and contact the team if you need joining details.',
        })
        return
      }

      if (method === 'POST' && url.pathname === '/api/booking-requests') {
        if (rateLimited(request, 12, 'booking')) {
          reply(429, { message: 'Too many requests. Please try again later.' })
          return
        }
        const payload = await readJson(request)
        const booking = {
          id: randomUUID(),
          reference: `MFI-${new Date().getFullYear()}-${randomUUID().slice(0, 6).toUpperCase()}`,
          fullName: normalise(payload.fullName, 120),
          email: normalise(payload.email, 254).toLowerCase(),
          phone: normalise(payload.phone, 30),
          city: normalise(payload.state || payload.city, 100),
          profession: normalise(payload.profession, 100),
          kind: payload.kind === 'webinar-interest' ? 'webinar-interest' : 'course-enquiry',
          course: normalise(payload.course, 100),
          preferredDate: normalise(payload.preferredDate, 30),
          preferredTime: normalise(payload.preferredTime, 30),
          message: normalise(payload.message, 2000),
          consent: payload.consent === true,
          status: 'requested',
          createdAt: new Date().toISOString(),
        }
        const errors = {}
        if (booking.kind === 'webinar-interest') {
          if (!registrationCities.has(booking.city)) errors.city = 'Choose a city from the list.'
          if (!registrationProfessions.has(booking.profession)) errors.profession = 'Choose a profession from the list.'
        }
        if (booking.fullName.length < 2) errors.fullName = 'Enter your full name.'
        if (!emailIsValid(booking.email)) errors.email = 'Enter a valid email address.'
        if (!phoneIsValid(booking.phone, 7)) errors.phone = 'Enter a valid phone number.'
        const settings = await readSettings()
        const allowedCourses = new Set([
          ...(settings.content?.courses || defaultContent.courses).map(course => course.name),
          'Basic Course', 'Intermediate Course', 'Advanced Course', 'Other', 'Not Sure – Need Course Guidance'
        ])
        if (!allowedCourses.has(booking.course)) errors.course = 'Choose one of the available courses.'
        if (!booking.consent) errors.consent = 'Consent is required before submitting a request.'
        if (Object.keys(errors).length) {
          reply(422, { message: 'Please correct the highlighted information.', errors })
          return
        }
        await upsertTableItem('bookings', booking)
        reply(201, { reference: booking.reference, message: 'Your request has been received. Mubsa Fin Institute will contact you using the details provided.' })
        return
      }

      if (method === 'POST' && url.pathname === '/api/admin/login') {
        if (rateLimited(request, 8, 'admin-login')) {
          reply(429, { message: 'Too many sign-in attempts. Please wait and try again.' })
          return
        }
        if (!runtimeEnv.ADMIN_EMAIL || !runtimeEnv.ADMIN_PASSWORD || !runtimeEnv.ADMIN_SESSION_SECRET) {
          reply(503, { message: 'Admin sign-in is not configured. Set ADMIN_EMAIL, ADMIN_PASSWORD, and ADMIN_SESSION_SECRET on the API server.' })
          return
        }
        const { email, password } = await readJson(request)
        const emailMatches = safeCompare(normalise(email, 254).toLowerCase(), runtimeEnv.ADMIN_EMAIL.toLowerCase())
        const passwordMatches = safeCompare(password, runtimeEnv.ADMIN_PASSWORD)
        if (!emailMatches || !passwordMatches) {
          reply(401, { message: 'Email or password is incorrect.' })
          return
        }
        reply(200, { authenticated: true }, { 'Set-Cookie': adminCookie(makeSession()) })
        return
      }

      if (method === 'GET' && url.pathname === '/api/admin/session') {
        const authenticated = hasAdminSession(request)
        reply(authenticated ? 200 : 401, { authenticated })
        return
      }

      if (method === 'POST' && url.pathname === '/api/admin/logout') {
        reply(200, { authenticated: false }, { 'Set-Cookie': adminCookie('', 0) })
        return
      }

      if (url.pathname.startsWith('/api/admin/')) {
        if (!requireAdmin(request, response)) return

        if (method === 'GET' && url.pathname === '/api/admin/content') {
          const [settings, mediaLibrary] = await Promise.all([readSettings(), listMediaAssets()])
          const content = normalizeHeroImage({ ...defaultContent, ...settings.content, mediaLibrary })
          reply(200, content)
          return
        }

        if (method === 'PUT' && url.pathname === '/api/admin/content') {
          const incoming = await readJson(request, 500_000)
          let content
          try {
            const settings = await readSettings()
            content = validateContent(mergeContentSections(settings.content, incoming))
          } catch (error) {
            reply(422, { message: error.message })
            return
          }
          await updateSettings((settings) => { settings.content = content })
          const mediaLibrary = await listMediaAssets()
          reply(200, { ...content, mediaLibrary })
          return
        }

        if (method === 'POST' && url.pathname === '/api/admin/upload') {
          const payload = await readJson(request, 8_000_000)
          const { filename, data } = payload || {}
          if (!data || typeof data !== 'string') {
            reply(422, { message: 'Provide image data.' })
            return
          }
          const match = data.match(/^data:image\/(png|jpe?g|webp|svg\+xml|gif|x-icon|vnd\.microsoft\.icon);base64,(.+)$/i)
          let ext = 'jpg'
          let base64Body = ''
          if (match) {
            const rawType = match[1].toLowerCase()
            ext = rawType === 'svg+xml' ? 'svg' : rawType === 'jpeg' ? 'jpg' : (rawType === 'x-icon' || rawType === 'vnd.microsoft.icon') ? 'ico' : rawType
            base64Body = match[2].replace(/\s+/g, '')
          } else {
            const cleanExt = (filename ? extname(filename).slice(1) : 'jpg').toLowerCase()
            if (!['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'ico'].includes(cleanExt)) {
              reply(422, { message: 'Only PNG, JPG, WEBP, SVG, GIF, and ICO images are allowed.' })
              return
            }
            ext = cleanExt === 'jpeg' ? 'jpg' : cleanExt
            base64Body = data.replace(/\s+/g, '')
          }
          if (!base64Body || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64Body)) {
            reply(422, { message: 'Invalid base64 image data.' })
            return
          }
          const buffer = Buffer.from(base64Body, 'base64')
          const validationError = validateImagePayload(ext, buffer)
          if (validationError) {
            reply(422, { message: validationError })
            return
          }
          const id = randomUUID()
          const safeBase = (filename ? filename.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30) : 'image') || 'image'
          const newName = `${Date.now()}-${id.slice(0, 8)}-${safeBase}.${ext}`
          const mediaItem = await saveMediaAsset({
            id,
            filename: newName,
            name: normalise(filename || newName, 120) || newName,
            contentType: mediaMimeByExt[ext] || 'application/octet-stream',
            buffer,
            uploadedAt: new Date().toISOString(),
          })
          reply(201, { url: mediaItem.url, name: newName, item: mediaItem })
          return
        }

        if (method === 'GET' && url.pathname === '/api/admin/media') {
          const items = await listMediaAssets()
          reply(200, { items })
          return
        }

        if (method === 'DELETE' && /^\/api\/admin\/media\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          await deleteMediaAsset(id)
          reply(200, { success: true })
          return
        }

        if (method === 'PATCH' && /^\/api\/admin\/bookings\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          const { status } = await readJson(request)
          if (!['requested', 'contacted', 'closed'].includes(status)) {
            reply(422, { message: 'Choose a valid enquiry status.' })
            return
          }
          const booking = await readTableItem('bookings', id)
          if (!booking) {
            reply(404, { message: 'Enquiry not found.' })
            return
          }
          booking.status = status
          await upsertTableItem('bookings', booking)
          reply(200, booking)
          return
        }

        if (method === 'GET' && url.pathname === '/api/admin/dashboard') {
          const [store, mediaLibrary] = await Promise.all([readStore(), listMediaAssets()])
          const sortByCreatedDesc = (items) => [...(items || [])].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
          reply(200, {
            settings: { ...store.settings, mediaLibrary },
            webinars: sortByCreatedDesc(store.webinars),
            spotlights: sortByCreatedDesc(store.spotlights || []),
            registrations: sortByCreatedDesc(store.registrations),
            bookings: sortByCreatedDesc(store.bookings),
          })
          return
        }

        if (method === 'GET' && /^\/api\/admin\/export\/(registrations|enquiries|clients)\.xlsx$/.test(url.pathname)) {
          const scope = url.pathname.slice('/api/admin/export/'.length, -'.xlsx'.length)
          const store = await readStore()
          const { bytes, count, baseFilename } = createClientExportWorkbook(scope, store)
          const stamp = new Date().toISOString().slice(0, 10)
          const filename = `${baseFilename}-${stamp}.xlsx`
          const cors = corsHeaders(request)
          response.writeHead(200, {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="${filename}"`,
            'Content-Length': String(bytes.byteLength),
            'Cache-Control': 'no-store',
            'X-Export-Count': String(count),
            ...securityHeaders,
            ...cors,
            ...(Object.keys(cors).length ? { 'Access-Control-Expose-Headers': 'Content-Disposition, X-Export-Count' } : {}),
          })
          response.end(Buffer.from(bytes))
          return
        }

        if (method === 'POST' && url.pathname === '/api/admin/spotlights') {
          const payload = await readJson(request)
          const item = {
            id: randomUUID(),
            type: payload.type === 'collaboration' ? 'collaboration' : 'promotion',
            title: normalise(payload.title, 140),
            description: normalise(payload.description, 500),
            ctaLabel: normalise(payload.ctaLabel, 48),
            href: normalise(payload.href, 500),
            expiresAt: normalise(payload.expiresAt, 60),
            status: payload.status === 'draft' ? 'draft' : 'published',
            createdAt: new Date().toISOString(),
          }
          const hrefIsValid = !item.href || (item.href.startsWith('/') && !item.href.startsWith('//')) || validHttpsUrl(item.href)
          if (item.title.length < 3 || item.description.length < 10 || !hrefIsValid || (item.expiresAt && Number.isNaN(Date.parse(item.expiresAt)))) {
            reply(422, { message: 'Enter a title, a clear description, a valid internal or HTTPS link, and a valid optional end date.' })
            return
          }
          await upsertTableItem('spotlights', item)
          reply(201, { item })
          return
        }

        if (method === 'PATCH' && /^\/api\/admin\/spotlights\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          const payload = await readJson(request)
          const existing = await readTableItem('spotlights', id)
          if (!existing) {
            reply(404, { message: 'Announcement not found.' })
            return
          }
          const updated = {
            ...existing,
            type: payload.type === 'collaboration' ? 'collaboration' : 'promotion',
            title: normalise(payload.title, 140),
            description: normalise(payload.description, 500),
            ctaLabel: normalise(payload.ctaLabel, 48),
            href: normalise(payload.href, 500),
            expiresAt: normalise(payload.expiresAt, 60),
            status: payload.status === 'draft' ? 'draft' : 'published',
          }
          const hrefIsValid = !updated.href || (updated.href.startsWith('/') && !updated.href.startsWith('//')) || validHttpsUrl(updated.href)
          if (updated.title.length < 3 || updated.description.length < 10 || !hrefIsValid || (updated.expiresAt && Number.isNaN(Date.parse(updated.expiresAt)))) {
            reply(422, { message: 'Check the title, description, link, and optional end date.' })
            return
          }
          await upsertTableItem('spotlights', updated)
          reply(200, { item: updated })
          return
        }

        if (method === 'DELETE' && /^\/api\/admin\/spotlights\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          const deleted = await deleteTableItem('spotlights', id)
          if (!deleted) {
            reply(404, { message: 'Announcement not found.' })
            return
          }
          reply(200, { deleted: true })
          return
        }

        if (method === 'PATCH' && url.pathname === '/api/admin/settings') {
          const payload = await readJson(request)
          const telegramUrl = normalise(payload.telegramUrl, 500)
          const whatsappUrl = normalise(payload.whatsappUrl, 500)
          if (telegramUrl && !validHttpsUrl(telegramUrl, ['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'])) {
            reply(422, { message: 'Enter a valid HTTPS Telegram channel link.' })
            return
          }
          if (whatsappUrl && !validHttpsUrl(whatsappUrl, ['wa.me', 'www.wa.me', 'api.whatsapp.com', 'chat.whatsapp.com'])) {
            reply(422, { message: 'Enter a valid HTTPS WhatsApp link.' })
            return
          }
          await updateSettings((settings) => {
            settings.telegramUrl = telegramUrl
            settings.whatsappUrl = whatsappUrl
          })
          reply(200, { settings: { telegramUrl, whatsappUrl } })
          return
        }

        if (method === 'POST' && url.pathname === '/api/admin/send-email') {
          const payload = await readJson(request, 200_000)
          const audienceType = ['webinar', 'all-registrations', 'all-enquiries', 'all-clients'].includes(payload.audienceType)
            ? payload.audienceType
            : 'webinar'
          const webinarId = normalise(payload.webinarId, 100)
          const subject = normalise(payload.subject, 200)
          const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, 5000) : ''
          const includeWebinarDetails = payload.includeWebinarDetails !== false
          const includeWhatsAppGroup = payload.includeWhatsAppGroup === true

          if (subject.length < 3 || message.length < 10) {
            reply(422, { message: 'Enter an email subject (min 3 chars) and message body (min 10 chars).' })
            return
          }
          if (audienceType === 'webinar' && !webinarId) {
            reply(422, { message: 'Select a seminar / webinar from the dropdown.' })
            return
          }

          const store = await readStore()
          const webinar = webinarId ? (store.webinars || []).find((w) => w.id === webinarId) : null
          if (audienceType === 'webinar' && !webinar) {
            reply(404, { message: 'Selected seminar / webinar was not found.' })
            return
          }

          const recipients = collectEmailRecipients(store, { audienceType, webinarId })
          if (!recipients.length) {
            reply(422, { message: 'No collected email IDs found for the selected audience.' })
            return
          }

          const { RESEND_API_KEY, MAIL_FROM } = runtimeEnv
          if (!RESEND_API_KEY || !MAIL_FROM) {
            reply(503, {
              message: 'Email provider is not configured on the server. Set RESEND_API_KEY and MAIL_FROM to send bulk emails.',
              totalRecipients: recipients.length,
            })
            return
          }

          const formattedMessageHtml = escapeHtml(message).replace(/\r?\n/g, '<br />')
          let webinarBlockHtml = ''
          if (includeWebinarDetails && webinar) {
            const formattedDate = escapeHtml(new Date(webinar.startsAt).toLocaleString('en-IN', {
              dateStyle: 'long',
              timeStyle: 'short',
              timeZone: webinar.timeZone || 'Asia/Kolkata',
            }))
            const linkUrl = webinar.joinUrl || webinar.registrationUrl || ''
            webinarBlockHtml = `<div style="margin:16px 0;padding:14px 16px;border-left:4px solid #1b512d;background:#f5f8f2;">
              <p style="margin:0 0 6px;"><strong>${escapeHtml(webinar.title)}</strong></p>
              <p style="margin:0 0 6px;">Date &amp; Time: ${formattedDate} (${escapeHtml(webinar.timeZone || 'Asia/Kolkata')})</p>
              ${webinar.speaker ? `<p style="margin:0 0 6px;">Speaker: ${escapeHtml(webinar.speaker)}</p>` : ''}
              ${linkUrl ? `<p style="margin:6px 0 0;"><a href="${escapeHtml(linkUrl)}">Join / Register for Session</a></p>` : ''}
            </div>`
          }

          const groupUrl = includeWhatsAppGroup ? (store.settings?.whatsappUrl || '') : ''
          const whatsappBlockHtml = groupUrl
            ? `<p style="margin:16px 0 0;"><strong>Join our WhatsApp Community Group:</strong> <a href="${escapeHtml(groupUrl)}">${escapeHtml(groupUrl)}</a></p>`
            : ''

          let sentCount = 0
          let failedCount = 0
          for (const recipient of recipients) {
            try {
              const res = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  from: MAIL_FROM,
                  to: [recipient.email],
                  subject,
                  html: `<p>Hello ${escapeHtml(recipient.name)},</p><p>${formattedMessageHtml}</p>${webinarBlockHtml}${whatsappBlockHtml}<p style="margin-top:18px;color:#556;">— Mubsa Fin Institute</p>`,
                }),
                signal: AbortSignal.timeout(10_000),
              })
              if (res.ok) sentCount += 1
              else failedCount += 1
            } catch {
              failedCount += 1
            }
          }

          reply(200, {
            totalRecipients: recipients.length,
            sentCount,
            failedCount,
            message: failedCount === 0
              ? `Email sent to ${sentCount} unique recipient${sentCount === 1 ? '' : 's'}.`
              : `Sent to ${sentCount} of ${recipients.length} recipients (${failedCount} failed).`,
          })
          return
        }

        if (method === 'POST' && url.pathname === '/api/admin/webinars') {
          const payload = await readJson(request)
          const webinar = {
            id: randomUUID(),
            title: normalise(payload.title, 180),
            description: normalise(payload.description, 2000),
            startsAt: normalise(payload.startsAt, 60),
            timeZone: normalise(payload.timeZone, 80) || 'Asia/Kolkata',
            durationMinutes: Number(payload.durationMinutes || 60),
            speaker: normalise(payload.speaker, 120),
            status: payload.status === 'draft' ? 'draft' : 'published',
            zoomMeetingId: '',
            joinUrl: normalise(payload.joinUrl, 500),
            registrationUrl: normalise(payload.registrationUrl, 500),
            ctaLabel: normalise(payload.ctaLabel, 60),
            createdAt: new Date().toISOString(),
          }
          const errors = {}
          if (webinar.title.length < 3) errors.title = 'Enter a webinar title.'
          if (!isFutureDate(webinar.startsAt)) errors.startsAt = 'Choose a date and time in the future.'
          if (!isTimeZone(webinar.timeZone)) errors.timeZone = 'Choose a valid time zone.'
          if (!Number.isInteger(webinar.durationMinutes) || webinar.durationMinutes < 15 || webinar.durationMinutes > 1440) errors.durationMinutes = 'Duration must be between 15 minutes and 24 hours.'
          if (webinar.joinUrl && !validHttpsUrl(webinar.joinUrl, ['*.zoom.us'])) errors.joinUrl = 'Use a valid HTTPS Zoom meeting URL or create one with Zoom.'
          if (webinar.registrationUrl && !validHttpsUrl(webinar.registrationUrl)) errors.registrationUrl = 'Enter a valid HTTPS registration link.'
          if (Object.keys(errors).length) {
            reply(422, { message: 'Please correct the webinar details.', errors })
            return
          }
          if (!webinar.joinUrl && payload.createZoom === true) {
            try {
              const created = await zoomRequest('/users/me/meetings', {
                method: 'POST',
                body: JSON.stringify({
                  topic: webinar.title,
                  type: 2,
                  start_time: new Date(webinar.startsAt).toISOString(),
                  duration: webinar.durationMinutes,
                  timezone: webinar.timeZone,
                  agenda: webinar.description,
                  settings: { join_before_host: false, waiting_room: true },
                }),
              })
              webinar.zoomMeetingId = String(created.id)
              webinar.joinUrl = created.join_url
            } catch (error) {
              reply(error.status || 502, { message: error.message })
              return
            }
          }
          await upsertTableItem('webinars', webinar)
          reply(201, { webinar }, { 'Location': `/api/admin/webinars/${webinar.id}` })
          return
        }

        if (method === 'PATCH' && /^\/api\/admin\/webinars\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          const payload = await readJson(request)
          const webinar = await readTableItem('webinars', id)
          if (!webinar) {
            reply(404, { message: 'Webinar not found.' })
            return
          }
          const title = normalise(payload.title, 180)
          const startsAt = normalise(payload.startsAt, 60)
          const description = normalise(payload.description, 2000)
          const durationMinutes = Number(payload.durationMinutes || webinar.durationMinutes)
          const timeZone = normalise(payload.timeZone, 80) || webinar.timeZone
          const status = payload.status === 'draft' ? 'draft' : 'published'
          const registrationUrl = normalise(payload.registrationUrl ?? webinar.registrationUrl, 500)
          const ctaLabel = normalise(payload.ctaLabel ?? webinar.ctaLabel, 60)
          const joinUrl = normalise(payload.joinUrl ?? webinar.joinUrl, 500)
          if (registrationUrl && !validHttpsUrl(registrationUrl)) {
            reply(422, { message: 'Enter a valid HTTPS registration link.' })
            return
          }
          if (joinUrl && !validHttpsUrl(joinUrl, ['*.zoom.us'])) {
            reply(422, { message: 'Enter a valid HTTPS Zoom link.' })
            return
          }
          const validStartDate = Number.isFinite(Date.parse(startsAt))
          const requiresFuture = status === 'published' && (startsAt !== webinar.startsAt || webinar.status !== 'published')
          if (title.length < 3 || !validStartDate || (requiresFuture && !isFutureDate(startsAt)) || !isTimeZone(timeZone) || !Number.isInteger(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440) {
            reply(422, { message: 'Check the title, valid time zone, future date, and 15–1440 minute duration.' })
            return
          }
          const changedZoomFields = title !== webinar.title || startsAt !== webinar.startsAt || description !== webinar.description || durationMinutes !== webinar.durationMinutes || timeZone !== webinar.timeZone
          if (webinar.zoomMeetingId && changedZoomFields) {
            try {
              await zoomRequest(`/meetings/${encodeURIComponent(webinar.zoomMeetingId)}`, {
                method: 'PATCH',
                body: JSON.stringify({ topic: title, start_time: new Date(startsAt).toISOString(), duration: durationMinutes, timezone: timeZone, agenda: description }),
              })
            } catch (error) {
              reply(error.status || 502, { message: error.message })
              return
            }
          }
          const updated = {
            ...webinar,
            title,
            description,
            startsAt,
            durationMinutes,
            timeZone,
            speaker: normalise(payload.speaker, 120),
            status,
            joinUrl,
            registrationUrl,
            ctaLabel,
          }
          await upsertTableItem('webinars', updated)
          reply(200, { webinar: updated })
          return
        }

        if (method === 'DELETE' && /^\/api\/admin\/webinars\/[\w-]+$/.test(url.pathname)) {
          const id = url.pathname.split('/').at(-1)
          const found = await deleteTableItem('webinars', id)
          if (!found) {
            reply(404, { message: 'Webinar not found.' })
            return
          }
          reply(200, { deleted: true })
          return
        }
      }

      if ((method === 'GET' || method === 'HEAD') && !url.pathname.startsWith('/api/')) {
        await serveFrontend(request, response, url.pathname)
        return
      }
      reply(404, { message: 'Route not found.' })
    } catch (error) {
      console.error('API request failed:', error.message)
      const invalidBody = error.message === 'Request body is too large.' || error.message === 'Request body must be valid JSON.'
      reply(invalidBody ? 400 : 500, { message: invalidBody ? error.message : 'Unable to process this request. Please try again.' })
    }
  })
}

export function setRuntimeEnv(env) {
  runtimeEnv = env
}
