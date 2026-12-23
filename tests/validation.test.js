import test from 'node:test'
import assert from 'node:assert/strict'
import { isValidEmail, isValidMobileNumber, validateContactFields } from '../src/formValidation.js'

test('isValidEmail accepts standard emails and rejects malformed ones', () => {
  assert.equal(isValidEmail('control@mubsafi.com'), true)
  assert.equal(isValidEmail('student.name+1@sub.domain.in'), true)
  assert.equal(isValidEmail('bad-email'), false)
  assert.equal(isValidEmail('a@b.c'), false)
  assert.equal(isValidEmail('a..b@gmail.com'), false)
  assert.equal(isValidEmail('user@domain'), false)
  assert.equal(isValidEmail('user name@gmail.com'), false)
})

test('isValidMobileNumber enforces 10-digit Indian (6-9) and valid international numbers', () => {
  assert.equal(isValidMobileNumber('9876543210'), true)
  assert.equal(isValidMobileNumber('+91 98765 43210'), true)
  assert.equal(isValidMobileNumber('+971 50 123 4567'), true)
  assert.equal(isValidMobileNumber('1234567890'), false)
  assert.equal(isValidMobileNumber('+91 1234567890'), false)
  assert.equal(isValidMobileNumber('0000000000'), false)
  assert.equal(isValidMobileNumber('1234567'), false)
  assert.equal(isValidMobileNumber('abc9876543210'), false)
})

test('validateContactFields returns clear inline errors for invalid name, email, or phone', () => {
  const invalid = validateContactFields({ name: 'A', email: 'a@b.c', phone: '1234567890' })
  assert.ok(invalid.fullName)
  assert.ok(invalid.email)
  assert.ok(invalid.phone)

  const valid = validateContactFields({ name: 'Arun Kumar', email: 'arun@mubsafi.com', phone: '+91 98765 43210' })
  assert.deepEqual(valid, {})
})
