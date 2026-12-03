import { useEffect, useRef, useState } from 'react'
import { FaWhatsapp, FaTelegram, FaInstagram, FaFacebookF, FaYoutube, FaLinkedinIn, FaXTwitter, FaThreads, FaLink, FaXmark, FaArrowUp, FaPaperPlane, FaClock, FaBorderAll, FaCompassDrafting, FaBullseye, FaCircleNotch, FaQuoteLeft, FaStar } from 'react-icons/fa6'
import { whatsappDestination } from './whatsapp'

const socialIcons = {
  whatsapp: FaWhatsapp,
  telegram: FaTelegram,
  instagram: FaInstagram,
  facebook: FaFacebookF,
  youtube: FaYoutube,
  linkedin: FaLinkedinIn,
  threads: FaThreads,
  x: FaXTwitter,
  twitter: FaXTwitter
}

function socialIconFor(label = '') {
  const normalized = label.trim().toLowerCase()
  const key = Object.keys(socialIcons).find((network) => normalized === network || normalized.includes(network))
  return socialIcons[key] || FaLink
}

export function SocialDock({ links = [], telegramUrl, whatsappUrl }) {
  const seenNetworks = new Set()
  const socialLinks = [
    ...(whatsappUrl ? [{ label: 'WhatsApp', url: whatsappUrl }] : []),
    ...(telegramUrl ? [{ label: 'Telegram', url: telegramUrl }] : []),
    ...links
  ].filter(({ label, url }) => {
    const network = label?.trim().toLowerCase()
    if (!network || !url || seenNetworks.has(network)) return false
    seenNetworks.add(network)
    return true
  })

  if (!socialLinks.length) return null

  return (
    <aside className="m-social-dock" aria-label="Mubsa social media links">
      {socialLinks.map(({ label, url }) => {
        const Icon = socialIconFor(label)
        return (
          <a key={`${label}-${url}`} href={url} target="_blank" rel="noreferrer" aria-label={`Visit Mubsa on ${label}`} title={label}>
            <Icon aria-hidden="true" />
          </a>
        )
      })}
    </aside>
  )
}

export function WhatsAppPanel({ url, brandName = 'Mubsa Fin Institute' }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const trigger = useRef(null)
  const field = useRef(null)
  const close = () => { setOpen(false); trigger.current?.focus() }
  useEffect(() => { if (open) field.current?.focus() }, [open])
  if (!url) return null
  const submit = e => {
    e.preventDefault()
    if (!message.trim()) return
    window.open(whatsappDestination(url, message), '_blank', 'noopener,noreferrer')
  }
  return <>
    {open && <section className="m-chat" role="dialog" aria-label={`Chat with ${brandName} on WhatsApp`} onKeyDown={e => { if (e.key === 'Escape') close() }}>
      <header><span className="m-chat-avatar"><FaWhatsapp aria-hidden="true" /></span><div><strong>{brandName}</strong><small>Chat on WhatsApp</small></div><button onClick={close} aria-label="Close WhatsApp chat"><FaXmark /></button></header>
      <div className="m-chat-body"><p>Hi!<br />How can we help you?</p><span>{brandName}</span></div>
      <form className="m-chat-compose" onSubmit={submit}><label className="m-chat-label" htmlFor="whatsapp-message">Your message</label><input ref={field} id="whatsapp-message" value={message} onChange={e => setMessage(e.target.value)} maxLength={2000} placeholder="Enter your message…" autoComplete="off" /><button className="m-chat-send" type="submit" disabled={!message.trim()} aria-label="Continue on WhatsApp" title="Continue on WhatsApp"><FaPaperPlane aria-hidden="true" /></button></form>
    </section>}
    <button ref={trigger} className="m-whatsapp" onClick={() => open ? close() : setOpen(true)} aria-label={open ? 'Close WhatsApp chat' : 'Chat on WhatsApp'} aria-expanded={open}>{open ? <FaXmark /> : <FaWhatsapp />}</button>
  </>
}

export function BackToTop() {
  const [visible, setVisible] = useState(false)
  useEffect(() => { const update = () => setVisible(window.scrollY > 450); update(); window.addEventListener('scroll', update, { passive:true }); return () => window.removeEventListener('scroll', update) }, [])
  return visible && <button className="m-top" aria-label="Back to top" onClick={() => window.scrollTo({top:0, behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'})}><FaArrowUp /></button>
}

const topicAssets = ['time-cycles','square-of-9','natural-ratios','gann-angles']
const topicIcons = [FaClock, FaBorderAll, FaCircleNotch, FaCompassDrafting, FaBullseye]
export function TopicTiles({ topics, open }) {
  return <div className="m-topic-grid">{topics.map(([title,text],i) => {
    const Icon = topicIcons[i]
    return <button className={`m-topic-tile topic-${i}`} key={title} onClick={() => open({type:'topic',title,text})}>
      {topicAssets[i] && <img src={`/reference/${topicAssets[i]}.webp`} alt="" loading="lazy" />}
      <div><h3><Icon aria-hidden="true" />{title}</h3><p>{text}</p></div>
    </button>
  })}</div>
}

export function FeedbackCards({ items }) {
  const [paused,setPaused] = useState(false)
  if (!items.length) return <p className="m-empty">Learner stories will be published with permission. No trading results are guaranteed.</p>
  const rows = items.length > 3 ? [items.filter((_,i)=>i%2===0),items.filter((_,i)=>i%2===1)] : [items]
  return <div className={`m-feedback-stream ${paused ? 'paused' : ''}`}>
    {rows.map((row,index) => <div className={`m-feedback-window ${row.length < 2 ? 'static' : ''}`} key={index}><div className="m-feedback-track">{[0,1].map(copy => <div className="m-feedback-group" key={copy} aria-hidden={copy === 1 ? true : undefined}>{row.map((item,i)=><article className="m-feedback-card" key={i}><FaQuoteLeft className="m-feedback-quote-icon" aria-hidden="true" />{item.rating > 0 && <div className="m-feedback-rating" aria-label={`${item.rating} out of 5 for class clarity`}><span aria-hidden="true">{Array.from({length:5},(_,star)=><FaStar key={star} className={star < Number(item.rating) ? 'filled' : ''} />)}</span><small>Class clarity · {item.rating}/5</small></div>}{item.quote ? <blockquote>“{item.quote}”</blockquote> : <p className="m-feedback-rating-only">Rated the class easy to understand.</p>}<div className="m-feedback-person"><span className="m-avatar" aria-hidden="true">{item.name.replace(/^(Mr|Mrs|Miss|Ms)\.?\s+/i,'').split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase()}</span><p><strong>{item.name}</strong>{item.role && <small>{item.role}</small>}</p></div></article>)}</div>)}</div></div>)}
    {items.length > 1 && <button className="m-text" onClick={()=>setPaused(!paused)}>{paused ? 'Play' : 'Pause'} learner stories</button>}
  </div>
}
