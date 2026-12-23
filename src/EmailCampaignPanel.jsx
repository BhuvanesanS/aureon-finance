import { useMemo, useState } from 'react'
import { FaCopy, FaEnvelope, FaPaperPlane } from 'react-icons/fa6'
import { isValidEmail } from './formValidation'

const MAIL_TEMPLATES = [
  { id: 'invite', label: 'Seminar / Webinar Invite' },
  { id: 'reminder', label: 'Session Reminder & Joining Link' },
  { id: 'whatsapp', label: 'WhatsApp Community Group Invite' },
  { id: 'custom', label: 'Custom Announcement' },
]

function buildTemplateCopy(templateId, webinar, whatsappUrl) {
  const title = webinar?.title || 'Market DNA Live Session'
  const dateText = webinar?.startsAt
    ? new Date(webinar.startsAt).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: webinar.timeZone || 'Asia/Kolkata',
      })
    : 'Upcoming Schedule'

  if (templateId === 'invite') {
    return {
      subject: `You are invited: ${title}`,
      message: `We are pleased to invite you to "${title}" scheduled on ${dateText}.\n\nReserve your seat or use the session details below to join us live.`,
      includeWebinarDetails: Boolean(webinar),
      includeWhatsAppGroup: Boolean(whatsappUrl),
    }
  }
  if (templateId === 'reminder') {
    return {
      subject: `Reminder & Joining Link: ${title}`,
      message: `This is a quick reminder for "${title}" on ${dateText}.\n\nPlease use the joining details below to enter the session a few minutes early.`,
      includeWebinarDetails: Boolean(webinar),
      includeWhatsAppGroup: false,
    }
  }
  if (templateId === 'whatsapp') {
    return {
      subject: 'Join the Mubsa Fin Institute WhatsApp Community',
      message: 'Stay updated with live market learning sessions, seminar alerts, and community announcements by joining our official WhatsApp Community Group below.',
      includeWebinarDetails: false,
      includeWhatsAppGroup: true,
    }
  }
  return {
    subject: '',
    message: '',
    includeWebinarDetails: Boolean(webinar),
    includeWhatsAppGroup: Boolean(whatsappUrl),
  }
}

