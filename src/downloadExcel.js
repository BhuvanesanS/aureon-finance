import { createClientExportWorkbook } from '../server/excel.js'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export function extractFilename(contentDisposition, fallback) {
  const match = String(contentDisposition || '').match(/filename="([^"]+)"/i)
  const raw = match?.[1]?.trim() || ''
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '')
  if (cleaned && cleaned.toLowerCase().endsWith('.xlsx')) return cleaned
  return fallback
}

function triggerBlobDownload(blob, filename) {
  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
  }
}

async function buildClientSideWorkbook(validScope, fetchImpl) {
  const dashboardResponse = await fetchImpl('/api/admin/dashboard', {
    method: 'GET',
    credentials: 'same-origin',
  })
  if (!dashboardResponse.ok) {
    const payload = await dashboardResponse.json().catch(() => ({}))
    throw new Error(payload.message || `Unable to load registered client records (${dashboardResponse.status}).`)
  }
  const store = await dashboardResponse.json()
  const { bytes, count, baseFilename } = createClientExportWorkbook(validScope, store)
  const stamp = new Date().toISOString().slice(0, 10)
  return {
    blob: new Blob([bytes], { type: XLSX_MIME }),
    filename: `${baseFilename}-${stamp}.xlsx`,
    count,
  }
}

export async function downloadAdminExcel(scope, { fetchImpl = fetch, downloadImpl = triggerBlobDownload } = {}) {
  const validScope = scope === 'registrations' || scope === 'enquiries' ? scope : 'clients'
  const fallbackNames = {
    registrations: 'mubsa-webinar-registrations.xlsx',
    enquiries: 'mubsa-enquiries.xlsx',
    clients: 'mubsa-all-registered-clients.xlsx',
  }

  const response = await fetchImpl(`/api/admin/export/${validScope}.xlsx`, {
    method: 'GET',
    credentials: 'same-origin',
  })

  const contentType = (response.headers.get('content-type') || '').toLowerCase()
  const isDirectXlsx = response.ok && contentType.includes('spreadsheetml.sheet')

  if (isDirectXlsx) {
    const blob = await response.blob()
    const filename = extractFilename(response.headers.get('content-disposition'), fallbackNames[validScope])
    const countHeader = response.headers.get('x-export-count')
    const count = countHeader !== null && Number.isFinite(Number(countHeader)) ? Number(countHeader) : null
    downloadImpl(blob, filename)
    return { filename, count, source: 'server' }
  }

  // If the remote Worker has not been redeployed with /api/admin/export/*.xlsx yet (404/405/501
  // or SPA HTML fallback), fetch fresh live data from /api/admin/dashboard and build the exact
  // same standards-compliant .xlsx workbook directly in the browser.
  if (response.status === 404 || response.status === 405 || response.status === 501 || (response.ok && !isDirectXlsx)) {
    const { blob, filename, count } = await buildClientSideWorkbook(validScope, fetchImpl)
    downloadImpl(blob, filename)
    return { filename, count, source: 'dashboard-fallback' }
  }

  const payload = await response.json().catch(() => ({}))
  throw new Error(payload.message || `Unable to export Excel file (${response.status}).`)
}
