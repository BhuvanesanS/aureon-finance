import { useEffect, useState } from 'react'
import { FaFileExcel, FaWhatsapp } from 'react-icons/fa6'
import ContentEditors from './ContentEditors'
import { downloadAdminExcel } from './downloadExcel'
import { buildWhatsAppInviteUrl } from './whatsappInvite'

async function request(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  })
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status}).`)
  return data
}

export default function ContentManager({ section = 'Content', onPublished }) {
  const [content, setContent] = useState(null)
  const [notice, setNotice] = useState({ type: '', text: '' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    request('/api/admin/content')
      .then(result => {
        if (active) {
          setContent(result)
          setNotice({ type: '', text: '' })
        }
      })
      .catch(e => { if (active) setNotice({ type: 'error', text: e.message }) })
    return () => { active = false }
  }, [section])

  const field = (key, value) => setContent(c => ({ ...c, [key]: value }))

  async function save(e) {
    e.preventDefault()
    setBusy(true)
    setNotice({ type: '', text: '' })
    const groups = {
      'Branding & Logo': ['brand'],
      'Hero Section': ['hero'],
      'About & Founder': ['about'],
      'Key Numbers': ['stats'],
      'Roadmap & Stages': ['stages', 'promises'],
      'Four Pillars': ['pillars'],
      'Page Headings': ['sections'],
      'Courses': ['courses'],
      'Testimonials': ['testimonials'],
      'Media Library': ['gallery'],
      'Popups & Banners': ['popupEnabled', 'popupDelay', 'popupTitle', 'popupText', 'videoUrl'],
      'Community Banner': ['community'],
      'FAQs': ['faqs'],
      'Contact': ['contact'],
      'Footer & Legal': ['footer', 'policies'],
      'Social Links': ['socialLinks', 'registrationLabel', 'communityLabel'],
      'Links': ['socialLinks', 'registrationLabel', 'communityLabel'],
      'Content': ['popupEnabled', 'popupDelay', 'popupTitle', 'popupText', 'videoUrl', 'gallery', 'testimonials', 'policies', 'brand', 'hero', 'about', 'stats', 'stages', 'pillars', 'promises', 'community', 'footer', 'sections']
    }
    const targetKeys = groups[section] || [section.toLowerCase()]
    const payload = Object.fromEntries(targetKeys.filter(k => content[k] !== undefined).map(k => [k, content[k]]))
    if (payload.courses) {
      payload.courses = payload.courses.map(c => ({
        ...c,
        modules: (c.modules || []).map(([t, d, items]) => [t, d, (items || []).filter(x => x && x.trim())])
      }))
    }
    try {
      const result = await request('/api/admin/content', { method: 'PUT', body: JSON.stringify(payload) })
      setContent(result)
      setNotice({ type: 'success', text: 'Published successfully! The website refreshes within seconds.' })
      onPublished?.()
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  const sectionMeta = {
    'Branding & Logo': { title: 'Website Branding & Logo', note: 'Manage official brand name, tagline, logo image, favicon, and header CTA button.' },
    'Hero Section': { title: 'Hero Banner & Visuals', note: 'Customize the homepage hero banner headline, description, action buttons, and hero images.' },
    'About & Founder': { title: 'Founder Profile & About Details', note: 'Edit Mubarak Ahmad’s background story, portrait images, quote, vision, mission, and engineering career.' },
    'Key Numbers': { title: 'Key Statistics & Metrics', note: 'Manage the statistics counters (e.g. 5+ Years Market Education) displayed across the website.' },
    'Roadmap & Stages': { title: 'Market DNA Learning Stages', note: 'Customize the 5 structured learning stages and feature promises.' },
    'Four Pillars': { title: 'The Four Pillars of Trading', note: 'Upload or delete images for Plan, Protect, Control, and Review (replaces the + icon), or edit pillar cards.' },
    'Page Headings': { title: 'Page Headings & Section Copy', note: 'Edit section headings, kickers, subtitles, and CTA button labels across the Home and About pages.' },
    'Courses': { title: 'Course Outlines & Curriculum', note: 'Update course cards, syllabus modules, topics, descriptions, and learning focuses.' },
    'Testimonials': { title: 'Student Reviews & Ratings', note: 'Add, edit, reorder or remove student reviews and clarity star ratings displayed across the website.' },
    'Media Library': { title: 'Image & Media Repository', note: 'Upload images from your device (saved immediately to cloud storage), copy asset URLs, and manage event gallery photos.' },
    'Popups & Banners': { title: 'Welcome Popup & Video Insights', note: 'Control the registration popup delay, headline, and free insight YouTube video.' },
    'Community Banner': { title: 'Community Banner & Telegram Callout', note: 'Customize the homepage community callout and invite visitors to the 5% Club.' },
    'FAQs': { title: 'Frequently Asked Questions', note: 'Manage questions and answers. Categories automatically appear in the FAQ filter.' },
    'Contact': { title: 'Contact Information & Office Location', note: 'Update phone number, email, official website, and address.' },
    'Footer & Legal': { title: 'Footer Details & Policy Pages', note: 'Customize footer descriptions, risk disclaimer notices, copyright, and legal policy pages.' },
    'Social Links': { title: 'Social Profiles & Button Labels', note: 'Update social media profile links and default button labels.' },
    'Links': { title: 'Social Links & Buttons', note: 'Manage social channels and action button labels.' },
    'Content': { title: 'Website & Popups', note: 'Manage website text, images, and content.' }
  }

  const meta = sectionMeta[section] || { title: section, note: 'Manage content displayed on the website.' }

  if (!content) return <p role="status" className={notice.type === 'error' ? 'admin-notice error' : undefined}>{notice.text || 'Loading content…'}</p>

  return (
    <form className="admin-panel admin-form" onSubmit={save}>
      <div className="admin-panel-head">
        <div>
          <p className="eyebrow">CMS & CONTENT CONTROL</p>
          <h2>{meta.title}</h2>
        </div>
      </div>
      <p className="admin-muted">{meta.note}</p>

      <ContentEditors section={section} content={content} field={field} />

      <div className="admin-form-actions" style={{ marginTop: '24px' }}>
        <button className="admin-primary" disabled={busy}>
          {busy ? 'Publishing…' : section === 'Media Library' ? 'Publish Gallery Changes' : 'Publish Changes to Website'}
        </button>
      </div>
      {notice.text && <p className={`admin-notice ${notice.type}`} role="status">{notice.text}</p>}
    </form>
  )
}

export function EnquiryManager({ bookings, totalClients = bookings.length, whatsappUrl = '', refresh }) {
  const [notice, setNotice] = useState({ type: '', text: '' })
  const [busy, setBusy] = useState('')
  const [exportingScope, setExportingScope] = useState('')

  async function handleExport(scope) {
    if (exportingScope) return
    setExportingScope(scope)
    setNotice({ type: '', text: '' })
    try {
      const { filename, count } = await downloadAdminExcel(scope)
      const countText = count !== null ? ` (${count} ${count === 1 ? 'record' : 'records'})` : ''
      setNotice({ type: 'success', text: `Excel downloaded: ${filename}${countText}.` })
    } catch (e) {
      setNotice({ type: 'error', text: e.message })
    } finally {
      setExportingScope('')
    }
  }

  async function update(id, status) {
    setBusy(id)
    setNotice({ type: '', text: '' })
    try {
      await request(`/api/admin/bookings/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
      await refresh()
      setNotice({ type: 'success', text: 'Enquiry status saved.' })
    } catch (e) {
      setNotice({ type: 'error', text: e.message })
    } finally {
      setBusy('')
    }
  }

  return (
    <section className="admin-panel">
      <div className="admin-panel-head">
        <div>
          <p className="eyebrow">CUSTOMER ENQUIRIES</p>
          <h2>Course & webinar enquiries</h2>
        </div>
        <div className="admin-panel-head-actions">
          <span className="admin-count">{bookings.length}</span>
          <button
            type="button"
            className="admin-primary admin-export-btn"
            disabled={Boolean(exportingScope) || bookings.length === 0}
            title={bookings.length === 0 ? 'No enquiries to export yet' : 'Download all enquiries as Excel (.xlsx)'}
            onClick={() => handleExport('enquiries')}
          >
            <FaFileExcel aria-hidden="true" />
            {exportingScope === 'enquiries' ? 'Exporting…' : 'Download Excel (.xlsx)'}
          </button>
          {totalClients > bookings.length && (
            <button
              type="button"
              className="admin-secondary admin-export-btn"
              disabled={Boolean(exportingScope)}
              onClick={() => handleExport('clients')}
            >
              <FaFileExcel aria-hidden="true" />
              {exportingScope === 'clients' ? 'Exporting…' : 'All Clients (.xlsx)'}
            </button>
          )}
        </div>
      </div>
      {notice.text && <p className={`admin-notice ${notice.type}`} role="status">{notice.text}</p>}
      {!bookings.length ? (
        <div className="admin-empty">
          <strong>No enquiries yet</strong>
          <span>When visitors request course guidance or register for upcoming webinars, their details appear here.</span>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table>
            <thead>
              <tr>
                <th>Reference / Name</th>
                <th>Contact</th>
                  <th>Course / Message</th>
                  <th>Status</th>
                  <th>WhatsApp</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map(b => {
                  const waInvite = buildWhatsAppInviteUrl({
                    phone: b.phone,
                    name: b.fullName,
                    contextLabel: b.kind === 'webinar-interest' ? 'upcoming Mubsa webinars' : b.course,
                    groupUrl: whatsappUrl,
                  })
                  return (
                  <tr key={b.id}>
                    <td>
                      {b.reference}<br />
                      <strong>{b.fullName}</strong>
                    </td>
                    <td>
                      {b.email}<br />
                      {b.phone}
                    </td>
                    <td>
                      {b.kind === 'webinar-interest' ? 'Next webinar updates' : b.course}
                      {b.city && <p>{b.city}{b.profession && <> · {b.profession}</>}</p>}
                      <p style={{ whiteSpace: 'pre-wrap', maxWidth: 400 }}>{b.message}</p>
                    </td>
                    <td>
                      <select
                        aria-label={`Status for ${b.fullName}`}
                        value={b.status}
                        disabled={busy === b.id}
                        onChange={e => update(b.id, e.target.value)}
                      >
                        {['requested', 'contacted', 'closed'].map(s => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {waInvite ? (
                        <a
                          href={waInvite}
                          target="_blank"
                          rel="noreferrer"
                          className="admin-wa-btn"
                          title={whatsappUrl ? 'Open WhatsApp with community group invite link' : 'Open WhatsApp chat'}
                        >
                          <FaWhatsapp aria-hidden="true" /> Send Invite
                        </a>
                      ) : (
                        <span>—</span>
                      )}
                    </td>
                  </tr>
                  )
                })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
