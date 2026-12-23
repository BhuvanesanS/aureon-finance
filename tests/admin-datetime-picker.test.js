import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  HALF_HOUR_SLOTS,
  QUICK_TIME_SLOTS,
  buildLocalDateTime,
  formatLocalDateTimePreview,
  formatSlot12h,
  getEligibleDaysForMonth,
  getEligibleMonthsForYear,
  getEligibleTimeSlotsForDate,
  getEligibleYears,
  offsetDateParts,
  parseLocalDateTime,
} from '../src/adminDateTimeUtils.js'

test('HALF_HOUR_SLOTS provides 48 30-minute slots with clean 12-hour labels', () => {
  assert.equal(HALF_HOUR_SLOTS.length, 48)
  assert.deepEqual(HALF_HOUR_SLOTS[0], { value: '00:00', label: '12:00 AM' })
  assert.deepEqual(HALF_HOUR_SLOTS[1], { value: '00:30', label: '12:30 AM' })
  assert.deepEqual(HALF_HOUR_SLOTS[39], { value: '19:30', label: '07:30 PM' })
  assert.deepEqual(HALF_HOUR_SLOTS[47], { value: '23:30', label: '11:30 PM' })
  assert.ok(QUICK_TIME_SLOTS.every((slot) => HALF_HOUR_SLOTS.some((s) => s.value === slot)))
  assert.equal(formatSlot12h('12:00'), '12:00 PM')
})

test('parseLocalDateTime, buildLocalDateTime, and offsetDateParts handle month-end and leap years', () => {
  assert.deepEqual(parseLocalDateTime('2026-12-24T19:30'), {
    year: 2026,
    month: 12,
    day: 24,
    time: '19:30',
  })
  assert.equal(parseLocalDateTime(''), null)
  assert.equal(buildLocalDateTime({ year: 2027, month: 2, day: 31, time: '19:30' }), '2027-02-28T19:30')
  assert.equal(buildLocalDateTime({ year: 2028, month: 2, day: 31, time: '19:30' }), '2028-02-29T19:30')
  assert.deepEqual(offsetDateParts(1, new Date(2026, 11, 31)), { year: 2027, month: 1, day: 1 })
  assert.match(formatLocalDateTimePreview('2026-12-24T19:30'), /07:30 PM/)
})

test('eligible years, months, days, and time slots exclude past dates and past times', () => {
  const ref = new Date(2026, 11, 23, 19, 15) // 23 Dec 2026, 07:15 PM
  assert.deepEqual(getEligibleYears(ref, 2), [2026, 2027, 2028])
  assert.deepEqual(
    getEligibleMonthsForYear(2026, ref).map((m) => m.value),
    [12],
  )
  assert.equal(getEligibleMonthsForYear(2027, ref).length, 12)
  assert.deepEqual(
    getEligibleDaysForMonth(12, 2026, ref),
    [23, 24, 25, 26, 27, 28, 29, 30, 31],
  )
  assert.equal(getEligibleDaysForMonth(1, 2027, ref)[0], 1)

  const todaySlots = getEligibleTimeSlotsForDate({ year: 2026, month: 12, day: 23 }, ref)
  assert.equal(todaySlots[0].value, '19:30')
  assert.equal(todaySlots.some((s) => s.value === '19:00'), false)
  assert.equal(getEligibleTimeSlotsForDate({ year: 2026, month: 12, day: 24 }, ref).length, 48)
})

test('AdminDashboard replaces native datetime-local inputs with AdminDateTimePicker', async () => {
  const dashSrc = await readFile(new URL('../src/AdminDashboard.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(dashSrc, /type="datetime-local"/)
  assert.match(dashSrc, /<AdminDateTimePicker/)
})
