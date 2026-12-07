export function extractFilename(contentDisposition, fallback) {
  const match = String(contentDisposition || '').match(/filename="([^"]+)"/i)
  const raw = match?.[1]?.trim() || ''
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, '')
  if (cleaned && cleaned.toLowerCase().endsWith('.xlsx')) return cleaned
  return fallback
}

export async function downloadAdminExcel(scope) {
  const validScope = scope === 'registrations' || scope === 'enquiries' ? scope : 'clients'
  const fallbackNames = {
    registrations: 'mubsa-webinar-registrations.xlsx',
    enquiries: 'mubsa-enquiries.xlsx',
    clients: 'mubsa-all-registered-clients.xlsx',
  }

  const response = await fetch(`/api/admin/export/${validScope}.xlsx`, {
    method: 'GET',
    credentials: 'same-origin',
  })

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload.message || `Unable to export Excel file (${response.status}).`)
  }

  const blob = await response.blob()
  const filename = extractFilename(response.headers.get('content-disposition'), fallbackNames[validScope])
  const countHeader = response.headers.get('x-export-count')
  const count = countHeader !== null && Number.isFinite(Number(countHeader)) ? Number(countHeader) : null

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

  return { filename, count }
}
