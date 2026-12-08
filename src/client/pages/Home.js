import React, { useEffect, useState, useRef } from 'react';
import HeroSlider from '../components/HeroSlider';
import { ServiceCarousel } from '../../components/ui/services-card.tsx';
import SmoothScroll from '../../components/ui/smooth-scroll.tsx';
import { AMENITY_GROUPS } from '../lib/amenities';
import { Link, useNavigate } from 'react-router-dom';
import { db } from '../../firebase/firebase';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import OccupancyBadge from '../components/OccupancyBadge';
import { useResortAvailability } from '../components/ResortAvailabilityContext';
import { Skeleton } from '../../components/ui/v-skeleton-8-utils/skeleton.jsx';
import { openBookingTypeModal } from '../lib/bookingTypeModal';
import { IMAGE_WIDTHS, optimizeImage } from '../../lib/imageUrl';
import { safeHttpUrl } from '../../lib/safeUrl';
import RoomCarousel from '../components/RoomCarousel';
import { decorateRoom } from '../lib/roomCatalog';
import { loadPublicRooms } from '../lib/publicRooms';

/* ─────────────────────────────────────────────
   BRAND PALETTE — pulled from the Lawiswis Kawayan
   mark itself (deep bamboo green + warm ivory),
   with a muted brass accent standing in for the
   old neon yellow-green.
───────────────────────────────────────────── */
const FOREST      = '#3B4530'; // primary brand green (logo background)
const MOSS        = '#7C8A5E'; // muted mid-green, icons & secondary UI
const BRASS       = '#AD8A52'; // warm accent, CTAs & highlights
const INK         = '#22261B'; // near-black warm text
const CREAM       = '#F4EFE1'; // logo ivory, section backgrounds
const PAPER       = '#FBF9F4'; // near-white section background
const LINE        = '#E3DDC8'; // hairline borders on cream/paper

const SERIF = "'Fraunces', 'Times New Roman', serif";
const SANS  = "'Inter', sans-serif";

/* Real photography from lawiswiskawayanresort.com */
const rawPhotos = {
  hero:        'https://lawiswiskawayanresort.com/wp-content/uploads/2020/01/hero192x-scaled.jpg',
  about:       'https://lawiswiskawayanresort.com/wp-content/uploads/2024/09/About-Lawiswis-Kawayan-scaled-1.jpeg',
  welcome:     'https://lawiswiskawayanresort.com/wp-content/uploads/2024/09/Welcome-scaled-1.jpeg',
  mainVilla:   'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/Main-Villa-07.jpeg',
  paraiso:     'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/Paraiso-03.jpeg',
  ligaya:      'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/Ligaya-03.jpeg',
  pool1:       'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/2017-16.jpg',
  pool2:       'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/2017-05.jpg',
  dining1:     'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/2017-13.jpg',
  dining2:     'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/2017-11-1.jpg',
  hapag:       'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/Hapag-04.jpeg',
  halimuyak:   'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/Halimuyak-02.jpeg',
  alfresco:    'https://lawiswiskawayanresort.com/wp-content/uploads/2024/09/AL-FRESCO-MOVIE-scaled-1.jpeg',
  garden06:    'https://lawiswiskawayanresort.com/wp-content/uploads/2024/10/2017-06.jpg',
  logoWide:    'https://lawiswiskawayanresort.com/wp-content/uploads/2026/02/logo-white-new-01.png',
  logoFooter:  'https://lawiswiskawayanresort.com/wp-content/uploads/2026/02/OFFICIAL-LOGO-LAWISWIS-KAWAYAN-WHITE-VER-scaled.png',
};
// Banners at full width, logos small, everything else at feature size.
const PHOTO_WIDTHS = { hero: IMAGE_WIDTHS.hero, welcome: IMAGE_WIDTHS.hero, logoWide: IMAGE_WIDTHS.logo, logoFooter: IMAGE_WIDTHS.logo };
const photos = Object.fromEntries(Object.entries(rawPhotos).map(([key, url]) => [key, optimizeImage(url, PHOTO_WIDTHS[key] || IMAGE_WIDTHS.large)]));

/* Full-screen photos for the stacked panels (1920 px wide). */
const stackPhotos = {
  pool: optimizeImage(rawPhotos.pool1, IMAGE_WIDTHS.hero),
  evening: optimizeImage(rawPhotos.alfresco, IMAGE_WIDTHS.hero),
  villa: optimizeImage(rawPhotos.mainVilla, IMAGE_WIDTHS.hero),
};

/* Fallback news photography, cycled when Firestore articles don't carry images */
const newsFallbackPhotos = [
  'https://lawiswiskawayanresort.com/wp-content/uploads/2024/11/image-wide-post.jpg',
  'https://lawiswiskawayanresort.com/wp-content/uploads/2024/11/349573106_214182444757352_8525037380621928322_n.jpg',
  'https://lawiswiskawayanresort.com/wp-content/uploads/2020/01/Pavillion-Featured.jpg',
].map(url => optimizeImage(url, IMAGE_WIDTHS.card));

