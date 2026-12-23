export const MONTH_OPTIONS = [
  { value: 1, label: 'Jan' },
  { value: 2, label: 'Feb' },
  { value: 3, label: 'Mar' },
  { value: 4, label: 'Apr' },
  { value: 5, label: 'May' },
  { value: 6, label: 'Jun' },
  { value: 7, label: 'Jul' },
  { value: 8, label: 'Aug' },
  { value: 9, label: 'Sep' },
  { value: 10, label: 'Oct' },
  { value: 11, label: 'Nov' },
  { value: 12, label: 'Dec' },
]

export function formatSlot12h(hhmm) {
  const [hStr, mStr] = String(hhmm).split(':')
  const h = Number(hStr)
  const m = Number(mStr)
  if (!Number.isInteger(h) || !Number.isInteger(m)) return hhmm
  const period = h >= 12 ? 'PM' : 'AM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${String(hour12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`
}

export const HALF_HOUR_SLOTS = Array.from({ length: 48 }, (_, index) => {
  const hour = Math.floor(index / 2)
  const minute = index % 2 === 0 ? 0 : 30
  const value = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  return { value, label: formatSlot12h(value) }
})

export const QUICK_TIME_SLOTS = ['10:00', '11:00', '16:00', '18:00', '19:00', '19:30', '20:00', '20:30']

export function getDaysInMonth(month, year) {
  if (month === 2) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
    return isLeap ? 29 : 28
  }
  if ([4, 6, 9, 11].includes(month)) return 30
  return 31
}

export function getEligibleYears(referenceDate = new Date(), spanYears = 3) {
  const baseYear = referenceDate.getFullYear()
  return Array.from({ length: spanYears + 1 }, (_, i) => baseYear + i)
}

export function getEligibleMonthsForYear(year, referenceDate = new Date()) {
  if (!year || Number(year) !== referenceDate.getFullYear()) {
    return MONTH_OPTIONS
  }
  const minMonth = referenceDate.getMonth() + 1
  return MONTH_OPTIONS.filter((m) => m.value >= minMonth)
}

export function getEligibleDaysForMonth(month, year, referenceDate = new Date()) {
  if (!month) {
    return Array.from({ length: 31 }, (_, i) => i + 1)
  }
  const maxDays = getDaysInMonth(Number(month), Number(year || referenceDate.getFullYear()))
  const isCurrentMonth =
    Number(year) === referenceDate.getFullYear() &&
    Number(month) === referenceDate.getMonth() + 1
  const minDay = isCurrentMonth ? referenceDate.getDate() : 1
  const days = []
  for (let d = minDay; d <= maxDays; d += 1) {
    days.push(d)
  }
  return days
}

export function isSameLocalDay(year, month, day, referenceDate = new Date()) {
  return (
    Number(year) === referenceDate.getFullYear() &&
    Number(month) === referenceDate.getMonth() + 1 &&
    Number(day) === referenceDate.getDate()
  )
}

export function getEligibleTimeSlotsForDate({ year, month, day }, referenceDate = new Date()) {
  if (!year || !month || !day || !isSameLocalDay(year, month, day, referenceDate)) {
    return HALF_HOUR_SLOTS
  }
  const nowMinutes = referenceDate.getHours() * 60 + referenceDate.getMinutes()
  return HALF_HOUR_SLOTS.filter((slot) => {
    const [h, m] = slot.value.split(':').map(Number)
    return h * 60 + m > nowMinutes
  })
}

export function parseLocalDateTime(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/)
  if (!match) return null
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    time: match[4],
  }
}

export function buildLocalDateTime({ year, month, day, time }) {
  if (!year || !month || !day || !time) return ''
  const maxDays = getDaysInMonth(month, year)
  const safeDay = Math.min(Math.max(1, day), maxDays)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}T${time}`
}

export function offsetDateParts(daysFromToday, baseDate = new Date()) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + daysFromToday)
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }
}

export function formatLocalDateTimePreview(value) {
  const parsed = parseLocalDateTime(value)
  if (!parsed) return ''
  const [hh, mm] = parsed.time.split(':').map(Number)
  const dateObj = new Date(parsed.year, parsed.month - 1, parsed.day, hh, mm)
  if (Number.isNaN(dateObj.getTime())) return ''
  const datePart = dateObj.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
  return `${datePart} • ${formatSlot12h(parsed.time)}`
}