export default function EmailCampaignPanel({
  webinars = [],
  registrations = [],
  bookings = [],
  whatsappUrl = '',
}) {
  const defaultTarget = webinars.length ? `webinar:${webinars[0].id}` : 'all-clients'
  const [target, setTarget] = useState(defaultTarget)
  const [templateType, setTemplateType] = useState('invite')

  const selectedWebinarId = target.startsWith('webinar:') ? target.slice('webinar:'.length) : ''
  const selectedWebinar = webinars.find((w) => w.id === selectedWebinarId) || null
  const audienceType = target.startsWith('webinar:') ? 'webinar' : target

  const initialCopy = buildTemplateCopy('invite', selectedWebinar, whatsappUrl)
  const [subject, setSubject] = useState(initialCopy.subject)
  const [message, setMessage] = useState(initialCopy.message)
  const [includeWebinarDetails, setIncludeWebinarDetails] = useState(initialCopy.includeWebinarDetails)
  const [includeWhatsAppGroup, setIncludeWhatsAppGroup] = useState(initialCopy.includeWhatsAppGroup)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [needsResendSetup, setNeedsResendSetup] = useState(false)
  const [notice, setNotice] = useState({ type: '', text: '' })

  const recipients = useMemo(() => {
    const raw = []
    if (audienceType === 'webinar' && selectedWebinarId) {
      for (const r of registrations) {
        if (r.webinarId === selectedWebinarId && r.email) {
          raw.push({ name: r.name || 'Learner', email: r.email })
        }
      }
    } else if (audienceType === 'all-registrations') {
      for (const r of registrations) {
        if (r.email) raw.push({ name: r.name || 'Learner', email: r.email })
      }
    } else if (audienceType === 'all-enquiries') {
      for (const b of bookings) {
        if (b.email) raw.push({ name: b.fullName || 'Learner', email: b.email })
      }
    } else if (audienceType === 'all-clients') {
      for (const r of registrations) {
        if (r.email) raw.push({ name: r.name || 'Learner', email: r.email })
      }
      for (const b of bookings) {
        if (b.email) raw.push({ name: b.fullName || 'Learner', email: b.email })
      }
    }

    const map = new Map()
    for (const item of raw) {
      const clean = String(item.email || '').trim().toLowerCase()
      if (!isValidEmail(clean) || map.has(clean)) continue
      map.set(clean, { name: item.name, email: clean })
    }
    return Array.from(map.values())
  }, [audienceType, selectedWebinarId, registrations, bookings])

  const applyTemplate = (nextTemplate, nextWebinar = selectedWebinar) => {
    setTemplateType(nextTemplate)
    const filled = buildTemplateCopy(nextTemplate, nextWebinar, whatsappUrl)
    if (nextTemplate !== 'custom') {
      setSubject(filled.subject)
      setMessage(filled.message)
    }
    setIncludeWebinarDetails(filled.includeWebinarDetails)
    setIncludeWhatsAppGroup(filled.includeWhatsAppGroup)
  }

  const handleTargetChange = (nextTarget) => {
    setTarget(nextTarget)
    setNotice({ type: '', text: '' })
    const nextWebId = nextTarget.startsWith('webinar:') ? nextTarget.slice('webinar:'.length) : ''
    const nextWeb = webinars.find((w) => w.id === nextWebId) || null
    if (templateType !== 'custom') {
      const filled = buildTemplateCopy(templateType, nextWeb, whatsappUrl)
      setSubject(filled.subject)
      setMessage(filled.message)
      setIncludeWebinarDetails(filled.includeWebinarDetails)
    }
  }

  const copyAllEmails = async () => {
    if (!recipients.length) return
    try {
      await navigator.clipboard.writeText(recipients.map((r) => r.email).join(', '))
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      setNotice({ type: 'error', text: 'Could not copy to clipboard.' })
    }
  }

  const sendCampaign = async (event) => {
    event.preventDefault()
    setBusy(true)
    setNeedsResendSetup(false)
    setNotice({ type: '', text: '' })
    try {
      const res = await fetch('/api/admin/send-email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audienceType,
          webinarId: selectedWebinarId,
          subject,
          message,
          includeWebinarDetails,
          includeWhatsAppGroup,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (res.status === 503) setNeedsResendSetup(true)
        throw new Error(data.message || `Failed to send email (${res.status}).`)
      }
      setNotice({ type: 'success', text: data.message || `Email sent to ${data.sentCount} recipients.` })
    } catch (error) {
      setNotice({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  const mailtoBccUrl = useMemo(() => {
    if (!recipients.length) return ''
    const bcc = recipients.map((r) => r.email).join(',')
    const webinarLine = includeWebinarDetails && selectedWebinar
      ? `\n\n${selectedWebinar.title}\n${selectedWebinar.joinUrl || selectedWebinar.registrationUrl || ''}`
      : ''
    const waLine = includeWhatsAppGroup && whatsappUrl ? `\n\nWhatsApp Group: ${whatsappUrl}` : ''
    const body = `${message}${webinarLine}${waLine}`
    return `mailto:?bcc=${encodeURIComponent(bcc)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  }, [recipients, subject, message, includeWebinarDetails, selectedWebinar, includeWhatsAppGroup, whatsappUrl])

  return (
    <section className="admin-webinar-layout">
      <form className="admin-panel admin-form" onSubmit={sendCampaign}>
        <div className="admin-panel-head">
          <div>
            <p className="eyebrow">ONE-CLICK SEMINAR &amp; BULK EMAILS</p>
            <h2>Send Mail &amp; Invites</h2>
          </div>
        </div>
        <p className="admin-muted">
          Select a seminar or collected email group, fill essential details in one click, and send once to every unique email ID.
        </p>

        <div className="admin-form-grid">
          <label>
            Select Seminar / Audience
            <select value={target} onChange={(e) => handleTargetChange(e.target.value)}>
              {webinars.length > 0 && (
                <optgroup label="Specific Seminar / Webinar">
                  {webinars.map((w) => {
                    const count = new Set(
                      registrations
                        .filter((r) => r.webinarId === w.id && isValidEmail(r.email))
                        .map((r) => r.email.trim().toLowerCase()),
                    ).size
                    return (
                      <option key={w.id} value={`webinar:${w.id}`}>
                        {w.title} ({count} {count === 1 ? 'email' : 'emails'})
                      </option>
                    )
                  })}
                </optgroup>
              )}
              <optgroup label="All Collected Emails">
                <option value="all-clients">All Unique Emails (Registrations + Enquiries)</option>
                <option value="all-registrations">All Webinar Registrations</option>
                <option value="all-enquiries">All Course &amp; Webinar Enquiries</option>
              </optgroup>
            </select>
          </label>

          <label>
            Mail Type / Preset
            <select value={templateType} onChange={(e) => applyTemplate(e.target.value)}>
              {MAIL_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="admin-form-actions">
          <button
            type="button"
            className="admin-secondary"
            onClick={() => applyTemplate(templateType === 'custom' ? 'invite' : templateType)}
          >
            <FaEnvelope aria-hidden="true" /> Fill Essential Details
          </button>
          <button
            type="button"
            className="admin-secondary"
            disabled={!recipients.length}
            onClick={copyAllEmails}
          >
            <FaCopy aria-hidden="true" /> {copied ? 'Copied Emails!' : `Copy ${recipients.length} Emails`}
          </button>
        </div>

        <label>
          Email Subject
          <input
            required
            minLength="3"
            maxLength="200"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Invitation: Market DNA Live Seminar"
          />
        </label>

        <label>
          Message Body
          <textarea
            required
            minLength="10"
            maxLength="5000"
            rows="6"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write your email message here…"
          />
        </label>

        {selectedWebinar && (
          <label className="admin-checkbox-row">
            <input
              type="checkbox"
              checked={includeWebinarDetails}
              onChange={(e) => setIncludeWebinarDetails(e.target.checked)}
            />
            <span>Include &ldquo;{selectedWebinar.title}&rdquo; date, speaker &amp; Zoom/registration link</span>
          </label>
        )}

        <label className="admin-checkbox-row">
          <input
            type="checkbox"
            checked={includeWhatsAppGroup}
            onChange={(e) => setIncludeWhatsAppGroup(e.target.checked)}
          />
          <span>
            Include WhatsApp Community Group link
            {!whatsappUrl && ' (not set yet in API & Links)'}
          </span>
        </label>

        <div className="admin-form-actions">
          <button
            className="admin-primary"
            disabled={busy || recipients.length === 0}
          >
            <FaPaperPlane aria-hidden="true" />
            {busy
              ? 'Sending…'
              : `Send to ${recipients.length} Unique ${recipients.length === 1 ? 'Email' : 'Emails'}`}
          </button>
        </div>

        {notice.text && <p className={`admin-notice ${notice.type}`} role="status">{notice.text}</p>}

        {needsResendSetup && mailtoBccUrl && (
          <div className="admin-notice" style={{ borderColor: '#d5e2d0', background: '#f5f9f2', color: '#1b4328' }}>
            <strong>Send via your Email App while Resend is being configured:</strong>{' '}
            <a href={mailtoBccUrl} style={{ color: '#15803d', fontWeight: 800, textDecoration: 'underline' }}>
              Open in Default Mail App (BCC {recipients.length} {recipients.length === 1 ? 'email' : 'emails'}) →
            </a>
          </div>
        )}
      </form>

      <aside className="admin-panel">
        <div className="admin-panel-head">
          <div>
            <p className="eyebrow">DEDUPLICATED RECIPIENTS</p>
            <h2>Selected Mail IDs</h2>
          </div>
          <span className="admin-count">{recipients.length}</span>
        </div>
        <p className="admin-muted">
          Duplicate emails are automatically removed so each email ID receives this mail only once.
        </p>

        {recipients.length > 0 ? (
          <div className="admin-mail-list">
            {recipients.map((r) => (
              <div className="admin-mail-pill" key={r.email}>
                <strong>{r.name}</strong>
                <span>{r.email}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="admin-empty">
            <strong>No email IDs in this selection</strong>
            <span>Switch the dropdown above or wait for visitors to register/enquire.</span>
          </div>
        )}
      </aside>
    </section>
  )
}
