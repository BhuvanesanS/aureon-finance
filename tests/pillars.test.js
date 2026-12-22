import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { validateContent } from '../server/content.js'

test('validateContent accepts Four Pillars with uploaded/HTTPS images, allows clearing images, and rejects unsafe paths', () => {
  const valid = validateContent({
    popupTitle: 'Join Market DNA',
    pillars: [
      { number: 'PILLAR 01', title: 'Plan', text: 'Define your entry and exit.', image: '/api/media/plan-icon.png' },
      { number: 'PILLAR 02', title: 'Protect', text: 'Preserve capital.', image: '' },
      { number: 'PILLAR 03', title: 'Control', text: 'Stay disciplined.', image: 'https://cdn.example.test/control.webp' },
      { number: 'PILLAR 04', title: 'Review', text: 'Record and learn.', image: '/client-founder.jpg' }
    ]
  })
  assert.equal(valid.pillars.length, 4)
  assert.equal(valid.pillars[0].image, '/api/media/plan-icon.png')
  assert.equal(valid.pillars[1].image, '')

  assert.throws(
    () => validateContent({
      popupTitle: 'Join Market DNA',
      pillars: [{ number: 'PILLAR 01', title: 'Plan', text: 'Test', image: '../secret.png' }]
    }),
    /Pillar image must be a valid HTTPS URL or local image path/
  )
})

test('MubsaExperience and AdminDashboard wire Four Pillars image upload, render, and removal', async () => {
  const [expSrc, editorsSrc, dashSrc] = await Promise.all([
    readFile(new URL('../src/MubsaExperience.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/ContentEditors.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/AdminDashboard.jsx', import.meta.url), 'utf8')
  ])

  assert.match(expSrc, /content\?\.pillars\?\.length \? content\.pillars : defaults\.pillars/)
  assert.match(expSrc, /image \? <img src=\{image\} alt=\{title\}/)
  assert.match(editorsSrc, /section === 'Four Pillars'/)
  assert.match(editorsSrc, /update\('pillars', index, 'image', val\)/)
  assert.match(dashSrc, /id: 'Four Pillars'/)
})
