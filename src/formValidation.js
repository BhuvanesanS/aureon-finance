const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/

export function isValidEmail(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 254 || trimmed.includes('..')) return false
  return EMAIL_REGEX.test(trimmed)
}

export function isValidMobileNumber(value) {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!/^\+?[\d\s().-]{10,30}$/.test(trimmed)) return false
  const digits = trimmed.replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return false
  if (/^0+$/.test(digits)) return false
  if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits)
  if (digits.length === 12 && digits.startsWith('91')) return /^91[6-9]\d{9}$/.test(digits)
  return true
}

export function validateContactFields({ name, email, phone, requireName = true }) {
  const errors = {}
  if (requireName && (!name || String(name).trim().length < 2)) {
    errors.fullName = 'Enter your full name (at least 2 characters).'
    errors.name = errors.fullName
  }
  if (!isValidEmail(email)) {
    errors.email = 'Enter a valid email address (e.g. name@example.com).'
  }
  if (!isValidMobileNumber(phone)) {
    errors.phone = 'Enter a valid 10-digit Indian mobile number (starting with 6-9) or international number with country code.'
  }
  return errors
}
