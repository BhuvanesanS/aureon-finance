const textEncoder = new TextEncoder()

// Precomputed IEEE 802.3 CRC-32 lookup table for valid PKZIP archives.
const crcTable = new Uint32Array(256)
for (let i = 0; i < 256; i += 1) {
  let c = i
  for (let bit = 0; bit < 8; bit += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  }
  crcTable[i] = c >>> 0
}

function crc32(bytes) {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getUTCFullYear())
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate()
  const dosTime = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2)
  return { dosDate, dosTime }
}

function writeU16(view, offset, value) {
  view.setUint16(offset, value & 0xffff, true)
}

function writeU32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true)
}

function concatUint8Arrays(chunks) {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function createZip(entries, now = new Date()) {
  const { dosDate, dosTime } = dosDateTime(now)
  const localParts = []
  const centralParts = []
  let localOffset = 0

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.name)
    const dataBytes = typeof entry.data === 'string' ? textEncoder.encode(entry.data) : entry.data
    const checksum = crc32(dataBytes)

    // Local file header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(localHeader.buffer)
    writeU32(lv, 0, 0x04034b50) // signature
    writeU16(lv, 4, 20) // version needed to extract (2.0)
    writeU16(lv, 6, 0x0800) // UTF-8 filename flag
    writeU16(lv, 8, 0) // compression method: store
    writeU16(lv, 10, dosTime)
    writeU16(lv, 12, dosDate)
    writeU32(lv, 14, checksum)
    writeU32(lv, 18, dataBytes.length)
    writeU32(lv, 22, dataBytes.length)
    writeU16(lv, 26, nameBytes.length)
    writeU16(lv, 28, 0) // extra length
    localHeader.set(nameBytes, 30)

    localParts.push(localHeader, dataBytes)

    // Central directory header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(centralHeader.buffer)
    writeU32(cv, 0, 0x02014b50) // signature
    writeU16(cv, 4, 20) // version made by
    writeU16(cv, 6, 20) // version needed
    writeU16(cv, 8, 0x0800) // UTF-8 filename flag
    writeU16(cv, 10, 0) // store
    writeU16(cv, 12, dosTime)
    writeU16(cv, 14, dosDate)
    writeU32(cv, 16, checksum)
    writeU32(cv, 20, dataBytes.length)
    writeU32(cv, 24, dataBytes.length)
    writeU16(cv, 28, nameBytes.length)
    writeU16(cv, 30, 0) // extra length
    writeU16(cv, 32, 0) // comment length
    writeU16(cv, 34, 0) // disk start
    writeU16(cv, 36, 0) // internal attrs
    writeU32(cv, 38, 0) // external attrs
    writeU32(cv, 42, localOffset)
    centralHeader.set(nameBytes, 46)

    centralParts.push(centralHeader)
    localOffset += localHeader.length + dataBytes.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  writeU32(ev, 0, 0x06054b50) // EOCD signature
  writeU16(ev, 4, 0) // disk number
  writeU16(ev, 6, 0) // central dir start disk
  writeU16(ev, 8, entries.length)
  writeU16(ev, 10, entries.length)
  writeU32(ev, 12, centralSize)
  writeU32(ev, 16, localOffset)
  writeU16(ev, 20, 0) // comment length

  return concatUint8Arrays([...localParts, ...centralParts, eocd])
}

function escapeXml(value) {
  // Remove XML 1.0 illegal control characters while preserving tab, LF, CR.
  // eslint-disable-next-line no-control-regex
  const cleaned = String(value ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
  return cleaned.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&apos;',
  })[char])
}

/**
 * Neutralize potential Excel formula injection in user-supplied text values
 * while keeping normal international phone numbers like "+91 98765 43210" readable.
 */
export function sanitizeSpreadsheetText(value) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  if (!text) return ''
  const trimmedStart = text.trimStart()
  if (!trimmedStart) return text
  const first = trimmedStart[0]
  if (first === '=' || first === '@') return `'${text}`
  if (first === '+' || first === '-') {
    // Allow plain phone numbers such as "+91 9876543210" or "+91-98765-43210"
    if (first === '+' && /^\+[\d\s().-]+$/.test(trimmedStart) && !/[+-]{2}/.test(trimmedStart)) {
      return text
    }
    return `'${text}`
  }
  return text
}

function columnIndexToLetters(index) {
  let num = index + 1
  let letters = ''
  while (num > 0) {
    const rem = (num - 1) % 26
    letters = String.fromCharCode(65 + rem) + letters
    num = Math.floor((num - 1) / 26)
  }
  return letters
}

