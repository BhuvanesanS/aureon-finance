export function normalizeWhatsAppDigits(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (digits.length === 10) return `91${digits}`
  return digits
}

export function buildWhatsAppInviteUrl({ phone, name, contextLabel, groupUrl = '' }) {
  const targetDigits = normalizeWhatsAppDigits(phone)
  if (!targetDigits || targetDigits.length < 7) return ''
  const greeting = name ? `Hello ${String(name).trim()},` : 'Hello,'
  const contextText = contextLabel ? ` regarding ${contextLabel}` : ''
  const groupLine = groupUrl
    ? `\n\nJoin our Mubsa Fin Institute WhatsApp Community Group:\n${groupUrl}`
    : ''
  const text = `${greeting} thank you for connecting with Mubsa Fin Institute${contextText}.${groupLine}`
  return `https://wa.me/${targetDigits}?text=${encodeURIComponent(text)}`
}
