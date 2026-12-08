import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BRASS, PAPER, RESORT_IMAGES, ROOM_IMAGES, SANS } from './clientTheme';
import { useResortAvailability } from './ResortAvailabilityContext';
import { BOOKING_TYPE_MODAL_EVENT } from '../lib/bookingTypeModal';
import { IMAGE_WIDTHS, optimizeImage } from '../../lib/imageUrl';
import '../mobile.css';
import '../liquidGlass.css';

const logo = optimizeImage('https://lawiswiskawayanresort.com/wp-content/uploads/2026/02/logo-white-new-01.png', IMAGE_WIDTHS.logo);
// Header, menu and footer colours: near-black text, a pale stone menu and a
// soft sage footer.
const INK_DARK = '#1f201b';
const MENU_BG = '#F1F1EA';
const FOOTER_BG = '#C9CABD';

export default function ClientChrome({ children }) {
  const { pathname: path } = useLocation();
  const navigate = useNavigate();

  // Hidden way into the staff portal (no link for guests): type the word
  // "huapro" anywhere outside a text box, press Ctrl + Shift + L (Cmd on a
  // Mac — some graphics software, such as AMD Radeon, takes this one over),
  // or tap the resort logo (top or footer) 5 times, e.g. in the installed
  // app on a phone. It only opens the staff login
  // page; the login itself protects the portal.
  const logoTapsRef = useRef({ count: 0, timer: null });
  const typedRef = useRef('');
  useEffect(() => {
    const SECRET = 'huapro';
    const onKey = event => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        navigate('/admin/login');
        return;
      }
      const target = event.target;
      const typing = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (typing || event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
      typedRef.current = (typedRef.current + event.key.toLowerCase()).slice(-SECRET.length);
      if (typedRef.current === SECRET) {
        typedRef.current = '';
        navigate('/admin/login');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);
  // Returns true when this tap was the 5th and the staff login was opened.
  const countLogoTap = () => {
    const taps = logoTapsRef.current;
    taps.count += 1;
    clearTimeout(taps.timer);
    if (taps.count >= 5) {
      taps.count = 0;
      navigate('/admin/login');
      return true;
    }
    // The 5 taps must come within about 2 seconds of each other.
    taps.timer = setTimeout(() => { taps.count = 0; }, 2000);
    return false;
  };
  const onFooterLogoTap = () => { countLogoTap(); };
  // The top logo still goes to the home page on a normal tap.
  const onHeaderLogoTap = () => {
    if (countLogoTap()) return;
    if (path !== '/home') navigate('/home');
  };
  useEffect(() => () => clearTimeout(logoTapsRef.current.timer), []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { available: resortAvailable, error: availabilityError, loading: availabilityLoading } = useResortAvailability();
  const canBook = resortAvailable && !availabilityLoading;
  // Book now opens the step-by-step booking page (Type → When → Room → …).
  const openBookingModal = () => {
    if (!canBook) return;
    navigate('/book');
  };

  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.style.colorScheme = 'light';
    // Fonts are loaded once in public/index.html.
  }, []);
  useEffect(() => setMobileMenuOpen(false), [path]);
  const overHero = path === '/' || path === '/home';
  const [scrolled, setScrolled] = useState(false);
  const [showTop, setShowTop] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 24);
      setShowTop(window.scrollY > 700);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const closeOnEscape = event => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [mobileMenuOpen]);
  useEffect(() => {
    const handleOpen = () => {
      if (!canBook) return;
      navigate('/book');
    };
    window.addEventListener(BOOKING_TYPE_MODAL_EVENT, handleOpen);
    return () => window.removeEventListener(BOOKING_TYPE_MODAL_EVENT, handleOpen);
  }, [canBook, navigate]);
  // The menu: top-level entries on the left. One with a panel opens it on
  // the right (on a phone it replaces the list, with a Back link): a heading,
  // photo cards, then small labelled links.
  const menu = [
    { label: 'Home', path: '/home' },
    { label: 'Stay', panel: {
      heading: 'Rooms & Suites',
      cards: [
        { title: 'Regular Rooms', text: 'Garden rooms for couples and families.', image: ROOM_IMAGES.aruga, path: '/rooms?category=Regular%20Rooms' },
        { title: 'Suite Rooms', text: 'More space, a step above.', image: ROOM_IMAGES['main villa'], path: '/rooms?category=Suite%20Rooms' },
      ],
      links: [
        { group: 'All rooms', label: 'View every room', path: '/rooms' },
        { group: 'Groups', label: 'Group & company packages', path: '/corporate-booking' },
      ],
    } },
    { label: 'See & do', panel: {
      heading: 'Experiences',
      cards: [
        { title: 'Pools & gardens', text: 'Quiet pools under the bamboo.', image: RESORT_IMAGES.pool, path: '/amenities' },
        { title: 'Spa & wellness', text: 'Slow down and recharge.', image: RESORT_IMAGES.spa, path: '/amenities' },
      ],
      links: [{ group: 'Everything at the resort', label: 'Amenities', path: '/amenities' }],
    } },
    { label: 'Our story', panel: {
      heading: 'Lawiswis Kawayan',
      cards: [
        { title: 'About us', text: 'A garden hideaway since 2006.', image: RESORT_IMAGES.garden, path: '/about-us' },
        { title: 'Certifications', text: 'Awards and recognition.', image: RESORT_IMAGES.dining, path: '/certifications' },
      ],
      links: [],
    } },
    { label: 'Customer care', panel: {
      heading: 'Customer care',
      cards: [],
      links: [
        { group: 'Help', label: 'Contact us', path: '/contact-us' },
        { group: 'Help', label: 'FAQs', path: '/faqs' },
        { group: 'Policies', label: 'Safety guidelines', path: '/safety-guidelines' },
        { group: 'Policies', label: 'Health and wellness', path: '/health-and-wellness' },
        { group: 'Policies', label: 'Cancellation & refund policy', path: '/cancellation-policy' },
      ],
    } },
    { label: 'My bookings', path: '/my-bookings' },
  ];
  const panelPaths = entry => [...entry.panel.cards, ...entry.panel.links].map(item => item.path.split('?')[0]);
  const [openGroup, setOpenGroup] = useState(null);
  useEffect(() => { if (!mobileMenuOpen) setOpenGroup(null); }, [mobileMenuOpen]);
  const go = href => { setMobileMenuOpen(false); navigate(href); };
  const solid = !overHero || scrolled || mobileMenuOpen;
  const bookLabel = canBook ? 'Book a stay' : availabilityLoading ? 'Checking…' : availabilityError ? 'Unavailable' : 'Closed';

  return (
    <div style={{ minHeight: '100vh', background: PAPER, color: '#2b2b2b', fontFamily: SANS }}>
      {/* Header: Menu on the left, the logo in the middle, Book a stay on the
          right. Over the home page photos it is see-through with white text;
          everywhere else (and once you scroll) it is white. */}
      <div className={`client-header-wrap${overHero ? ' is-over-hero' : ''}`}>
        <header className={`client-header${solid ? ' is-solid' : ''}`}>
          <button className="client-menu-button" type="button" aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'} aria-expanded={mobileMenuOpen} aria-controls="client-menu" onClick={() => setMobileMenuOpen(value => !value)}>
            {mobileMenuOpen
              ? <span aria-hidden="true" className="client-menu-icon">✕</span>
              : <span aria-hidden="true" className="client-menu-icon client-menu-bars"><i /><i /><i /></span>}
            <span className="client-menu-word">{mobileMenuOpen ? 'Close' : 'Menu'}</span>
          </button>
          <img src={logo} alt="Lawiswis Kawayan Garden Resort" onClick={onHeaderLogoTap} draggable={false} className="client-header-logo" />
          <button type="button" disabled={!canBook} onClick={openBookingModal} className="client-header-cta">{bookLabel}</button>
        </header>
      </div>
      {mobileMenuOpen && (
        <div className="client-menu-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setMobileMenuOpen(false); }}>
          <nav id="client-menu" className="client-menu" aria-label="Main navigation">
            <div className={`client-menu-main${openGroup ? ' has-panel' : ''}`}>
              <ul>
                {menu.map(entry => {
                  const active = entry.path ? path === entry.path || (entry.path === '/home' && path === '/') : panelPaths(entry).includes(path);
                  if (entry.path) {
                    return (
                      <li key={entry.label}>
                        <button type="button" className={`client-menu-link${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}
                          onMouseEnter={() => setOpenGroup(null)} onClick={() => go(entry.path)}>
                          {entry.label} <span aria-hidden="true">→</span>
                        </button>
                      </li>
                    );
                  }
                  const open = openGroup === entry.label;
                  return (
                    <li key={entry.label}>
                      <button type="button" className={`client-menu-link${active || open ? ' is-active' : ''}`} aria-expanded={open} aria-controls="client-menu-panel"
                        onMouseEnter={() => { if (window.matchMedia('(hover: hover) and (min-width: 821px)').matches) setOpenGroup(entry.label); }}
                        onClick={() => setOpenGroup(open ? null : entry.label)}>
                        {entry.label} <span aria-hidden="true">→</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button type="button" disabled={!canBook} onClick={() => { setMobileMenuOpen(false); openBookingModal(); }} className="client-menu-book">{bookLabel}</button>
              <div className="client-menu-small">
                <button type="button" onClick={() => go('/my-bookings')}>Manage booking</button>
                <button type="button" onClick={() => go('/contact-us')}>Getting here</button>
                <a href="tel:09178112332">0917 811 2332</a>
              </div>
            </div>
            {(() => {
              const entry = menu.find(item => item.label === openGroup);
              if (!entry?.panel) return null;
              const { heading, cards, links } = entry.panel;
              const groups = [...new Set(links.map(link => link.group))];
              return (
                <section id="client-menu-panel" className="client-menu-panel" aria-label={entry.label} key={entry.label}>
                  <button type="button" className="client-menu-back" onClick={() => setOpenGroup(null)}><span aria-hidden="true">←</span> {entry.label}</button>
                  <h2 className="client-menu-heading">{heading}</h2>
                  {cards.map(card => (
                    <button key={card.title} type="button" className="client-menu-card" onClick={() => go(card.path)}>
                      {card.image && <img src={card.image} alt="" loading="lazy" />}
                      <strong>{card.title}</strong>
                      <span>{card.text}</span>
                    </button>
                  ))}
                  {groups.map(group => (
                    <div key={group} className="client-menu-group">
                      <div className="client-menu-group-label">{group}</div>
                      {links.filter(link => link.group === group).map(link => (
                        <button key={link.label} type="button" onClick={() => go(link.path)}>{link.label}</button>
                      ))}
                    </div>
                  ))}
                </section>
              );
            })()}
          </nav>
        </div>
      )}
      <main className="client-main">{children}</main>
      <footer className="client-footer">
        <div className="client-footer-mark" onClick={onFooterLogoTap} role="presentation">
          <div className="client-footer-name">Lawiswis Kawayan</div>
          <div className="client-footer-place">Garden Resort · Calumpit, Bulacan</div>
        </div>
        <div className="client-footer-grid">
          <div>
            <h4>Get to know us</h4>
            <button type="button" onClick={() => navigate('/about-us')}>Our story</button>
            <button type="button" onClick={() => navigate('/certifications')}>Awards & certifications</button>
            <button type="button" onClick={() => navigate('/amenities')}>Amenities</button>
            <button type="button" onClick={() => navigate('/contact-us')}>Contact us</button>
          </div>
          <div>
            <h4>Useful information</h4>
            <button type="button" onClick={() => navigate('/rooms')}>Rooms & suites</button>
            <button type="button" onClick={() => navigate('/corporate-booking')}>Group packages</button>
            <button type="button" onClick={() => navigate('/faqs')}>FAQ</button>
            <button type="button" onClick={() => navigate('/safety-guidelines')}>Safety guidelines</button>
            <button type="button" onClick={() => navigate('/my-bookings')}>Manage booking</button>
          </div>
          <div>
            <h4>Visit us</h4>
            <p>402 Brgy. Buguion, Calumpit, Bulacan<br />Day tour 8 AM – 5 PM<br />Night tour 5 PM – 10 PM<br />Overnight check-in 10 AM, 2 PM or 6 PM</p>
          </div>
          <div>
            <h4>Stay in touch</h4>
            <p><a href="tel:09178112332">0917 811 2332</a><br /><a href="mailto:lawiswiskawayan123@gmail.com">lawiswiskawayan123@gmail.com</a></p>
            <a className="client-footer-social" href="https://www.facebook.com/search/top?q=lawiswis%20kawayan%20garden%20resort" target="_blank" rel="noopener noreferrer" aria-label="Facebook"><i className="ti ti-brand-facebook" /></a>
            <button type="button" className="client-footer-cta" disabled={!canBook} onClick={openBookingModal}>{bookLabel}</button>
          </div>
        </div>
        <div className="client-footer-bottom">
          <nav aria-label="Policies">
            <button type="button" onClick={() => navigate('/privacy-policy')}>Privacy notice</button>
            <button type="button" onClick={() => navigate('/terms-of-service')}>Terms of use</button>
            <button type="button" onClick={() => navigate('/cancellation-policy')}>Cancellation & refund</button>
          </nav>
          <div>© 2026 Lawiswis Kawayan Garden Resort. All rights reserved.</div>
        </div>
      </footer>
      <button type="button" aria-label="Back to top" className={`lk-to-top${showTop ? ' is-shown' : ''}`} tabIndex={showTop ? 0 : -1}
        onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>
        <i className="ti ti-arrow-up" aria-hidden="true" />
      </button>
      <style>{`
        .client-header-wrap { position: sticky; top: 0; z-index: 50; }
        .client-header-wrap.is-over-hero { height: 0; }
        .client-header { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; height: 72px; padding: 0 40px; color: #fff; background: linear-gradient(180deg, rgba(0,0,0,0.38), rgba(0,0,0,0)); transition: background .3s ease, color .3s ease, box-shadow .3s ease; }
        .client-header.is-solid { background: #fff; color: ${INK_DARK}; box-shadow: 0 2px 10px rgba(0,0,0,0.07); }
        .client-menu-button { justify-self: start; display: inline-flex; align-items: center; gap: 14px; border: 0; background: none; color: inherit; cursor: pointer; padding: 10px 0; font: 400 14px ${SANS}; letter-spacing: .18em; text-transform: uppercase; }
        .client-menu-icon { width: 16px; display: inline-grid; place-items: center; font-size: 16px; }
        .client-menu-bars { display: inline-flex; gap: 4px; height: 15px; width: auto; }
        .client-menu-bars i { display: block; width: 2px; height: 100%; background: currentColor; }
        .client-header-logo { justify-self: center; height: 44px; width: auto; max-width: 40vw; object-fit: contain; cursor: pointer; filter: brightness(0) invert(1); user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; -webkit-touch-callout: none; transition: filter .3s ease; }
        .client-header.is-solid .client-header-logo { filter: brightness(0); }
        .client-header-cta { justify-self: end; border: 1px solid currentColor; border-radius: 0; background: transparent; color: inherit; padding: 11px 20px; font: 400 14px ${SANS}; letter-spacing: .16em; text-transform: uppercase; cursor: pointer; white-space: nowrap; transition: background .2s ease, color .2s ease; }
        .client-header-cta:hover:not(:disabled) { background: ${INK_DARK}; border-color: ${INK_DARK}; color: #fff; }
        .client-header:not(.is-solid) .client-header-cta:hover:not(:disabled) { background: #fff; border-color: #fff; color: ${INK_DARK}; }
        .client-header-cta:disabled { opacity: .6; cursor: not-allowed; }
        .client-menu-button:focus-visible, .client-header-cta:focus-visible, .client-menu button:focus-visible, .client-footer button:focus-visible { outline: 2px solid ${BRASS}; outline-offset: 3px; }

        .client-menu-backdrop { position: fixed; inset: 72px 0 0 0; z-index: 49; background: rgba(255,255,255,0.72); animation: client-fade .25s ease; }
        .client-menu { position: absolute; inset: 0 auto 0 0; display: flex; max-width: 100vw; background: ${MENU_BG}; border-right: 1px solid #d9d9cf; box-sizing: border-box; animation: client-slide .3s cubic-bezier(.2,.7,.2,1); }
        .client-menu-main { width: 360px; flex: 0 0 360px; overflow-y: auto; padding: 34px 40px 40px 60px; box-sizing: border-box; }
        .client-menu-panel { width: 440px; flex: 0 0 440px; overflow-y: auto; border-left: 1px solid #d9d9cf; padding: 40px 48px 48px; box-sizing: border-box; animation: client-fade .25s ease; }
        .client-menu-back { display: none; }
        .client-menu-heading { margin: 0 0 22px; padding-top: 18px; border-top: 1px solid #cfcfc4; font: 400 22px 'Marcellus', serif; letter-spacing: .02em; text-transform: none; color: ${INK_DARK}; }
        .client-menu-card { display: grid; gap: 6px; width: 100%; margin: 0 0 26px; padding: 0; border: 0; background: none; text-align: left; cursor: pointer; color: ${INK_DARK}; }
        .client-menu-card img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; margin-bottom: 10px; transition: opacity .2s; }
        .client-menu-card:hover img { opacity: .88; }
        .client-menu-card strong { font: 400 15px ${SANS}; letter-spacing: .18em; text-transform: uppercase; }
        .client-menu-card span { font: 300 14px ${SANS}; color: #55574c; }
        .client-menu-group { border-top: 1px solid #d9d9cf; padding: 16px 0 6px; }
        .client-menu-group-label { font: 300 13px ${SANS}; color: #8a8b80; margin-bottom: 8px; }
        .client-menu-group button { display: block; border: 0; background: none; padding: 7px 0; color: ${INK_DARK}; font: 400 14px ${SANS}; letter-spacing: .16em; text-transform: uppercase; cursor: pointer; text-align: left; }
        .client-menu-group button:hover, .client-menu-card:hover strong { color: ${BRASS}; }
        .client-menu ul { list-style: none; margin: 0; padding: 0; }
        .client-menu-link { display: inline-flex; align-items: center; gap: 10px; border: 0; background: none; padding: 18px 0; color: ${INK_DARK}; font: 400 14px ${SANS}; letter-spacing: .16em; text-transform: uppercase; cursor: pointer; }
        .client-menu-link span { font-size: 13px; }
        .client-menu-link:hover, .client-menu-link.is-active { color: ${BRASS}; }
        .client-menu-book { margin-top: 26px; border: 1px solid ${INK_DARK}; background: transparent; color: ${INK_DARK}; padding: 12px 22px; font: 400 12px ${SANS}; letter-spacing: .16em; text-transform: uppercase; cursor: pointer; }
        .client-menu-book:hover:not(:disabled) { background: ${INK_DARK}; color: #fff; }
        .client-menu-small { display: grid; justify-items: start; gap: 14px; margin-top: 24px; }
        .client-menu-small button, .client-menu-small a { border: 0; background: none; padding: 0; color: ${INK_DARK}; font: 400 11px ${SANS}; letter-spacing: .14em; text-transform: uppercase; cursor: pointer; text-decoration: none; }
        @keyframes client-slide { from { transform: translateX(-100%); } to { transform: none; } }
        @keyframes client-fade { from { opacity: 0; } to { opacity: 1; } }

        .client-footer { background: ${FOOTER_BG}; color: ${INK_DARK}; padding: 80px 24px 34px; }
        .client-footer-mark { text-align: center; cursor: default; user-select: none; -webkit-tap-highlight-color: transparent; margin-bottom: 70px; }
        .client-footer-name { font: 400 26px 'Marcellus', serif; letter-spacing: .24em; text-transform: uppercase; }
        .client-footer-place { margin-top: 8px; font: 400 12px ${SANS}; letter-spacing: .36em; text-transform: uppercase; }
        .client-footer-grid { max-width: 1300px; margin: 0 auto; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 40px; }
        .client-footer h4 { margin: 0 0 16px; font: 300 17px ${SANS}; letter-spacing: .04em; }
        .client-footer-grid button { display: block; border: 0; background: none; padding: 0; margin: 0 0 11px; color: ${INK_DARK}; font: 400 12.5px ${SANS}; letter-spacing: .14em; text-transform: uppercase; cursor: pointer; text-align: left; }
        .client-footer-grid button:hover, .client-footer a:hover { color: #000; text-decoration: underline; text-underline-offset: 4px; }
        .client-footer p { margin: 0 0 14px; font: 300 14px/1.8 ${SANS}; letter-spacing: .03em; }
        .client-footer a { color: inherit; text-decoration: none; }
        .client-footer-social { display: inline-block; font-size: 20px; margin-bottom: 18px; }
        .client-footer-grid .client-footer-cta { border: 1px solid ${INK_DARK}; padding: 12px 22px; margin: 0; }
        .client-footer-grid .client-footer-cta:hover:not(:disabled) { background: ${INK_DARK}; color: #fff; text-decoration: none; }
        .client-footer-bottom { max-width: 1300px; margin: 70px auto 0; text-align: center; font: 300 12px ${SANS}; letter-spacing: .05em; }
        .client-footer-bottom nav { display: flex; justify-content: center; flex-wrap: wrap; margin-bottom: 12px; }
        .client-footer-bottom nav button { border: 0; border-left: 1px solid ${INK_DARK}; background: none; padding: 0 12px; color: ${INK_DARK}; font: 400 11px ${SANS}; letter-spacing: .14em; text-transform: uppercase; cursor: pointer; }
        .client-footer-bottom nav button:first-child { border-left: 0; }

        .lk-to-top { position: fixed; right: 40px; bottom: 110px; z-index: 40; width: 38px; height: 38px; border-radius: 999px; border: 1px solid ${INK_DARK}; background: rgba(255,255,255,0.9); color: ${INK_DARK}; display: grid; place-items: center; cursor: pointer; opacity: 0; pointer-events: none; transition: opacity .25s ease; }
        .lk-to-top.is-shown { opacity: 1; pointer-events: auto; }

        @media (max-width: 900px) {
          .client-footer-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        @media (max-width: 820px) {
          .client-menu { width: min(440px, 100vw); }
          .client-menu-main { width: 100%; flex-basis: 100%; }
          .client-menu-main.has-panel { display: none; }
          .client-menu-panel { width: 100%; flex-basis: 100%; border-left: 0; padding: 22px 28px 40px; }
          .client-menu-back { display: inline-flex; gap: 10px; border: 0; background: none; padding: 6px 0 18px; color: ${INK_DARK}; font: 400 13px ${SANS}; letter-spacing: .16em; text-transform: uppercase; cursor: pointer; }
        }
        @media (max-width: 640px) {
          .client-header { height: 60px; padding: 0 16px; }
          .client-menu-word { display: none; }
          .client-header-logo { height: 34px; }
          .client-header-cta { padding: 9px 12px; font-size: 11px; letter-spacing: .12em; }
          .client-menu-backdrop { inset: 60px 0 0 0; }
          .client-menu { width: 100vw; }
          .client-menu-main { width: 100%; flex-basis: 100%; padding: 20px 28px 32px; }
          .client-menu-link { padding: 15px 0; }
          .client-footer { padding: 56px 22px 28px; }
          .client-footer-mark { margin-bottom: 44px; }
          .client-footer-name { font-size: 20px; letter-spacing: .18em; }
          .client-footer-place { font-size: 10px; letter-spacing: .24em; }
          .client-footer-grid { grid-template-columns: 1fr; gap: 30px; }
          .lk-to-top { right: 18px; bottom: 96px; }
          .client-footer-bottom nav { flex-direction: column; align-items: center; gap: 10px; }
          .client-footer-bottom nav button { border-left: 0; }
        }
      `}</style>
    </div>
  );
}
