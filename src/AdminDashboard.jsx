import { useCallback, useEffect, useMemo, useState } from 'react'
import { FaFileExcel, FaWhatsapp } from 'react-icons/fa6'
import './admin.css'
import AdminDateTimePicker from './AdminDateTimePicker'
import ContentManager, { EnquiryManager } from './ContentManager'
import EmailCampaignPanel from './EmailCampaignPanel'
import { downloadAdminExcel } from './downloadExcel'
import { buildWhatsAppInviteUrl } from './whatsappInvite'

const emptyWebinar = () => ({ title: '', description: '', startsAt: '', durationMinutes: 60, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata', speaker: 'Instructor name', status: 'published', joinUrl: '', registrationUrl: '', ctaLabel: '', createZoom: false })
const formatDate = (value, zone = 'Asia/Kolkata') => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone })
const toLocalDateTimeInput = (value) => { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }

async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } })
  const payload = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload.message || `Request failed (${response.status}).`)
  return payload
}

const TABS = [
  { id: 'Overview', label: 'Overview' },
  { id: 'Branding & Logo', label: 'Branding & Logo' },
  { id: 'Hero Section', label: 'Hero Banner' },
  { id: 'About & Founder', label: 'Founder & About' },
  { id: 'Key Numbers', label: 'Key Stats' },
  { id: 'Roadmap & Stages', label: 'DNA Stages' },
  { id: 'Four Pillars', label: 'Four Pillars' },
  { id: 'Page Headings', label: 'Page Headings' },
  { id: 'Courses', label: 'Courses' },
  { id: 'Testimonials', label: 'Testimonials' },
  { id: 'Media Library', label: 'Media Library' },
  { id: 'Popups & Banners', label: 'Popups & Banners' },
  { id: 'Community Banner', label: 'Community Callout' },
  { id: 'FAQs', label: 'FAQs' },
  { id: 'Contact', label: 'Contact' },
  { id: 'Footer & Legal', label: 'Footer & Legal' },
  { id: 'Social Links', label: 'Social Links' },
  { id: 'Webinars', label: 'Seminars & Webinars' },
  { id: 'Spotlights', label: 'Spotlights' },
  { id: 'Registrations', label: 'Registrations' },
  { id: 'Enquiries', label: 'Enquiries' },
  { id: 'Send Mail', label: 'Send Mail' },
  { id: 'Settings', label: 'API & Links' },
]