/* ─────────────────────────────────────────────
   REVEAL — one quiet fade/rise per section intro
───────────────────────────────────────────── */
const Reveal = ({ children, delay = 0, y = 16, style = {} }) => {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) { setVisible(true); return; }
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setVisible(true); observer.disconnect(); } },
      { threshold: 0.18, rootMargin: '0px 0px -40px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} style={{
      opacity: visible ? 1 : 0,
      transform: visible ? 'translateY(0)' : `translateY(${y}px)`,
      transition: `opacity 0.7s cubic-bezier(0.16,1,0.3,1) ${delay}ms, transform 0.7s cubic-bezier(0.16,1,0.3,1) ${delay}ms`,
      ...style,
    }}>
      {children}
    </div>
  );
};

/* ─────────────────────────────────────────────
   TESTIMONIALS
───────────────────────────────────────────── */
const TestimonialColumn = ({ items, duration = 18000, paused = false }) => {
  const trackRef = useRef(null);
  const offsetRef = useRef(0);
  const lastTimeRef = useRef(null);
  const rafRef = useRef(null);

  useEffect(() => {
    const tick = (now) => {
      const track = trackRef.current;
      if (!track) return;
      if (!paused) {
        if (lastTimeRef.current !== null) offsetRef.current += (now - lastTimeRef.current) / duration * 100;
        lastTimeRef.current = now;
        const halfH = track.scrollHeight / 2;
        const px = (offsetRef.current / 100) * halfH % halfH;
        track.style.transform = `translateY(-${px}px)`;
      } else {
        lastTimeRef.current = null;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [duration, paused]);

  const doubled = [...items, ...items];

  return (
    <div ref={trackRef} style={{ display: 'flex', flexDirection: 'column', gap: '16px', willChange: 'transform' }}>
      {doubled.map((r, idx) => (
        <div key={`${r.id}-${idx}`} style={{ background: PAPER, borderRadius: '4px', padding: '22px', border: `1px solid ${LINE}`, flexShrink: 0, width: '280px' }}>
          {r.roomName && (
            <span style={{ display: 'inline-block', fontSize: '9px', fontWeight: '600', letterSpacing: '0.08em', textTransform: 'uppercase', background: CREAM, color: FOREST, padding: '3px 10px', borderRadius: '3px', marginBottom: '10px', fontFamily: SANS }}>Stayed in: {r.roomName}</span>
          )}
          <div aria-label={`${r.rating} out of 5 stars`} style={{ color: BRASS, fontSize: '13px', marginBottom: '10px', letterSpacing: '2px' }}>{'★'.repeat(Math.round(r.rating))}{'☆'.repeat(5 - Math.round(r.rating))}</div>
          <p style={{ fontSize: '13px', color: '#4b4a3f', lineHeight: '1.75', fontStyle: 'italic', marginBottom: '16px', fontFamily: SERIF }}>"{r.comment}"</p>
                    {Array.isArray(r.tags) && r.tags.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: '14px' }}>
                        {r.tags.map(tag => (
                          <span key={tag} style={{ fontSize: '10px', color: FOREST, background: CREAM, borderRadius: '999px', padding: '2px 8px', fontFamily: SANS }}>{tag}</span>
                        ))}
                      </div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', borderTop: `1px solid ${LINE}`, paddingTop: '12px' }}>
                      <div aria-hidden="true" style={{ width: '34px', height: '34px', borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', background: CREAM, color: FOREST, fontSize: '12px', fontWeight: '600' }}>
                        {(r.guestName || 'G').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}
                      </div>
                      <div>
                        <div style={{ fontWeight: '600', fontSize: '12px', color: INK, lineHeight: '1.2', fontFamily: SANS }}>{r.guestName || 'Verified Guest'}</div>
                        <div style={{ fontSize: '10px', color: '#9b9788', fontFamily: SANS }}>
                          {r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : 'Resort guest'}
                        </div>
                      </div>
          </div>
        </div>
      ))}
    </div>
  );
};

const TestimonialsSection = () => {
  const [hoveredCol, setHoveredCol] = useState(null);
  const [feedback, setFeedback] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const columns = [0, 1, 2].map(column => feedback.filter((_, index) => index % 3 === column));

  useEffect(() => {
    const controller = new AbortController();
    const loadFeedback = async () => {
      try {
        const response = await fetch('/api/public-feedback', { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Guest feedback is temporarily unavailable.');
        if (!Array.isArray(data.feedback)) throw new Error('The guest feedback response was invalid.');
        setFeedback(data.feedback.filter(item => item && item.verified === true));
      } catch (loadError) {
        if (loadError.name !== 'AbortError') {
          console.error('Failed to load verified guest feedback:', loadError);
          setError(loadError.message || 'Guest feedback is temporarily unavailable.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    loadFeedback();
    return () => controller.abort();
  }, []);

  const averageRating = feedback.length
    ? (feedback.reduce((total, item) => total + Number(item.rating || 0), 0) / feedback.length).toFixed(1)
    : '';

  return (
    <div style={{ background: CREAM, padding: '90px 0' }}>
      <div className="section-container">
        <Reveal style={{ textAlign: 'center', marginBottom: '52px' }}>
          <div style={{ fontSize: '11px', color: MOSS, fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.16em', marginBottom: '12px', fontFamily: SANS }}>Guest Stories</div>
          <h2 style={{ fontSize: '34px', fontWeight: '500', color: INK, fontFamily: SERIF, marginBottom: '12px' }}>What Our Garden Guests Say</h2>
          <p style={{ fontSize: '13px', color: '#6b6a5c', maxWidth: '440px', margin: '0 auto 26px', fontFamily: SANS }}>
            Families, corporate teams, and weekend travelers on their time at Lawiswis Kawayan.
          </p>
          {!loading && !error && feedback.length > 0 && (
            <div style={{ display: 'flex', gap: '34px', justifyContent: 'center', flexWrap: 'wrap' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '22px', fontWeight: '600', color: FOREST, fontFamily: SERIF }}>{averageRating}/5</div>
                <div style={{ fontSize: '10px', color: '#9b9788', marginTop: '2px', fontFamily: SANS }}>Average guest rating</div>
              </div>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '22px', fontWeight: '600', color: FOREST, fontFamily: SERIF }}>{feedback.length}</div>
                <div style={{ fontSize: '10px', color: '#9b9788', marginTop: '2px', fontFamily: SANS }}>Verified reviews</div>
              </div>
            </div>
          )}
        </Reveal>

        {loading ? (
          <div className="testimonial-loading-grid" role="status" aria-label="Loading guest feedback">
            {[0, 1, 2].map(index => (
              <div key={index} style={{ background: PAPER, borderRadius: '4px', padding: '22px', border: `1px solid ${LINE}`, width: '280px', boxSizing: 'border-box' }}>
                <Skeleton className="mb-3 h-5 w-24 rounded-sm" />
                <Skeleton className="mb-3 h-4 w-20" />
                <Skeleton className="mb-2 h-3 w-full" />
                <Skeleton className="mb-2 h-3 w-11/12" />
                <Skeleton className="mb-5 h-3 w-3/4" />
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', borderTop: `1px solid ${LINE}`, paddingTop: '12px' }}>
                  <Skeleton className="size-9 rounded-full" />
                  <div style={{ display: 'grid', gap: '6px' }}>
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-2.5 w-16" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div role="status" style={{ textAlign: 'center', padding: '54px 20px', color: '#8b8977', fontFamily: SANS, fontSize: '13px' }}>
            Verified guest feedback is temporarily unavailable.
          </div>
        ) : feedback.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '54px 20px', color: '#8b8977', fontFamily: SANS, fontSize: '13px' }}>
            No verified guest feedback is available yet. Be the first to share your experience.
          </div>
        ) : (
          <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', maxHeight: '660px', overflow: 'hidden', WebkitMaskImage: 'linear-gradient(to bottom, transparent, black 16%, black 84%, transparent)', maskImage: 'linear-gradient(to bottom, transparent, black 16%, black 84%, transparent)' }}>
            {columns.map((items, index) => items.length > 0 && (
              <div
                key={index}
                className={index === 1 ? 'testi-col-md' : index === 2 ? 'testi-col-lg' : ''}
                onMouseEnter={() => setHoveredCol(index)}
                onMouseLeave={() => setHoveredCol(null)}
                style={{ flexShrink: 0 }}
              >
                <TestimonialColumn items={items} duration={[18000, 22000, 20000][index]} paused={hoveredCol === index} />
              </div>
            ))}
          </div>
        )}

        <style>{`
          .testimonial-loading-grid { display: grid; grid-template-columns: repeat(3, 280px); justify-content: center; gap: 16px; }
          .testi-col-md { display: flex; }
          .testi-col-lg { display: flex; }
          @media (max-width: 700px)  { .testi-col-md { display: none !important; } .testi-col-lg { display: none !important; } }
          @media (max-width: 1023px) { .testi-col-lg { display: none !important; } }
          @media (max-width: 900px) { .testimonial-loading-grid { grid-template-columns: repeat(2, 280px); } .testimonial-loading-grid > :last-child { display: none; } }
          @media (max-width: 700px) { .testimonial-loading-grid { grid-template-columns: minmax(0, 280px); } .testimonial-loading-grid > :not(:first-child) { display: none; } }
        `}</style>
      </div>
    </div>
  );
};

/* ─────────────────────────────────────────────
   STATIC CONTENT
───────────────────────────────────────────── */
/* ─────────────────────────────────────────────
   MAIN HOME COMPONENT
───────────────────────────────────────────── */
export default function Home() {
  const navigate = useNavigate();
  const { available: resortAvailable, error: availabilityError, loading: availabilityLoading } = useResortAvailability();
  const canBook = resortAvailable && !availabilityLoading && !availabilityError;
  const [rooms, setRooms] = useState([]);
  const [newsArticles, setNewsArticles] = useState([]);
  const [newsError, setNewsError] = useState('');
  const [scrollY, setScrollY] = useState(0);
  const [heroIn, setHeroIn] = useState(false);
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [newsletterStatus, setNewsletterStatus] = useState('');
  const [newsletterError, setNewsletterError] = useState('');
  const [newsletterSubmitting, setNewsletterSubmitting] = useState(false);
  const reduceMotionRef = useRef(false);

  const subscribeToNewsletter = async event => {
    event.preventDefault();
    setNewsletterStatus('');
    setNewsletterError('');
    setNewsletterSubmitting(true);
    try {
      const response = await fetch('/api/newsletter-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newsletterEmail.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not subscribe. Please try again.');
      setNewsletterStatus(data.status === 'already-subscribed'
        ? 'This email is already subscribed to resort updates.'
        : 'Thank you for subscribing. Resort news will arrive in your inbox.');
      setNewsletterEmail('');
    } catch (error) {
      setNewsletterError(error.message || 'Could not subscribe. Please try again.');
    } finally {
      setNewsletterSubmitting(false);
    }
  };

  useEffect(() => {
    reduceMotionRef.current = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const t = setTimeout(() => setHeroIn(true), reduceMotionRef.current ? 0 : 80);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const fetchRooms = async () => {
      const list = await loadPublicRooms().catch(() => []);
      setRooms(list.filter(r => ['vacant', 'available'].includes(String(r.status || '').toLowerCase())));
    };
    fetchRooms();

    const fetchNews = async () => {
      try {
        const newsQuery = query(
          collection(db, 'news'),
          where('status', '==', 'published'),
          limit(3)
        );
        const snap = await getDocs(newsQuery);
        const articles = snap.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
        setNewsArticles(articles);
        setNewsError('');
        // "All news" on an article page comes back to this section.
        if (window.location.hash === '#news') setTimeout(() => document.getElementById('news')?.scrollIntoView({ behavior: 'smooth' }), 400);
      } catch (err) {
        console.error('Failed to load news:', err);
        setNewsError('News is temporarily unavailable. Please check the Firestore news read rule.');
      }
    };
    fetchNews();

    const handleScroll = () => setScrollY(window.scrollY);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <div style={{ fontFamily: SANS, background: PAPER, minHeight: '100vh', overflowX: 'clip', opacity: heroIn ? 1 : 0, transition: 'opacity 0.6s ease-out' }}>
      <style>{`
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { animation-duration: 0.001ms !important; transition-duration: 0.001ms !important; }
        }
        @media (max-width: 700px) {
          /* The hero grows with its text on phones (large phone text sizes
             used to cut off the last button). The photos stay behind it. */
          .lk-home-hero { height: auto !important; min-height: 0 !important; }
          .lk-home-hero-content { position: relative !important; inset: auto !important; align-items: center !important; padding: 108px 18px 34px !important; box-sizing: border-box; }
          .lk-home-hero-content > div { width: 100%; max-width: 560px !important; }
          .lk-home-eyebrow { font-size: 10.5px !important; letter-spacing: 0.14em !important; margin-bottom: 10px !important; }
          .lk-home-hero h1 { font-size: clamp(30px, 9vw, 38px) !important; line-height: 1.05 !important; margin-top: 0 !important; margin-bottom: 12px !important; }
          .lk-home-hero-content p { font-size: 13.5px !important; line-height: 1.6 !important; margin-bottom: 16px !important; }
          .lk-home-hero-content .occupancy-glass { font-size: 11.5px !important; padding: 7px 12px !important; margin-bottom: 18px !important; }
          .lk-home-hero-ctas { gap: 8px !important; }
          .lk-home-hero-ctas button { padding: 12px 14px !important; font-size: 11.5px !important; justify-content: center; }
          .lk-home-hero-ctas .lk-hero-book { flex: 1 1 auto; }
          .lk-home-hero-ctas .lk-hero-story { flex: 0 1 auto; }
          /* "Already booked?" becomes a quiet text link. */
          .lk-home-hero-ctas .lk-hero-mine { flex-basis: 100%; background: none !important; border: none !important; padding: 6px 0 0 !important; text-align: center; text-transform: none !important; letter-spacing: 0.01em !important; font-weight: 500 !important; font-size: 12.5px !important; text-decoration: underline; text-underline-offset: 3px; justify-content: center; }
          .lk-home-rating { display: none !important; }
          /* Stats: a 2 × 2 grid on phones instead of one tall column. */
          .lk-home-stats { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; gap: 0 !important; }
          .lk-home-stats > div { padding: 22px 10px !important; border-right: none !important; border-bottom: 1px solid #E3DCC5; }
          .lk-home-stats > div:nth-child(odd) { border-right: 1px solid #E3DCC5 !important; }
          .lk-home-stats > div:nth-child(n+3) { border-bottom: none; }
          .lk-home-stats > div > div:first-child { font-size: 26px !important; }
          .lk-est-badge { right: 12px !important; bottom: -18px !important; padding: 12px 16px !important; }
          /* Room categories: one compact row under the hero instead of a tall
             overlapping box. */
          .lk-home-categories { margin-top: 16px !important; }
          .lk-home-categories .responsive-grid-5 { grid-template-columns: repeat(5, minmax(0, 1fr)) !important; }
          .lk-home-cat { padding: 14px 4px !important; gap: 6px !important; border-right: 1px solid rgba(255,255,255,0.12) !important; }
          .lk-home-cat:last-child { border-right: none !important; }
          .lk-home-cat i { font-size: 19px !important; }
          .lk-home-cat span { font-size: 9.5px !important; line-height: 1.3 !important; }
        }
        @media (max-width: 390px) {
          .lk-home-hero { min-height: 620px !important; }
          .lk-home-hero-content { padding-left: 17px !important; padding-right: 17px !important; }
          .lk-home-rating { display: none !important; }
        }
      `}</style>

      {/* HERO */}
      <div className="lk-home-hero" style={{ position: 'relative', height: '92vh', minHeight: '600px', overflow: 'hidden' }}>
        {/* Auto-playing photo slideshow. Dots and pause button are hidden so they
            don't cover the hero buttons on phones. */}
        <HeroSlider offsetY={Math.min(scrollY, 800) * -0.1} showControls={false} />
        <div style={{ position: 'absolute', inset: 0, zIndex: 1, pointerEvents: 'none', background: 'linear-gradient(180deg, rgba(20,25,15,0.55) 0%, rgba(20,25,15,0.35) 45%, rgba(20,25,15,0.7) 100%)' }} />

        <div className="lk-home-hero-content" style={{ position: 'absolute', inset: 0, zIndex: 2, pointerEvents: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '0 60px' }}>
          <div style={{ maxWidth: '860px', pointerEvents: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div className="lk-home-eyebrow" style={{
              fontSize: '15px', color: '#fff', fontWeight: '400', letterSpacing: '0.2em', textTransform: 'uppercase', marginBottom: '16px', fontFamily: SANS, textShadow: '0 1px 10px rgba(0,0,0,0.35)',
              opacity: heroIn ? 1 : 0, transform: heroIn ? 'translateY(0)' : 'translateY(14px)', transition: 'opacity 0.9s cubic-bezier(0.16,1,0.3,1), transform 0.9s cubic-bezier(0.16,1,0.3,1)',
            }}>Welcome to Lawiswis Kawayan</div>
            <h1 style={{
              color: '#fff', fontSize: '50px', fontWeight: '400', lineHeight: 1.15, marginBottom: '22px', fontFamily: SERIF, textShadow: '0 2px 18px rgba(0,0,0,0.35)',
              opacity: heroIn ? 1 : 0, transform: heroIn ? 'translateY(0)' : 'translateY(18px)',
              transition: 'opacity 0.9s cubic-bezier(0.16,1,0.3,1) 100ms, transform 0.9s cubic-bezier(0.16,1,0.3,1) 100ms',
            }}>
              The Murmur of Bamboo,<br />an Hour from Manila
            </h1>
            <p style={{
              color: 'rgba(255,255,255,0.88)', fontSize: '16px', lineHeight: '1.8', margin: '0 0 30px', maxWidth: '560px', fontFamily: SANS,
              opacity: heroIn ? 1 : 0, transform: heroIn ? 'translateY(0)' : 'translateY(18px)',
              transition: 'opacity 0.9s cubic-bezier(0.16,1,0.3,1) 220ms, transform 0.9s cubic-bezier(0.16,1,0.3,1) 220ms',
            }}>
              An 18-year-old garden hideaway with 32 cozy rooms, quiet pools, and bamboo-shaded grounds — where work and play sit comfortably side by side.
            </p>
            <OccupancyBadge style={{ marginBottom: '24px' }} />
            <div style={{
              display: 'flex', flexWrap: 'wrap', gap: '14px 28px', justifyContent: 'center', alignItems: 'center',
              opacity: heroIn ? 1 : 0, transform: heroIn ? 'translateY(0)' : 'translateY(18px)',
              transition: 'opacity 0.9s cubic-bezier(0.16,1,0.3,1) 340ms, transform 0.9s cubic-bezier(0.16,1,0.3,1) 340ms',
            }} className="lk-home-hero-ctas">
              <button className="lk-hero-book lk-outline-light" disabled={!canBook} onClick={openBookingTypeModal}
                style={{ background: BRASS, color: '#fff', border: 'none', borderRadius: '3px', padding: '15px 32px', fontSize: '12.5px', fontWeight: '600', letterSpacing: '0.05em', cursor: canBook ? 'pointer' : 'not-allowed', opacity: canBook ? 1 : 0.65, fontFamily: SANS, display: 'flex', alignItems: 'center', gap: '10px', transition: 'transform 0.35s cubic-bezier(0.16,1,0.3,1)' }}
                onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-2px)'}
                onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}>
                {canBook ? 'Book your stay' : availabilityLoading ? 'CHECKING AVAILABILITY' : availabilityError ? 'BOOKING STATUS UNAVAILABLE' : 'RESERVATIONS TEMPORARILY CLOSED'}
              </button>
              <button className="lk-hero-story lk-discover lk-discover-light" onClick={() => navigate('/about-us')}
                style={{ background: 'transparent', color: '#fff', border: '1.5px solid rgba(255,255,255,0.5)', borderRadius: '3px', padding: '15px 30px', fontSize: '12.5px', fontWeight: '600', letterSpacing: '0.05em', cursor: 'pointer', fontFamily: SANS }}>
                Our story
              </button>
              <button className="lk-hero-mine lk-discover lk-discover-light" onClick={() => navigate('/my-bookings')}
                style={{ background: 'rgba(255,255,255,0.12)', color: '#fff', border: '1px solid rgba(255,255,255,0.6)', borderRadius: '3px', padding: '15px 20px', fontSize: '12px', fontWeight: '600', letterSpacing: '0.035em', textTransform: 'uppercase', cursor: 'pointer', fontFamily: SANS }}>
                <span className="lk-hero-mine-text">Already booked? View my bookings</span>
              </button>
            </div>
          </div>
        </div>

        <div className="lk-home-rating" style={{
          position: 'absolute', bottom: '36px', right: '60px', background: 'rgba(255,255,255,0.95)', borderRadius: '4px', padding: '14px 20px',
          opacity: heroIn ? 1 : 0, transform: heroIn ? 'translateY(0)' : 'translateY(18px)',
          transition: 'opacity 0.9s cubic-bezier(0.16,1,0.3,1) 460ms, transform 0.9s cubic-bezier(0.16,1,0.3,1) 460ms',
        }}>
          <div style={{ fontSize: '20px', fontWeight: '600', color: FOREST, fontFamily: SERIF }}>4.9 ★</div>
          <div style={{ fontSize: '10px', color: '#6b6a5c', marginTop: '2px', fontFamily: SANS }}>from 1,200+ reviews</div>
        </div>
      </div>

      {/* STORY — tall photo on the left; title, text, a link and two photo
          cards on the right (hotel-style editorial layout). */}
      <section className="lk-mbs lk-mbs-story">
        <Reveal y={24}>
          <img className="lk-mbs-tall" src={photos.about} alt="The bamboo gardens of Lawiswis Kawayan" loading="lazy" decoding="async" />
        </Reveal>
        <Reveal delay={80}>
          <h2 className="lk-mbs-title">The murmur of bamboo</h2>
          <p className="lk-mbs-text">
            Our name comes from a song our founder's late father used to sing. Since 2006, this garden hideaway in Calumpit, Bulacan, an hour from Manila, has welcomed families, friends and company teams to 32 rooms among the bamboo.
          </p>
          <button type="button" className="lk-mbs-link" onClick={() => navigate('/about-us')}>Discover more</button>
          <div className="lk-mbs-pair">
            {[
              { img: photos.halimuyak, title: 'Regular rooms', path: '/rooms?category=Regular%20Rooms' },
              { img: photos.paraiso, title: 'Suite rooms', path: '/rooms?category=Suite%20Rooms' },
            ].map(card => (
              <button key={card.title} type="button" className="lk-mbs-card" onClick={() => navigate(card.path)}>
                <img src={card.img} alt="" loading="lazy" decoding="async" />
                <span className="lk-mbs-card-title">{card.title}</span>
                <span className="lk-mbs-link">View details</span>
              </button>
            ))}
          </div>
        </Reveal>
      </section>

      {/* TWO FEATURES side by side */}
      <section className="lk-mbs lk-mbs-duo">
        {[
          { img: photos.pool1, title: 'Pools & gardens', text: 'Three pools, shaded lawns and quiet corners under the bamboo. Spend the day in the water, then slow down with a massage at the spa.', path: '/amenities' },
          { img: photos.mainVilla, title: 'Gather together', text: 'Reunions, birthdays and company outings: group packages for 15 to 250 guests, the Main Villa for up to 25, and a function hall for 150+.', path: '/corporate-booking' },
        ].map((item, index) => (
          <Reveal key={item.title} delay={index * 80}>
            <article className="lk-mbs-feature">
              <img src={item.img} alt="" loading="lazy" decoding="async" />
              <h2 className="lk-mbs-title">{item.title}</h2>
              <p className="lk-mbs-text">{item.text}</p>
              <button type="button" className="lk-mbs-link" onClick={() => navigate(item.path)}>Discover more</button>
            </article>
          </Reveal>
        ))}
      </section>

      {/* STACKED PANELS — full-screen photos that slide up over each other
          (smooth scrolling on this page). */}
      <SmoothScroll panels={[
        { image: stackPhotos.pool, kicker: 'Swim · rest · repeat', title: 'Three pools under the bamboo', text: 'Umbrella huts, cabanas and a poolside bar for lounging between dips.', action: { label: 'See the amenities', onClick: () => navigate('/amenities') } },
        { image: stackPhotos.evening, kicker: 'After dark', title: 'Bonfire nights & movies', text: 'S’mores by the fire and films under the stars, when the garden is at its quietest.', action: { label: 'Things to do', onClick: () => navigate('/amenities') } },
        { image: stackPhotos.villa, kicker: 'Bring everyone', title: 'Room for the whole group', text: 'Group packages for 15 to 250 guests, with rooms if you need them.', action: { label: 'Group packages', onClick: () => navigate('/corporate-booking') } },
      ]} />

      {/* AMENITIES */}
      <section className="lk-mbs lk-mbs-head" style={{ paddingTop: 110 }}>
        <Reveal>
          <h2 className="lk-mbs-title">Explore the grounds</h2>
          <p className="lk-mbs-text">Pools, a function hall, bonfire evenings, a garden café and a quiet spa, all within the bamboo gardens.</p>
          <button type="button" className="lk-mbs-link" onClick={() => navigate('/amenities')}>All amenities</button>
        </Reveal>
      </section>
      <div style={{ paddingBottom: '90px' }}>
        <ServiceCarousel services={AMENITY_GROUPS} label="Resort amenities" />
      </div>

      {/* ROOMS */}
      <section className="lk-mbs lk-mbs-head">
        <Reveal>
          <h2 className="lk-mbs-title">Rooms & suites</h2>
          <p className="lk-mbs-text">From a room for two to the Main Villa for twenty-five.</p>
          <button type="button" className="lk-mbs-link" onClick={() => navigate('/rooms')}>View all rooms</button>
        </Reveal>
      </section>
      <div className="section-container" style={{ margin: '0 auto 100px' }}>
        {rooms.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '70px', color: '#8b8977', fontFamily: SANS, fontSize: '13px' }}>No rooms available right now — check back soon.</div>
        ) : (
          <RoomCarousel
            rooms={rooms.map(decorateRoom)}
            colors={{ FOREST, MOSS, BRASS, INK, LINE, PAPER, SERIF, SANS }}
            canBook={canBook}
            bookLabel={canBook ? 'BOOK NOW' : availabilityLoading ? 'CHECKING' : availabilityError ? 'UNAVAILABLE' : 'CLOSED'}
            onBook={room => navigate(`/book?room=${encodeURIComponent(room.id)}&type=personal`)}
            onView={() => navigate('/rooms')}
          />
        )}
      </div>

      {/* TWO MORE FEATURES */}
      <section className="lk-mbs lk-mbs-duo">
        {[
          { img: photos.dining1, title: 'Garden dining', text: 'Coffee, meals and merienda at the garden café, with plated meals or a buffet for groups.', path: '/amenities' },
          { img: photos.alfresco, title: 'Evenings outdoors', text: 'Bonfire nights and open-air movies under the bamboo, when the garden is at its quietest.', path: '/amenities' },
        ].map((item, index) => (
          <Reveal key={item.title} delay={index * 80}>
            <article className="lk-mbs-feature">
              <img src={item.img} alt="" loading="lazy" decoding="async" />
              <h2 className="lk-mbs-title">{item.title}</h2>
              <p className="lk-mbs-text">{item.text}</p>
              <button type="button" className="lk-mbs-link" onClick={() => navigate(item.path)}>Discover more</button>
            </article>
          </Reveal>
        ))}
      </section>

      {/* TESTIMONIALS */}
      <TestimonialsSection />

      {/* BOOK — a quiet centred invitation */}
      <section className="lk-mbs lk-mbs-head lk-mbs-cta">
        <Reveal>
          <h2 className="lk-mbs-title">Ready for your Bulacan getaway?</h2>
          <p className="lk-mbs-text">An hour from Manila, a world away from the city.</p>
          <button type="button" className="lk-mbs-solid" disabled={!canBook} onClick={openBookingTypeModal}>
            {canBook ? 'Book your stay' : availabilityLoading ? 'Checking availability' : availabilityError ? 'Booking status unavailable' : 'Reservations temporarily closed'}
          </button>
        </Reveal>
      </section>

      {/* NEWS */}
      <div id="news" className="section-container" style={{ margin: '100px auto', scrollMarginTop: '90px' }}>
        <Reveal>
          <div className="lk-mbs-head" style={{ padding: '0 0 40px' }}>
            <h2 className="lk-mbs-title">From the resort</h2>
            <p className="lk-mbs-text">News, stories and what's on at Lawiswis Kawayan.</p>
            <a href="https://lawiswiskawayanresort.com/" target="_blank" rel="noopener noreferrer" className="lk-mbs-link">Visit our website</a>
          </div>
        </Reveal>
        {newsError ? (
          <div style={{ textAlign: 'center', padding: '70px', background: CREAM, borderRadius: '6px', color: '#8b8977', fontFamily: SANS, fontSize: '13px' }}>{newsError}</div>
        ) : newsArticles.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '70px', background: CREAM, borderRadius: '6px', color: '#8b8977', fontFamily: SANS, fontSize: '13px' }}>No news posted right now — check back soon.</div>
        ) : (
          <div className="responsive-grid-3" style={{ gap: '24px' }}>
            {newsArticles.map((b, i) => (
              <Link key={b.id} to={`/news/${b.id}`} className="lk-mbs-news"
                style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}>
                <div style={{ aspectRatio: '16 / 10', overflow: 'hidden' }}>
                  <img src={safeHttpUrl(b.imageUrl) ? optimizeImage(b.imageUrl, IMAGE_WIDTHS.card) : newsFallbackPhotos[i % newsFallbackPhotos.length]} alt={b.title} loading="lazy" decoding="async" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
                <div style={{ padding: '18px 0 0' }}>
                  <span className="lk-mbs-kicker">{b.category || 'News'}</span>
                  <div className="lk-mbs-card-title" style={{ margin: '8px 0 14px' }}>{b.title}</div>
                  <span className="lk-mbs-link">Read more</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* NEWSLETTER */}
      <div style={{ borderTop: `1px solid ${LINE}`, padding: '80px 0' }}>
        <Reveal>
          <div className="section-container lk-mbs-head" style={{ maxWidth: '600px', margin: '0 auto', padding: 0 }}>
            <h2 className="lk-mbs-title">Stay in touch</h2>
            <p className="lk-mbs-text" style={{ marginBottom: 26 }}>Resort updates, promos and stories, straight to your inbox.</p>
            <form onSubmit={subscribeToNewsletter} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', maxWidth: '480px', margin: '0 auto' }}>
              <label htmlFor="newsletter-email" style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0,0,0,0)', whiteSpace: 'nowrap', border: 0 }}>Email address</label>
              <input id="newsletter-email" name="email" type="email" required maxLength={254} placeholder="Enter your email address" value={newsletterEmail}
                onChange={event => setNewsletterEmail(event.target.value)}
                style={{ flex: '1 1 240px', minWidth: '180px', border: 0, borderBottom: '1px solid #1f201b', borderRadius: 0, padding: '13px 4px', fontSize: '14px', outline: 'none', fontFamily: SANS, background: 'transparent', transition: 'border-color 0.3s' }}
                onFocus={e => e.currentTarget.style.borderColor = FOREST}
                onBlur={e => e.currentTarget.style.borderColor = '#1f201b'} />
              <button type="submit" disabled={newsletterSubmitting} style={{ background: '#1f201b', color: '#fff', border: 'none', borderRadius: 0, padding: '13px 26px', fontSize: '12px', fontWeight: '400', letterSpacing: '0.18em', cursor: newsletterSubmitting ? 'wait' : 'pointer', opacity: newsletterSubmitting ? 0.7 : 1, fontFamily: SANS, whiteSpace: 'nowrap' }}>
                {newsletterSubmitting ? 'SUBSCRIBING…' : 'SUBSCRIBE'}
              </button>
            </form>
            {newsletterStatus && <p role="status" style={{ margin: '14px auto 0', maxWidth: 480, color: FOREST, font: `12px/1.6 ${SANS}` }}>{newsletterStatus}</p>}
            {newsletterError && <p role="alert" style={{ margin: '14px auto 0', maxWidth: 480, color: '#b91c1c', font: `12px/1.6 ${SANS}` }}>{newsletterError}</p>}
          </div>
        </Reveal>
      </div>

      <style>{`
        /* Hotel-style editorial layout: white page, big photos, uppercase
           titles, light text and underlined uppercase links. */
        .lk-mbs { max-width: 1180px; margin: 0 auto; padding: 100px 40px; box-sizing: border-box; color: #1f201b; }
        .lk-mbs-title { margin: 0 0 18px; font: 400 clamp(24px, 2.6vw, 34px)/1.2 'Marcellus', serif !important; letter-spacing: .08em !important; text-transform: uppercase; color: #1f201b; }
        .lk-mbs-text { margin: 0 0 26px; max-width: 640px; font: 300 16px/1.75 'Jost', sans-serif; letter-spacing: .02em; color: #3d3f36; }
        .lk-mbs-link { display: inline-block; border: 0; border-bottom: 1px solid #1f201b; background: none; padding: 10px 20px; color: #1f201b; font: 400 14px 'Jost', sans-serif; letter-spacing: .18em; text-transform: uppercase; text-decoration: none; cursor: pointer; transition: opacity .2s; }
        .lk-mbs-link:hover { opacity: .6; }
        .lk-mbs-solid { border: 1px solid #1f201b; background: #1f201b; color: #fff; padding: 15px 34px; font: 400 13px 'Jost', sans-serif; letter-spacing: .18em; text-transform: uppercase; cursor: pointer; }
        .lk-mbs-solid:hover:not(:disabled) { background: transparent; color: #1f201b; }
        .lk-mbs-solid:disabled { opacity: .5; cursor: not-allowed; }
        .lk-mbs-kicker { font: 300 12px 'Jost', sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #8a8b80; }
        .lk-mbs-story { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 40px; align-items: start; }
        .lk-mbs-tall { width: 100%; aspect-ratio: 4 / 5; object-fit: cover; display: block; }
        .lk-mbs-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px; margin-top: 44px; }
        .lk-mbs-card { display: grid; justify-items: start; gap: 14px; border: 0; background: none; padding: 0; text-align: left; cursor: pointer; color: #1f201b; }
        .lk-mbs-card img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; transition: opacity .25s; }
        .lk-mbs-card:hover img { opacity: .85; }
        .lk-mbs-card-title { font: 400 17px/1.4 'Jost', sans-serif; letter-spacing: .16em; text-transform: uppercase; color: #1f201b; }
        .lk-mbs-card .lk-mbs-link { padding: 8px 20px; }
        .lk-mbs-duo { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 40px; padding-top: 0; }
        .lk-mbs-duo > div:nth-child(2) { padding-top: 0; }
        .lk-mbs-feature img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; display: block; margin-bottom: 36px; }
        .lk-mbs-duo > div:nth-child(2) .lk-mbs-feature img { aspect-ratio: 4 / 3.1; }
        .lk-mbs-head { text-align: center; padding-bottom: 44px; }
        .lk-mbs-head .lk-mbs-text { margin-left: auto; margin-right: auto; }
        .lk-mbs-cta { border-top: 1px solid ${LINE}; }
        .lk-mbs-news img { transition: opacity .25s; }
        .lk-mbs-news:hover img { opacity: .85; }
        @media (max-width: 900px) {
          .lk-mbs { padding: 70px 22px; }
          .lk-mbs-story, .lk-mbs-duo { grid-template-columns: 1fr; gap: 50px; }
          .lk-mbs-duo { padding-top: 0; }
          .lk-mbs-duo > div:nth-child(2) .lk-mbs-feature img { aspect-ratio: 16 / 9; }
        }
        @media (max-width: 560px) {
          .lk-mbs-pair { grid-template-columns: 1fr; gap: 34px; }
          .lk-mbs-text { font-size: 15px; }
          .lk-mbs-link { font-size: 12px; padding: 9px 14px; letter-spacing: .14em; }
        }
      `}</style>
    </div>
  );
}