function sanitizeSheetName(name, usedNames) {
  const base = String(name || 'Sheet')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31) || 'Sheet'
  let candidate = base
  let suffix = 2
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`
    suffix += 1
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}

function buildWorksheetXml({ headers = [], rows = [] }) {
  const safeHeaders = headers.map((h) => String(h ?? ''))
  const colCount = Math.max(1, safeHeaders.length, ...rows.map((row) => (Array.isArray(row) ? row.length : 0)))
  const colWidths = Array.from({ length: colCount }, (_, colIndex) => {
    const headerLen = (safeHeaders[colIndex] || '').length
    let maxLen = Math.max(10, headerLen + 3)
    for (const row of rows) {
      const raw = row?.[colIndex]
      const text = raw === null || raw === undefined ? '' : String(raw)
      const longestLine = text.split(/\r?\n/).reduce((max, line) => Math.max(max, line.length), 0)
      if (longestLine + 3 > maxLen) maxLen = longestLine + 3
    }
    return Math.min(48, Math.max(12, maxLen))
  })

  const colsXml = `<cols>${colWidths
    .map((width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`)
    .join('')}</cols>`

  const rowXmlParts = []

  // Header row (row 1) with bold Mubsa green fill style (s="1")
  if (safeHeaders.length) {
    const headerCells = safeHeaders.map((label, colIdx) => {
      const ref = `${columnIndexToLetters(colIdx)}1`
      return `<c r="${ref}" t="inlineStr" s="1"><is><t xml:space="preserve">${escapeXml(label)}</t></is></c>`
    }).join('')
    rowXmlParts.push(`<row r="1" ht="24" customHeight="1">${headerCells}</row>`)
  }

  // Data rows (starting at row 2)
  const startRow = safeHeaders.length ? 2 : 1
  for (let rowIdx = 0; rowIdx < rows.length; rowIdx += 1) {
    const row = Array.isArray(rows[rowIdx]) ? rows[rowIdx] : []
    const excelRow = startRow + rowIdx
    const cells = row.map((value, colIdx) => {
      const ref = `${columnIndexToLetters(colIdx)}${excelRow}`
      if (typeof value === 'number' && Number.isFinite(value)) {
        return `<c r="${ref}" t="n" s="0"><v>${value}</v></c>`
      }
      const safeText = sanitizeSpreadsheetText(value)
      return `<c r="${ref}" t="inlineStr" s="0"><is><t xml:space="preserve">${escapeXml(safeText)}</t></is></c>`
    }).join('')
    rowXmlParts.push(`<row r="${excelRow}">${cells}</row>`)
  }

  const lastCol = columnIndexToLetters(colCount - 1)
  const lastRow = Math.max(1, (safeHeaders.length ? 1 : 0) + rows.length)
  const dimensionRef = `A1:${lastCol}${lastRow}`
  const autoFilterXml = safeHeaders.length ? `<autoFilter ref="A1:${lastCol}${lastRow}"/>` : ''
  const sheetViewsXml = safeHeaders.length
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<dimension ref="${dimensionRef}"/>`,
    sheetViewsXml,
    '<sheetFormatPr defaultRowHeight="19"/>',
    colsXml,
    `<sheetData>${rowXmlParts.join('')}</sheetData>`,
    autoFilterXml,
    '</worksheet>',
  ].join('')
}

function buildStylesXml() {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<fonts count="2">',
    '<font><sz val="11"/><color rgb="FF13271C"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="3">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF1B512D"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="2">',
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFDCE5D8"/></bottom><diagonal/></border>',
    '<border><left/><right/><top/><bottom style="medium"><color rgb="FF143F25"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="2">',
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1" applyBorder="1"><alignment vertical="top" wrapText="1"/></xf>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>',
  ].join('')
}

/**
 * Builds a standards-compliant multi-sheet OpenXML `.xlsx` binary workbook.
 * @param {Array<{ name: string, headers: string[], rows: Array<Array<string|number|boolean|null|undefined>> }>} sheets
 * @returns {Uint8Array}
 */
export function buildXlsxWorkbook(sheets) {
  const inputSheets = Array.isArray(sheets) && sheets.length ? sheets : [{ name: 'Sheet1', headers: [], rows: [] }]
  const usedNames = new Set()
  const prepared = inputSheets.map((sheet, index) => ({
    id: index + 1,
    name: sanitizeSheetName(sheet.name, usedNames),
    xml: buildWorksheetXml(sheet),
  }))

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    ...prepared.map((sheet) => `<Override PartName="/xl/worksheets/sheet${sheet.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`),
    '</Types>',
  ].join('')

  const rootRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>',
  ].join('')

  const workbookXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<sheets>',
    ...prepared.map((sheet) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${sheet.id}" r:id="rId${sheet.id}"/>`),
    '</sheets>',
    '</workbook>',
  ].join('')

  const workbookRelsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    ...prepared.map((sheet) => `<Relationship Id="rId${sheet.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheet.id}.xml"/>`),
    `<Relationship Id="rId${prepared.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
    '</Relationships>',
  ].join('')

  const zipEntries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: buildStylesXml() },
    ...prepared.map((sheet) => ({ name: `xl/worksheets/sheet${sheet.id}.xml`, data: sheet.xml })),
  ]

  return createZip(zipEntries)
}

function formatExportDate(value) {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return parsed.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
}

const sortNewestFirst = (items) => [...(items || [])].sort((a, b) => Date.parse(b?.createdAt || 0) - Date.parse(a?.createdAt || 0))

export function buildRegistrationsSheet(registrations = [], webinars = []) {
  const webinarById = new Map((webinars || []).map((item) => [item.id, item.title]))
  const sorted = sortNewestFirst(registrations)
  return {
    name: 'Webinar Registrations',
    headers: [
      'S.No',
      'Reference',
      'Full Name',
      'Email',
      'Phone / WhatsApp',
      'City / State',
      'Profession',
      'Webinar Title',
      'Email Status',
      'WhatsApp Status',
      'Consent',
      'Registered At (IST)',
    ],
    rows: sorted.map((item, idx) => [
      idx + 1,
      item.reference || '',
      item.name || '',
      item.email || '',
      item.phone || '',
      item.city || '',
      item.profession || '',
      webinarById.get(item.webinarId) || 'Archived webinar',
      item.delivery?.email || 'pending',
      item.delivery?.whatsapp || 'pending',
      item.consent ? 'Yes' : 'No',
      formatExportDate(item.createdAt),
    ]),
  }
}

export function buildEnquiriesSheet(bookings = []) {
  const sorted = sortNewestFirst(bookings)
  return {
    name: 'Course & Webinar Enquiries',
    headers: [
      'S.No',
      'Reference',
      'Enquiry Type',
      'Full Name',
      'Email',
      'Phone / WhatsApp',
      'City / State',
      'Profession',
      'Course / Interest',
      'Preferred Date',
      'Preferred Time',
      'Message',
      'Status',
      'Consent',
      'Submitted At (IST)',
    ],
    rows: sorted.map((item, idx) => [
      idx + 1,
      item.reference || '',
      item.kind === 'webinar-interest' ? 'Webinar Registration Interest' : 'Course Enquiry',
      item.fullName || '',
      item.email || '',
      item.phone || '',
      item.city || '',
      item.profession || '',
      item.kind === 'webinar-interest' ? 'Next webinar updates' : (item.course || ''),
      item.preferredDate || '',
      item.preferredTime || '',
      item.message || '',
      item.status || 'requested',
      item.consent ? 'Yes' : 'No',
      formatExportDate(item.createdAt),
    ]),
  }
}

export function buildAllClientsSheet(registrations = [], bookings = [], webinars = []) {
  const webinarById = new Map((webinars || []).map((item) => [item.id, item.title]))
  const unified = [
    ...(registrations || []).map((item) => ({
      source: 'Webinar Registration',
      reference: item.reference || '',
      name: item.name || '',
      email: item.email || '',
      phone: item.phone || '',
      city: item.city || '',
      profession: item.profession || '',
      program: webinarById.get(item.webinarId) || 'Archived webinar',
      status: `Email: ${item.delivery?.email || 'pending'} | WhatsApp: ${item.delivery?.whatsapp || 'pending'}`,
      notes: '',
      consent: item.consent ? 'Yes' : 'No',
      createdAt: item.createdAt || '',
    })),
    ...(bookings || []).map((item) => ({
      source: item.kind === 'webinar-interest' ? 'Webinar Interest' : 'Course Enquiry',
      reference: item.reference || '',
      name: item.fullName || '',
      email: item.email || '',
      phone: item.phone || '',
      city: item.city || '',
      profession: item.profession || '',
      program: item.kind === 'webinar-interest' ? 'Next webinar updates' : (item.course || ''),
      status: item.status || 'requested',
      notes: item.message || '',
      consent: item.consent ? 'Yes' : 'No',
      createdAt: item.createdAt || '',
    })),
  ].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))

  return {
    name: 'All Registered Clients',
    headers: [
      'S.No',
      'Source',
      'Reference',
      'Full Name',
      'Email',
      'Phone / WhatsApp',
      'City / State',
      'Profession',
      'Webinar / Course',
      'Status / Delivery',
      'Message / Notes',
      'Consent',
      'Registered At (IST)',
    ],
    rows: unified.map((entry, idx) => [
      idx + 1,
      entry.source,
      entry.reference,
      entry.name,
      entry.email,
      entry.phone,
      entry.city,
      entry.profession,
      entry.program,
      entry.status,
      entry.notes,
      entry.consent,
      formatExportDate(entry.createdAt),
    ]),
  }
}

export function createClientExportWorkbook(scope, store) {
  const registrations = store?.registrations || []
  const bookings = store?.bookings || []
  const webinars = store?.webinars || []

  if (scope === 'registrations') {
    const sheet = buildRegistrationsSheet(registrations, webinars)
    return {
      bytes: buildXlsxWorkbook([sheet]),
      count: sheet.rows.length,
      baseFilename: 'mubsa-webinar-registrations',
    }
  }
  if (scope === 'enquiries') {
    const sheet = buildEnquiriesSheet(bookings)
    return {
      bytes: buildXlsxWorkbook([sheet]),
      count: sheet.rows.length,
      baseFilename: 'mubsa-enquiries',
    }
  }
  const allSheet = buildAllClientsSheet(registrations, bookings, webinars)
  const regSheet = buildRegistrationsSheet(registrations, webinars)
  const enqSheet = buildEnquiriesSheet(bookings)
  return {
    bytes: buildXlsxWorkbook([allSheet, regSheet, enqSheet]),
    count: allSheet.rows.length,
    baseFilename: 'mubsa-all-registered-clients',
  }
}
