import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { buildXlsxWorkbook, createClientExportWorkbook, sanitizeSpreadsheetText } from '../server/excel.js'
import { extractFilename } from '../src/downloadExcel.js'

/**
 * Minimal strict PKZIP parser to verify generated `.xlsx` binaries structurally:
 * checks local headers, central directory, EOCD, byte lengths, and IEEE CRC-32 checksums.
 */
function parseAndValidateZip(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const decoder = new TextDecoder('utf-8')

  // Locate End of Central Directory (EOCD)
  assert.ok(bytes.length >= 22, 'ZIP archive must be at least 22 bytes')
  const eocdOffset = bytes.length - 22
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'Missing ZIP EOCD signature')

  const entryCount = view.getUint16(eocdOffset + 10, true)
  const centralSize = view.getUint32(eocdOffset + 12, true)
  const centralOffset = view.getUint32(eocdOffset + 16, true)
  assert.equal(centralOffset + centralSize, eocdOffset, 'Central directory bounds must align with EOCD')

  const files = new Map()
  let cursor = centralOffset

  for (let i = 0; i < entryCount; i += 1) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50, `Central directory signature mismatch at entry ${i}`)
    const method = view.getUint16(cursor + 10, true)
    assert.equal(method, 0, 'Expected Store (0) compression method')
    const expectedCrc = view.getUint32(cursor + 16, true)
    const compSize = view.getUint32(cursor + 20, true)
    const uncompSize = view.getUint32(cursor + 24, true)
    assert.equal(compSize, uncompSize)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const localOffset = view.getUint32(cursor + 42, true)

    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen))
    cursor += 46 + nameLen + extraLen + commentLen

    // Validate matching local file header
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `Local header signature mismatch for ${name}`)
    const localNameLen = view.getUint16(localOffset + 26, true)
    const localExtraLen = view.getUint16(localOffset + 28, true)
    const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLen))
    assert.equal(localName, name)

    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const payload = bytes.subarray(dataStart, dataStart + compSize)
    assert.equal(crc32(payload) >>> 0, expectedCrc, `CRC-32 checksum mismatch for ${name}`)
    files.set(name, decoder.decode(payload))
  }

  assert.equal(cursor, eocdOffset)
  return files
}

test('sanitizeSpreadsheetText prevents formula injection while preserving international phone numbers', () => {
  assert.equal(sanitizeSpreadsheetText('+91 98765 43210'), '+91 98765 43210')
  assert.equal(sanitizeSpreadsheetText('+91-98765-43210'), '+91-98765-43210')
  assert.equal(sanitizeSpreadsheetText('=HYPERLINK("http://evil.test","click")'), '\'=HYPERLINK("http://evil.test","click")')
  assert.equal(sanitizeSpreadsheetText('@SUM(A1:A5)'), '\'@SUM(A1:A5)')
  assert.equal(sanitizeSpreadsheetText('+CMD|\' /C calc\'!A0'), '\'+CMD|\' /C calc\'!A0')
  assert.equal(sanitizeSpreadsheetText('-2+3'), '\'-2+3')
  assert.equal(sanitizeSpreadsheetText('  =1+1'), '\'  =1+1')
  assert.equal(sanitizeSpreadsheetText(null), '')
  assert.equal(sanitizeSpreadsheetText(undefined), '')
  assert.equal(sanitizeSpreadsheetText('Mubarak Ahmad'), 'Mubarak Ahmad')
})

test('buildXlsxWorkbook generates a valid multi-sheet OOXML .xlsx archive with CRC integrity and XML escaping', () => {
  const bytes = buildXlsxWorkbook([
    {
      name: 'Invalid:/\\?*[]SheetNameThatIsVeryLongIndeed',
      headers: ['S.No', 'Client Name', 'Phone', 'Notes'],
      rows: [
        [1, 'Arjun & Co <VIP>', '+91 98765 43210', 'Line 1\nLine 2\u0000"Quoted"'],
        [2, 'புவனேஷ் குமார்', '+91 73586 37263', '=CMD|"calc"!A0'],
      ],
    },
    {
      name: 'Duplicate',
      headers: ['Col'],
      rows: [],
    },
    {
      name: 'Duplicate',
      headers: ['Col'],
      rows: [['Second']],
    },
  ])

  const files = parseAndValidateZip(bytes)
  assert.ok(files.has('[Content_Types].xml'))
  assert.ok(files.has('_rels/.rels'))
  assert.ok(files.has('xl/workbook.xml'))
  assert.ok(files.has('xl/_rels/workbook.xml.rels'))
  assert.ok(files.has('xl/styles.xml'))
  assert.ok(files.has('xl/worksheets/sheet1.xml'))
  assert.ok(files.has('xl/worksheets/sheet2.xml'))
  assert.ok(files.has('xl/worksheets/sheet3.xml'))

  const workbookXml = files.get('xl/workbook.xml')
  const sheetNames = [...workbookXml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])
  assert.equal(sheetNames.length, 3)
  assert.equal(sheetNames[0], 'Invalid SheetNameThatIsVeryLong')
  assert.equal(sheetNames[1], 'Duplicate')
  assert.equal(sheetNames[2], 'Duplicate (2)')
  for (const sheetName of sheetNames) {
    assert.ok(sheetName.length <= 31, `Sheet name exceeds 31 chars: ${sheetName}`)
    assert.doesNotMatch(sheetName, /[:\\/?*[\]]/)
  }

  const sheet1 = files.get('xl/worksheets/sheet1.xml')
  assert.match(sheet1, /Arjun &amp; Co &lt;VIP&gt;/)
  assert.match(sheet1, /\+91 98765 43210/)
  assert.match(sheet1, /புவனேஷ் குமார்/)
  assert.match(sheet1, /&apos;=CMD\|&quot;calc&quot;!A0/)
  assert.doesNotMatch(sheet1, /<f[\s>]/)
  assert.equal(sheet1.includes('\0'), false)
  assert.match(sheet1, /state="frozen"/)
  assert.match(sheet1, /<autoFilter ref="A1:D3"\/>/)
})

