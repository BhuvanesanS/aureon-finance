import test from 'node:test'
import assert from 'node:assert/strict'
import { validateContent } from '../server/content.js'
import { buildWhatsAppInviteUrl, normalizeWhatsAppDigits } from '../src/whatsappInvite.js'

test('validateContent persists custom Page Headings & section copy', () => {
  const result = validateContent({
    popupTitle: 'Join Market DNA',
    sections: {
      introTitle: 'Master Market Structure Step by Step',
      pillarsTitle: 'Plan, Protect, Control & Review',
      curriculumTitle: 'Structured Trading Programmes',
    },
  })
  assert.equal(result.sections.introTitle, 'Master Market Structure Step by Step')
  assert.equal(result.sections.pillarsTitle, 'Plan, Protect, Control & Review')
  assert.equal(result.sections.curriculumTitle, 'Structured Trading Programmes')
  assert.ok(result.sections.purposeTitle.length > 0)
})

test('buildWhatsAppInviteUrl formats Indian/international numbers and embeds community group link', () => {
  assert.equal(normalizeWhatsAppDigits('98765-43210'), '919876543210')
  assert.equal(normalizeWhatsAppDigits('+971 50 123 4567'), '971501234567')

  const url = buildWhatsAppInviteUrl({
    phone: '9876543210',
    name: 'Arun',
    contextLabel: 'Market DNA Live',
    groupUrl: 'https://chat.whatsapp.com/ABC123',
  })
  assert.ok(url.startsWith('https://wa.me/919876543210?text='))
  const decoded = decodeURIComponent(url.split('?text=')[1])
  assert.match(decoded, /Hello Arun,/)
  assert.match(decoded, /Market DNA Live/)
  assert.match(decoded, /https:\/\/chat\.whatsapp\.com\/ABC123/)
  assert.equal(buildWhatsAppInviteUrl({ phone: '123', name: 'Test' }), '')
})
