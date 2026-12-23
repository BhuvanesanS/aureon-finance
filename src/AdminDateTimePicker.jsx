import {
  HALF_HOUR_SLOTS,
  MONTH_OPTIONS,
  QUICK_TIME_SLOTS,
  buildLocalDateTime,
  formatLocalDateTimePreview,
  formatSlot12h,
  getDaysInMonth,
  offsetDateParts,
  parseLocalDateTime,
} from './adminDateTimeUtils'

export default function AdminDateTimePicker({
  label,
  value,
  onChange,
  required = false,
  optional = false,
  helperText = '',
  defaultTime = '19:30',
}) {
  const now = new Date()
  const baseYear = now.getFullYear()
  const years = [baseYear, baseYear + 1, baseYear + 2, baseYear + 3]
  const parsed = parseLocalDateTime(value)

  const selectedYear = parsed?.year || ''
  const selectedMonth = parsed?.month || ''
  const selectedDay = parsed?.day || ''
  const selectedTime = parsed?.time || ''

  const maxDays = selectedMonth && selectedYear
    ? getDaysInMonth(selectedMonth, selectedYear)
    : 31

  const timeOptions = selectedTime && !HALF_HOUR_SLOTS.some(s => s.value === selectedTime)
    ? [{ value: selectedTime, label: `${formatSlot12h(selectedTime)} (saved)` }, ...HALF_HOUR_SLOTS]
    : HALF_HOUR_SLOTS

  const commit = (next) => {
    const fallbackDate = offsetDateParts(1, now)
    const y = next.year !== undefined ? next.year : (parsed?.year || fallbackDate.year)
    const m = next.month !== undefined ? next.month : (parsed?.month || fallbackDate.month)
    const d = next.day !== undefined ? next.day : (parsed?.day || fallbackDate.day)
    const t = next.time !== undefined ? next.time : (parsed?.time || defaultTime)
    if (!y || !m || !d || !t) {
      onChange('')
      return
    }
    onChange(buildLocalDateTime({ year: Number(y), month: Number(m), day: Number(d), time: t }))
  }

  const presets = [
    { label: 'Today', days: 0 },
    { label: 'Tomorrow', days: 1 },
    { label: '+3 Days', days: 3 },
    { label: '+1 Week', days: 7 },
  ]

  const preview = formatLocalDateTimePreview(value)

  return (
    <div className={`admin-dt-card${required && !value ? ' is-empty' : ''}`}>
      <div className="admin-dt-head">
        <span className="admin-dt-label">
          {label}
          {required && <em className="admin-dt-req"> *</em>}
        </span>
        {optional && value && (
          <button type="button" className="admin-dt-clear" onClick={() => onChange('')}>
            Clear
          </button>
        )}
      </div>

      <div className="admin-dt-section">
        <span className="admin-dt-sub">Quick Date</span>
        <div className="admin-dt-chips">
          {presets.map(({ label: pLabel, days }) => {
            const target = offsetDateParts(days, now)
            const active = selectedYear === target.year && selectedMonth === target.month && selectedDay === target.day
            return (
              <button
                key={pLabel}
                type="button"
                className={`admin-dt-chip${active ? ' active' : ''}`}
                onClick={() => commit({ year: target.year, month: target.month, day: target.day })}
              >
                {pLabel}
              </button>
            )
          })}
        </div>
      </div>

      <div className="admin-dt-date-grid">
        <label className="admin-dt-field">
          <span>Day</span>
          <select
            aria-label={`${label} Day`}
            value={selectedDay}
            onChange={(e) => commit({ day: e.target.value ? Number(e.target.value) : '' })}
          >
            <option value="">DD</option>
            {Array.from({ length: maxDays }, (_, idx) => idx + 1).map((d) => (
              <option key={d} value={d}>{String(d).padStart(2, '0')}</option>
            ))}
          </select>
        </label>

        <label className="admin-dt-field">
          <span>Month</span>
          <select
            aria-label={`${label} Month`}
            value={selectedMonth}
            onChange={(e) => commit({ month: e.target.value ? Number(e.target.value) : '' })}
          >
            <option value="">Month</option>
            {MONTH_OPTIONS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </label>

        <label className="admin-dt-field">
          <span>Year</span>
          <select
            aria-label={`${label} Year`}
            value={selectedYear}
            onChange={(e) => commit({ year: e.target.value ? Number(e.target.value) : '' })}
          >
            <option value="">YYYY</option>
            {years.map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="admin-dt-section">
        <span className="admin-dt-sub">Time (30-min intervals)</span>
        <div className="admin-dt-chips">
          {QUICK_TIME_SLOTS.map((slot) => (
            <button
              key={slot}
              type="button"
              className={`admin-dt-chip${selectedTime === slot ? ' active' : ''}`}
              onClick={() => commit({ time: slot })}
            >
              {formatSlot12h(slot)}
            </button>
          ))}
        </div>
        <select
          aria-label={`${label} Time Slot`}
          className="admin-dt-time-select"
          value={selectedTime}
          onChange={(e) => commit({ time: e.target.value })}
        >
          <option value="">Select any 30-min time slot…</option>
          {timeOptions.map((slot) => (
            <option key={slot.value} value={slot.value}>{slot.label}</option>
          ))}
        </select>
      </div>

      {preview ? (
        <div className="admin-dt-summary" role="status">
          <strong>Selected:</strong> <span>{preview}</span>
        </div>
      ) : (
        <div className="admin-dt-empty-note">
          {optional ? 'No end date set (stays active until removed).' : 'Pick a date and a 30-minute time slot above.'}
        </div>
      )}

      {helperText && <small className="admin-dt-helper">{helperText}</small>}
    </div>
  )
}