test('createClientExportWorkbook handles empty datasets gracefully without crashing', () => {
  const emptyClients = createClientExportWorkbook('clients', { registrations: [], bookings: [], webinars: [] })
  assert.equal(emptyClients.count, 0)
  const files = parseAndValidateZip(emptyClients.bytes)
  assert.ok(files.has('xl/worksheets/sheet1.xml'))
  assert.ok(files.has('xl/worksheets/sheet2.xml'))
  assert.ok(files.has('xl/worksheets/sheet3.xml'))
  assert.match(files.get('xl/worksheets/sheet1.xml'), /All Registered Clients|Reference/)
})

test('extractFilename safely parses Content-Disposition filenames and rejects traversal', () => {
  assert.equal(
    extractFilename('attachment; filename="mubsa-all-registered-clients-2026-12-07.xlsx"', 'fallback.xlsx'),
    'mubsa-all-registered-clients-2026-12-07.xlsx'
  )
  assert.equal(
    extractFilename('attachment; filename="../../evil.exe"', 'fallback.xlsx'),
    'fallback.xlsx'
  )
  assert.equal(extractFilename('', 'fallback.xlsx'), 'fallback.xlsx')
})

test('admin export endpoints enforce auth and return real .xlsx files with all registered clients', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mubsa-excel-test-'))
  process.env.DATA_DIR = dir
  const { createApiServer, setRuntimeEnv } = await import('../server/index.js')
  const password = randomBytes(20).toString('hex')
  setRuntimeEnv({
    DATA_DIR: dir,
    ADMIN_EMAIL: 'excel-admin@example.test',
    ADMIN_PASSWORD: password,
    ADMIN_SESSION_SECRET: randomBytes(32).toString('hex'),
  })

  const server = createApiServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  let cookie = ''

  try {
    // 1. Unauthenticated requests to all export endpoints must be rejected with 401
    for (const scope of ['registrations', 'enquiries', 'clients']) {
      const unauth = await fetch(`${base}/api/admin/export/${scope}.xlsx`)
      assert.equal(unauth.status, 401, `Expected 401 for unauthenticated ${scope} export`)
    }

    // 2. Sign in as admin
    const loginRes = await fetch(`${base}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.44' },
      body: JSON.stringify({ email: 'excel-admin@example.test', password }),
    })
    assert.equal(loginRes.status, 200)
    cookie = loginRes.headers.get('set-cookie').split(';')[0]

    // 3. Publish a webinar and register two clients + submit two enquiries (course + webinar-interest)
    const webinarRes = await fetch(`${base}/api/admin/webinars`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        title: 'Market DNA Masterclass',
        description: 'Live session',
        startsAt: new Date(Date.now() + 86_400_000).toISOString(),
        timeZone: 'Asia/Kolkata',
        durationMinutes: 60,
        status: 'published',
      }),
    })
    assert.equal(webinarRes.status, 201)
    const { webinar } = await webinarRes.json()

    const reg1 = await fetch(`${base}/api/webinar-registrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.45' },
      body: JSON.stringify({
        webinarId: webinar.id,
        name: 'Karthik Subramanian',
        email: 'karthik@example.test',
        phone: '+91 98401 11223',
        city: 'Chennai',
        profession: 'Salaried professional',
        consent: true,
      }),
    })
    assert.equal(reg1.status, 201)

    const reg2 = await fetch(`${base}/api/webinar-registrations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.46' },
      body: JSON.stringify({
        webinarId: webinar.id,
        name: '=Formula Attempt',
        email: 'formula@example.test',
        phone: '+91 98402 22334',
        city: 'Coimbatore',
        profession: 'Business owner',
        consent: true,
      }),
    })
    assert.equal(reg2.status, 201)

    const enq1 = await fetch(`${base}/api/booking-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.47' },
      body: JSON.stringify({
        fullName: 'Priya Nair',
        email: 'priya@example.test',
        phone: '+91 90001 44556',
        course: 'Basic Course',
        message: 'Interested in weekend batch & recordings',
        consent: true,
      }),
    })
    assert.equal(enq1.status, 201)

    const enq2 = await fetch(`${base}/api/booking-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.48' },
      body: JSON.stringify({
        fullName: 'Deepak Menon',
        email: 'deepak@example.test',
        phone: '+91 90002 55667',
        kind: 'webinar-interest',
        course: 'Basic Course',
        city: 'Tamil Nadu',
        profession: 'Student',
        consent: true,
      }),
    })
    assert.equal(enq2.status, 201)

    // 4. Download registrations.xlsx and validate headers + content
    const regExport = await fetch(`${base}/api/admin/export/registrations.xlsx`, {
      headers: { Cookie: cookie },
    })
    assert.equal(regExport.status, 200)
    assert.equal(
      regExport.headers.get('content-type'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    assert.match(regExport.headers.get('content-disposition') || '', /attachment; filename="mubsa-webinar-registrations-\d{4}-\d{2}-\d{2}\.xlsx"/)
    assert.equal(regExport.headers.get('cache-control'), 'no-store')
    assert.equal(regExport.headers.get('x-export-count'), '2')

    const regFiles = parseAndValidateZip(new Uint8Array(await regExport.arrayBuffer()))
    const regSheet = regFiles.get('xl/worksheets/sheet1.xml')
    assert.match(regSheet, /Karthik Subramanian/)
    assert.match(regSheet, /karthik@example\.test/)
    assert.match(regSheet, /\+91 98401 11223/)
    assert.match(regSheet, /Market DNA Masterclass/)
    assert.match(regSheet, /&apos;=Formula Attempt/)

    // 5. Download enquiries.xlsx and validate headers + content
    const enqExport = await fetch(`${base}/api/admin/export/enquiries.xlsx`, {
      headers: { Cookie: cookie },
    })
    assert.equal(enqExport.status, 200)
    assert.equal(enqExport.headers.get('x-export-count'), '2')
    const enqFiles = parseAndValidateZip(new Uint8Array(await enqExport.arrayBuffer()))
    const enqSheet = enqFiles.get('xl/worksheets/sheet1.xml')
    assert.match(enqSheet, /Priya Nair/)
    assert.match(enqSheet, /weekend batch &amp; recordings/)
    assert.match(enqSheet, /Deepak Menon/)
    assert.match(enqSheet, /Webinar Registration Interest/)

    // 6. Download combined clients.xlsx and verify all 3 sheets contain all 4 client records
    const allExport = await fetch(`${base}/api/admin/export/clients.xlsx`, {
      headers: { Cookie: cookie },
    })
    assert.equal(allExport.status, 200)
    assert.equal(allExport.headers.get('x-export-count'), '4')
    assert.match(allExport.headers.get('content-disposition') || '', /attachment; filename="mubsa-all-registered-clients-\d{4}-\d{2}-\d{2}\.xlsx"/)

    const allFiles = parseAndValidateZip(new Uint8Array(await allExport.arrayBuffer()))
    const allWorkbook = allFiles.get('xl/workbook.xml')
    assert.match(allWorkbook, /name="All Registered Clients"/)
    assert.match(allWorkbook, /name="Webinar Registrations"/)
    assert.match(allWorkbook, /name="Course &amp; Webinar Enquiries"/)

    const combinedSheet = allFiles.get('xl/worksheets/sheet1.xml')
    for (const expected of ['Karthik Subramanian', 'formula@example.test', 'Priya Nair', 'Deepak Menon']) {
      assert.ok(combinedSheet.includes(expected), `Combined sheet missing ${expected}`)
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  }
})

test('admin dashboard UI exposes Excel download buttons on workspace header, Registrations, and Enquiries', async () => {
  const adminSrc = await readFile(new URL('../src/AdminDashboard.jsx', import.meta.url), 'utf8')
  const managerSrc = await readFile(new URL('../src/ContentManager.jsx', import.meta.url), 'utf8')
  assert.match(adminSrc, /exportExcel\('clients'\)/)
  assert.match(adminSrc, /exportExcel\('registrations'\)/)
  assert.match(adminSrc, /Download Excel \(\.xlsx\)/)
  assert.match(managerSrc, /handleExport\('enquiries'\)/)
  assert.match(managerSrc, /Download Excel \(\.xlsx\)/)
})