export default function AdminDashboard() {
  const [authenticated, setAuthenticated] = useState(false)
  const [checking, setChecking] = useState(true)
  const [credentials, setCredentials] = useState({ email: '', password: '' })
  const [data, setData] = useState({ settings: { telegramUrl: '', whatsappUrl: '' }, webinars: [], spotlights: [], registrations: [], bookings: [] })
  const [tab, setTab] = useState('Overview')
  const [webinar, setWebinar] = useState(emptyWebinar)
  const [editingId, setEditingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [exportingScope, setExportingScope] = useState('')
  const [notice, setNotice] = useState({ type: '', text: '' })
  const [now, setNow] = useState(() => Date.now())

  const upcomingWebinars = useMemo(
    () =>
      data.webinars
        .filter((item) => item.status === 'published' && Date.parse(item.startsAt) > now)
        .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
    [data.webinars, now]
  )
  const upcoming = upcomingWebinars.length
  const nextUpcomingWebinar = upcomingWebinars[0] || null

  const brandLogo = data.settings?.content?.brand?.logo || '/mubsa-logo.jpg'
  const brandName = data.settings?.content?.brand?.name || 'Mubsa Fin Institute'
  const brandFavicon = data.settings?.content?.brand?.favicon || '/favicon.svg'

  useEffect(() => {
    const cleanPath = brandFavicon.split('?')[0].toLowerCase()
    const iconType = cleanPath.endsWith('.svg')
      ? 'image/svg+xml'
      : cleanPath.endsWith('.png')
        ? 'image/png'
        : cleanPath.endsWith('.ico')
          ? 'image/x-icon'
          : cleanPath.endsWith('.webp')
            ? 'image/webp'
            : cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')
              ? 'image/jpeg'
              : ''
    let link = document.querySelector('link[rel="icon"][data-dynamic-favicon]') || document.querySelector('link[rel="icon"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.setAttribute('data-dynamic-favicon', 'true')
    if (iconType) link.type = iconType
    else link.removeAttribute('type')
    link.href = brandFavicon
  }, [brandFavicon])

  const selectTab = (nextTab) => {
    setTab(nextTab)
    setNotice({ type: '', text: '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const loadDashboard = useCallback(async () => {
    const result = await api('/api/admin/dashboard')
    setData(result)
    setNow(Date.now())
    setAuthenticated(true)
  }, [])

  useEffect(() => {
    let active = true
    api('/api/admin/dashboard')
      .then((result) => {
        if (!active) return
        setData(result)
        setNow(Date.now())
        setAuthenticated(true)
      })
      .catch(() => { if (active) setAuthenticated(false) })
      .finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!authenticated) return undefined
    const refreshLive = () => {
      if (document.hidden) return
      setNow(Date.now())
      loadDashboard().catch(() => {})
    }
    const timer = setInterval(refreshLive, 30000)
    document.addEventListener('visibilitychange', refreshLive)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshLive)
    }
  }, [authenticated, loadDashboard])

  const login = async (event) => {
    event.preventDefault()
    setBusy(true)
    setNotice({ type: '', text: '' })
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify(credentials) })
      setCredentials({ email: '', password: '' })
      await loadDashboard()
      setNotice({ type: 'success', text: 'Signed in securely. Admin session will expire after 8 hours.' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    try {
      await api('/api/admin/logout', { method: 'POST' })
    } finally {
      setAuthenticated(false)
      setData({ settings: { telegramUrl: '', whatsappUrl: '' }, webinars: [], spotlights: [], registrations: [], bookings: [] })
    }
  }

  const saveWebinar = async (event) => {
    event.preventDefault()
    setBusy(true)
    setNotice({ type: '', text: '' })
    try {
      const parsedDate = new Date(webinar.startsAt)
      if (!webinar.startsAt || Number.isNaN(parsedDate.getTime())) {
        throw new Error('Choose a valid seminar date and time.')
      }
      const payload = { ...webinar, startsAt: parsedDate.toISOString() }
      const result = await api(editingId ? `/api/admin/webinars/${editingId}` : '/api/admin/webinars', { method: editingId ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      setWebinar(emptyWebinar())
      setEditingId('')
      await loadDashboard()
      setNotice({ type: 'success', text: editingId ? 'Webinar updated.' : `Webinar saved. ${result.webinar.zoomMeetingId ? 'Zoom meeting created and link saved.' : 'Registration is ready.'}` })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  const editWebinar = (item) => {
    setEditingId(item.id)
    setWebinar({
      title: item.title,
      description: item.description,
      startsAt: toLocalDateTimeInput(item.startsAt),
      durationMinutes: item.durationMinutes,
      timeZone: item.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
      speaker: item.speaker || '',
      status: item.status,
      joinUrl: item.joinUrl || '',
      registrationUrl: item.registrationUrl || '',
      ctaLabel: item.ctaLabel || '',
      createZoom: false
    })
    selectTab('Webinars')
  }

  const removeWebinar = async (item) => {
    if (!window.confirm(`Delete “${item.title}” from the site? This does not delete the Zoom meeting.`)) return
    try {
      await api(`/api/admin/webinars/${item.id}`, { method: 'DELETE' })
      await loadDashboard()
      setNotice({ type: 'success', text: 'Webinar removed from the site.' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    }
  }

  const saveSettings = async (event) => {
    event.preventDefault()
    setBusy(true)
    setNotice({ type: '', text: '' })
    try {
      await api('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ telegramUrl: data.settings.telegramUrl, whatsappUrl: data.settings.whatsappUrl }) })
      await loadDashboard()
      setNotice({ type: 'success', text: 'Public links updated across website and communication channels.' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  const exportExcel = async (scope) => {
    if (exportingScope) return
    setExportingScope(scope)
    setNotice({ type: '', text: '' })
    try {
      const { filename, count } = await downloadAdminExcel(scope)
      const countText = count !== null ? ` (${count} ${count === 1 ? 'record' : 'records'})` : ''
      setNotice({ type: 'success', text: `Excel downloaded: ${filename}${countText}.` })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setExportingScope('')
    }
  }

  const totalClientRecords = data.registrations.length + data.bookings.length

  if (checking) return <div className="admin-loading" role="status">Checking admin session…</div>

  if (!authenticated) {
    return (
      <main className="admin-shell admin-login-shell">
        <a className="admin-brand" href="/">
          <img className="admin-brand-logo" src={brandLogo} alt={brandName} />
        </a>
        <section className="admin-login-card">
          <p className="eyebrow">PRIVATE ADMIN SPACE</p>
          <h1>Welcome <em>back.</em></h1>
          <p className="admin-muted">Sign in to manage all website details, images, webinars, courses, and customer enquiries.</p>
          <form onSubmit={login}>
            <label>
              Admin email
              <input type="email" autoComplete="username" required value={credentials.email} onChange={(event) => setCredentials({ ...credentials, email: event.target.value })} />
            </label>
            <label>
              Password
              <input type="password" autoComplete="current-password" required value={credentials.password} onChange={(event) => setCredentials({ ...credentials, password: event.target.value })} />
            </label>
            <button className="admin-primary" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            {notice.text && <p className={`admin-notice ${notice.type}`} role="status">{notice.text}</p>}
          </form>
          <a className="back-site" href="/">← Back to website</a>
        </section>
      </main>
    )
  }

  return (
    <main className="admin-shell">
      <header className="admin-topbar">
        <a className="admin-brand" href="/">
          <img className="admin-brand-logo" src={brandLogo} alt={brandName} />
        </a>
        <div>
          <span className="admin-session-state"><i /> Live sync active</span>
          <button type="button" className="admin-logout" onClick={() => loadDashboard().catch(() => {})}>Refresh</button>
          <button type="button" className="admin-logout" onClick={logout}>Sign out</button>
        </div>
      </header>

      <div className="admin-content">
        <section className="admin-heading">
          <div>
            <p className="eyebrow">COMPLETE WEBSITE MANAGEMENT & CMS</p>
            <h1>Admin <em>workspace.</em></h1>
            <p className="admin-muted">Full administrative control: customize all website details, headlines, logos, hero banners, images, courses, and student reviews.</p>
          </div>
          <div className="admin-heading-actions">
            <button
              type="button"
              className="admin-export-hero-btn"
              disabled={Boolean(exportingScope) || totalClientRecords === 0}
              title={totalClientRecords === 0 ? 'No registered clients to export yet' : 'Download all webinar registrations and enquiries as Excel (.xlsx)'}
              onClick={() => exportExcel('clients')}
            >
              <FaFileExcel aria-hidden="true" />
              {exportingScope === 'clients' ? 'Exporting Excel…' : `Download All Clients (${totalClientRecords})`}
            </button>
            <a className="admin-view-site" href="/" target="_blank" rel="noreferrer">View live site ↗</a>
          </div>
        </section>

        {notice.text && <p className={`admin-notice ${notice.type}`} role="status">{notice.text}</p>}

        <nav className="admin-tabs" aria-label="Admin sections">
          {TABS.map(({ id, label }) => (
            <button
              type="button"
              key={id}
              className={tab === id ? 'active' : ''}
              onClick={() => selectTab(id)}
            >
              {label}
              {id === 'Registrations' && <b>{data.registrations.length}</b>}
              {id === 'Enquiries' && <b>{data.bookings.length}</b>}
            </button>
          ))}
        </nav>

        {tab === 'Overview' && (
          <section className="admin-overview">
            <div className="admin-metrics">
              <article>
                <span>Upcoming live sessions</span>
                <strong>{upcoming}</strong>
                <small>Published webinars</small>
              </article>
              <article>
                <span>All registrations</span>
                <strong>{data.registrations.length}</strong>
                <small>Webinar sign-ups</small>
              </article>
              <article>
                <span>Course guidance requests</span>
                <strong>{data.bookings.length}</strong>
                <small>Customer enquiries</small>
              </article>
              <article>
                <span>Active spotlights</span>
                <strong>{(data.spotlights || []).length}</strong>
                <small>Homepage banner slides</small>
              </article>
            </div>

            <div className="admin-panel" style={{ marginTop: '24px' }}>
              <div className="admin-panel-head">
                <div>
                  <p className="eyebrow">CONTENT MANAGEMENT QUICK HUB</p>
                  <h2>Website Customization Shortcuts</h2>
                </div>
              </div>
              <p className="admin-muted">Click any section below to update texts, images, and settings on the live website:</p>

              <div className="admin-quick-grid">
                {[
                  ['Branding & Logo', '🏷️', 'Branding & Logo', 'Change website title, short name, descriptor, upload logo image & browser favicon.'],
                  ['Hero Section', '🚀', 'Hero Banner & Images', 'Customize homepage headline, subtitle, buttons, hero illustration & workshop photos.'],
                  ['About & Founder', '👤', 'Founder & About Details', 'Update Mubarak Ahmad’s biography, portrait photos, vision, mission & engineering story.'],
                  ['Media Library', '🖼️', 'Media & Image Library', 'Upload new photos from your device, copy URLs, and manage event gallery images.'],
                  ['Courses', '📚', 'Courses & Curriculum', 'Edit course modules, syllabus topics, descriptions, and learning focuses.'],
                  ['Key Numbers', '📊', 'Key Stats & Metrics', 'Customize statistics counters (e.g. 5+ Years Market Education, 100+ Webinars).'],
                  ['Roadmap & Stages', '🛤️', 'Market DNA Stages', 'Configure the 5 learning roadmap steps (Learn, Analyse, Plan, Practice, Progress).'],
                  ['Four Pillars', '🏛️', 'Four Pillars of Trading', 'Upload or remove images (replacing the + icon) and edit Plan, Protect, Control, and Review cards.'],
                  ['Page Headings', '📝', 'Page Headings & Copy', 'Edit section headings, subtitles, intro paragraphs, and CTA labels across the website.'],
                  ['Testimonials', '⭐', 'Student Reviews', 'Manage learner testimonials, feedback quotes, and 5-star ratings.'],
                  ['Popups & Banners', '🔔', 'Popups & Banners', 'Configure welcome registration modal, popup delay, and YouTube insight video.'],
                  ['Contact', '📞', 'Contact & Location', 'Edit office location, email, phone numbers, and official website URL.'],
                  ['Footer & Legal', '⚖️', 'Footer & Policy Pages', 'Customize footer disclaimers, copyright notice, and legal policy pages.'],
                  ['Webinars', '📅', 'Webinar Management', 'Create and schedule upcoming seminars with Zoom integration.'],
                  ['Send Mail', '✉️', 'Send Mail & Invites', 'Pick any seminar or audience and send invites/reminders once to all unique emails.'],
                ].map(([targetTab, icon, title, desc]) => (
                  <button type="button" className="admin-quick-card" key={targetTab} onClick={() => selectTab(targetTab)}>
                    <div className="admin-quick-icon" aria-hidden="true">{icon}</div>
                    <h3>{title}</h3>
                    <p>{desc}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="admin-panel" style={{ marginTop: '24px' }}>
              <div className="admin-panel-head">
                <div>
                  <p className="eyebrow">NEXT EVENT</p>
                  <h2>Upcoming Public Webinar</h2>
                </div>
                <button type="button" className="admin-secondary" onClick={() => { setWebinar(emptyWebinar()); setEditingId(''); selectTab('Webinars') }}>
                  Create webinar
                </button>
              </div>
              {nextUpcomingWebinar ? (
                <WebinarSummary
                  webinar={nextUpcomingWebinar}
                  onEdit={editWebinar}
                />
              ) : (
                <div className="admin-empty">
                  <strong>No upcoming webinar scheduled</strong>
                  <span>Create a webinar to publish it in the top announcement and registration popup.</span>
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'Webinars' && (
          <section className="admin-webinar-layout">
            <form className="admin-panel admin-form" onSubmit={saveWebinar}>
              <div className="admin-panel-head">
                <div>
                  <p className="eyebrow">{editingId ? 'EDIT EVENT' : 'NEW EVENT'}</p>
                  <h2>{editingId ? 'Update webinar' : 'Create webinar'}</h2>
                </div>
              </div>
              <label>
                Seminar / webinar title
                <input required minLength="3" maxLength="180" value={webinar.title} onChange={(event) => setWebinar({ ...webinar, title: event.target.value })} placeholder="e.g. Understanding market cycles" />
              </label>
              <label>
                Short description
                <textarea maxLength="2000" rows="3" value={webinar.description} onChange={(event) => setWebinar({ ...webinar, description: event.target.value })} placeholder="What will attendees learn?" />
              </label>
              <AdminDateTimePicker
                label="Date and time"
                required
                value={webinar.startsAt}
                onChange={(val) => setWebinar({ ...webinar, startsAt: val })}
                helperText={`Saved with time zone: ${webinar.timeZone}`}
              />
              <div className="admin-form-grid">
                <label>
                  Duration
                  <select value={webinar.durationMinutes} onChange={(event) => setWebinar({ ...webinar, durationMinutes: Number(event.target.value) })}>
                    <option value="30">30 minutes</option>
                    <option value="45">45 minutes</option>
                    <option value="60">60 minutes</option>
                    <option value="90">90 minutes</option>
                    <option value="120">120 minutes</option>
                  </select>
                </label>
                <label>
                  Instructor
                  <input value={webinar.speaker} onChange={(event) => setWebinar({ ...webinar, speaker: event.target.value })} placeholder="Instructor name" />
                </label>
                <label>
                  Publication
                  <select value={webinar.status} onChange={(event) => setWebinar({ ...webinar, status: event.target.value })}>
                    <option value="published">Publish on website</option>
                    <option value="draft">Keep as draft</option>
                  </select>
                </label>
              </div>
              <label>
                Registration button label
                <input maxLength="60" value={webinar.ctaLabel} onChange={event => setWebinar({ ...webinar, ctaLabel: event.target.value })} placeholder="Use default label from Social Links" />
              </label>
              <label>
                External registration URL (optional)
                <input type="url" maxLength="500" value={webinar.registrationUrl} onChange={event => setWebinar({ ...webinar, registrationUrl: event.target.value })} placeholder="https://your-registration-page.com" />
                <small>If set, clicking the webinar button opens this link instead of the local registration popup.</small>
              </label>
              <label>
                Zoom meeting join URL (optional)
                <input type="url" value={webinar.joinUrl} onChange={(event) => setWebinar({ ...webinar, joinUrl: event.target.value, createZoom: event.target.value ? false : webinar.createZoom })} placeholder="https://zoom.us/j/..." />
              </label>
              {!editingId && !webinar.joinUrl && (
                <label className="admin-checkbox-row">
                  <input
                    type="checkbox"
                    checked={Boolean(webinar.createZoom)}
                    onChange={(event) => setWebinar({ ...webinar, createZoom: event.target.checked })}
                  />
                  <span>Automatically create a Zoom meeting via configured Zoom Server-to-Server OAuth</span>
                </label>
              )}
              <div className="admin-form-actions">
                <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Update webinar' : 'Publish webinar'}</button>
                {editingId && <button className="admin-secondary" type="button" onClick={() => { setWebinar(emptyWebinar()); setEditingId('') }}>Cancel editing</button>}
              </div>
            </form>

            <section className="admin-panel">
              <div className="admin-panel-head">
                <div>
                  <p className="eyebrow">SCHEDULED EVENTS</p>
                  <h2>All webinars</h2>
                </div>
                <span className="admin-count">{data.webinars.length}</span>
              </div>
              <div className="admin-webinar-list">
                {data.webinars.length ? data.webinars.map((item) => (
                  <WebinarSummary key={item.id} webinar={item} onEdit={editWebinar} onDelete={removeWebinar} />
                )) : (
                  <div className="admin-empty">
                    <strong>No webinars added yet</strong>
                    <span>Use the form to publish your first live session.</span>
                  </div>
                )}
              </div>
            </section>
          </section>
        )}

        {tab === 'Spotlights' && (
          <SpotlightManager items={data.spotlights || []} refresh={loadDashboard} setNotice={setNotice} />
        )}

        {tab === 'Registrations' && (
          <section className="admin-panel">
            <div className="admin-panel-head">
              <div>
                <p className="eyebrow">ATTENDEE RECORDS</p>
                <h2>Webinar registrations</h2>
              </div>
              <div className="admin-panel-head-actions">
                <span className="admin-count">{data.registrations.length}</span>
                <button
                  type="button"
                  className="admin-primary admin-export-btn"
                  disabled={Boolean(exportingScope) || data.registrations.length === 0}
                  title={data.registrations.length === 0 ? 'No webinar registrations to export yet' : 'Download all webinar registrations as Excel (.xlsx)'}
                  onClick={() => exportExcel('registrations')}
                >
                  <FaFileExcel aria-hidden="true" />
                  {exportingScope === 'registrations' ? 'Exporting…' : 'Download Excel (.xlsx)'}
                </button>
                {data.bookings.length > 0 && (
                  <button
                    type="button"
                    className="admin-secondary admin-export-btn"
                    disabled={Boolean(exportingScope)}
                    onClick={() => exportExcel('clients')}
                  >
                    <FaFileExcel aria-hidden="true" />
                    {exportingScope === 'clients' ? 'Exporting…' : 'All Clients (.xlsx)'}
                  </button>
                )}
              </div>
            </div>
            {data.registrations.length ? (
              <div className="admin-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Attendee</th>
                      <th>Contact</th>
                      <th>Location / Role</th>
                      <th>Webinar</th>
                      <th>Confirmation</th>
                      <th>Registered</th>
                      <th>WhatsApp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.registrations.map((item) => {
                      const webinarTitle = data.webinars.find((event) => event.id === item.webinarId)?.title || 'Mubsa webinar'
                      const waInvite = buildWhatsAppInviteUrl({
                        phone: item.phone,
                        name: item.name,
                        contextLabel: webinarTitle,
                        groupUrl: data.settings?.whatsappUrl || '',
                      })
                      return (
                      <tr key={item.id}>
                        <td><strong>{item.name}</strong></td>
                        <td>{item.email}<br />{item.phone}</td>
                        <td>{item.city}<br /><span>{item.profession}</span></td>
                        <td>{data.webinars.find((event) => event.id === item.webinarId)?.title || 'Archived webinar'}</td>
                        <td>
                          <span className={`delivery-status ${item.delivery?.email || 'pending'}`}>Email: {item.delivery?.email || 'pending'}</span><br />
                          <span className={`delivery-status ${item.delivery?.whatsapp || 'pending'}`}>WhatsApp: {item.delivery?.whatsapp || 'pending'}</span>
                        </td>
                        <td>{formatDate(item.createdAt)}</td>
                        <td>
                          {waInvite ? (
                            <a
                              href={waInvite}
                              target="_blank"
                              rel="noreferrer"
                              className="admin-wa-btn"
                              title={data.settings?.whatsappUrl ? 'Open WhatsApp with community group invite link' : 'Open WhatsApp chat'}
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
            ) : (
              <div className="admin-empty">
                <strong>No registrations yet</strong>
                <span>Public webinar sign-ups will appear here.</span>
              </div>
            )}
          </section>
        )}

        {tab === 'Enquiries' && (
          <EnquiryManager
            bookings={data.bookings}
            totalClients={totalClientRecords}
            whatsappUrl={data.settings?.whatsappUrl || ''}
            refresh={loadDashboard}
          />
        )}

        {tab === 'Send Mail' && (
          <EmailCampaignPanel
            webinars={data.webinars || []}
            registrations={data.registrations || []}
            bookings={data.bookings || []}
            whatsappUrl={data.settings?.whatsappUrl || ''}
          />
        )}

        {tab === 'Settings' && (
          <section className="admin-settings-grid">
            <form className="admin-panel admin-form" onSubmit={saveSettings}>
              <div className="admin-panel-head">
                <div>
                  <p className="eyebrow">COMMUNICATION CHANNELS</p>
                  <h2>Telegram & WhatsApp</h2>
                </div>
              </div>
              <p className="admin-muted">These direct links appear in the top announcement ticker, public popup, floating social dock, and contact sections.</p>
              <label>
                Free Telegram channel link
                <input type="url" value={data.settings.telegramUrl || ''} onChange={(event) => setData({ ...data, settings: { ...data.settings, telegramUrl: event.target.value } })} placeholder="https://t.me/yourchannel" />
              </label>
              <label>
                WhatsApp direct link
                <input type="url" value={data.settings.whatsappUrl || ''} onChange={(event) => setData({ ...data, settings: { ...data.settings, whatsappUrl: event.target.value } })} placeholder="https://wa.me/91..." />
              </label>
              <div className="admin-form-actions">
                <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : 'Save public links'}</button>
                <button type="button" className="admin-secondary" onClick={() => selectTab('Social Links')}>Edit Social Links & Button Labels →</button>
              </div>
            </form>
            <aside className="admin-panel setup-note">
              <p className="eyebrow">INTEGRATION CHECKLIST</p>
              <h2>External Delivery Services</h2>
              <ul>
                <li>Zoom Server-to-Server OAuth credentials and meeting write scope</li>
                <li>Resend API key and a verified sender domain for email notifications</li>
                <li>Meta WhatsApp Cloud API access token and phone number ID</li>
                <li>An approved WhatsApp confirmation template with four body parameters</li>
              </ul>
              <p>Only backend environment variables are used for secrets. A missing service is shown as “not configured”; registrations are still safely saved.</p>
            </aside>
          </section>
        )}

        {![
          'Overview',
          'Webinars',
          'Spotlights',
          'Registrations',
          'Enquiries',
          'Send Mail',
          'Settings'
        ].includes(tab) && (
          <ContentManager key={tab} section={tab} onPublished={loadDashboard} />
        )}

        <footer className="admin-footer">
          {brandName} · Complete CMS Workspace <a href="/">Return to public website</a>
        </footer>
      </div>
    </main>
  )
}

function WebinarSummary({ webinar, onEdit, onDelete }) {
  return (
    <article className="webinar-summary">
      <div className="webinar-summary-top">
        <span className={`webinar-status ${webinar.status}`}>{webinar.status}</span>
        <time>{formatDate(webinar.startsAt, webinar.timeZone)}</time>
      </div>
      <h3>{webinar.title}</h3>
      {webinar.description && <p>{webinar.description}</p>}
      <div className="webinar-summary-meta">
        <span>{webinar.durationMinutes} min</span>
        <span>{webinar.speaker || 'Instructor to be announced'}</span>
        {webinar.zoomMeetingId && <span>Zoom connected</span>}
      </div>
      <div className="webinar-summary-actions">
        {webinar.joinUrl && <a href={webinar.joinUrl} target="_blank" rel="noreferrer">Open join link ↗</a>}
        {webinar.registrationUrl && <a href={webinar.registrationUrl} target="_blank" rel="noreferrer">Registration page ↗</a>}
        {onEdit && <button type="button" onClick={() => onEdit(webinar)}>Edit</button>}
        {onDelete && <button type="button" className="danger-link" onClick={() => onDelete(webinar)}>Delete</button>}
      </div>
    </article>
  )
}

const emptySpotlight = () => ({ type: 'promotion', title: '', description: '', ctaLabel: '', href: '', expiresAt: '', status: 'published' })
function SpotlightManager({ items, refresh, setNotice }) {
  const [form, setForm] = useState(emptySpotlight)
  const [editingId, setEditingId] = useState('')
  const [busy, setBusy] = useState(false)
  const edit = (item) => {
    setEditingId(item.id)
    setForm({ ...item, expiresAt: item.expiresAt ? toLocalDateTimeInput(item.expiresAt) : '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const reset = () => { setForm(emptySpotlight()); setEditingId('') }
  const save = async (event) => {
    event.preventDefault()
    setBusy(true)
    setNotice({ type: '', text: '' })
    try {
      const payload = { ...form, expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : '' }
      await api(editingId ? `/api/admin/spotlights/${editingId}` : '/api/admin/spotlights', { method: editingId ? 'PATCH' : 'POST', body: JSON.stringify(payload) })
      reset()
      await refresh()
      setNotice({ type: 'success', text: editingId ? 'Spotlight updated.' : 'Spotlight published to the rotating website banner.' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }
  const remove = async (item) => {
    if (!window.confirm(`Remove “${item.title}” from the public banner?`)) return
    try {
      await api(`/api/admin/spotlights/${item.id}`, { method: 'DELETE' })
      await refresh()
      setNotice({ type: 'success', text: 'Spotlight removed from the website.' })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    }
  }
  return (
    <section className="spotlight-layout">
      <form className="admin-panel admin-form" onSubmit={save}>
        <div className="admin-panel-head">
          <div>
            <p className="eyebrow">{editingId ? 'EDIT WEBSITE SLIDE' : 'NEW WEBSITE SLIDE'}</p>
            <h2>{editingId ? 'Update spotlight' : 'Create a spotlight'}</h2>
          </div>
        </div>
        <p className="admin-muted">Published promotions and collaborations rotate with upcoming webinars on the public site.</p>
        <div className="admin-form-grid">
          <label>
            Slide type
            <select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
              <option value="promotion">Promotion / advertisement</option>
              <option value="collaboration">Collaborator / partner</option>
            </select>
          </label>
          <label>
            Visibility
            <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
              <option value="published">Publish on website</option>
              <option value="draft">Keep as draft</option>
            </select>
          </label>
        </div>
        <label>
          Headline
          <input required minLength="3" maxLength="140" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. New market foundations workshop" />
        </label>
        <label>
          Short message
          <textarea required minLength="10" maxLength="500" rows="3" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What should visitors know?" />
        </label>
        <div className="admin-form-grid">
          <label>
            Button label
            <input maxLength="48" value={form.ctaLabel} onChange={(event) => setForm({ ...form, ctaLabel: event.target.value })} placeholder="Learn more" />
          </label>
          <label>
            Button destination
            <input type="text" maxLength="500" value={form.href} onChange={(event) => setForm({ ...form, href: event.target.value })} placeholder="/courses or https://example.com" />
          </label>
        </div>
        <AdminDateTimePicker
          label="Optional end date"
          optional
          value={form.expiresAt}
          onChange={(val) => setForm({ ...form, expiresAt: val })}
          defaultTime="23:30"
        />
        <div className="admin-form-actions">
          <button className="admin-primary" disabled={busy}>{busy ? 'Saving…' : editingId ? 'Save spotlight' : 'Publish spotlight'}</button>
          {editingId && <button className="admin-secondary" type="button" onClick={reset}>Cancel</button>}
        </div>
      </form>
      <section className="admin-panel">
        <div className="admin-panel-head">
          <div>
            <p className="eyebrow">ROTATING PUBLIC BANNER</p>
            <h2>Promotions & collaborators</h2>
          </div>
          <span className="admin-count">{items.length}</span>
        </div>
        <div className="admin-webinar-list">
          {items.length ? items.map((item) => (
            <article className="webinar-summary" key={item.id}>
              <div className="webinar-summary-top">
                <span className={`webinar-status ${item.status}`}>{item.type}</span>
                {item.expiresAt && <time>Ends {formatDate(item.expiresAt)}</time>}
              </div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              <div className="webinar-summary-actions">
                <button type="button" onClick={() => edit(item)}>Edit</button>
                <button type="button" className="danger-link" onClick={() => remove(item)}>Delete</button>
              </div>
            </article>
          )) : (
            <div className="admin-empty">
              <strong>No promotions or partners yet</strong>
              <span>Publish a slide here. Upcoming webinars are added to the same public rotation automatically.</span>
            </div>
          )}
        </div>
      </section>
    </section>
  )
}
