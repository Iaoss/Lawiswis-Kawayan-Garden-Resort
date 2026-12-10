import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import RequireStaffRoute from './admin/components/RequireStaffRoute';
import ForcePasswordChange from './admin/components/ForcePasswordChange';
import { RequireFeature } from './admin/lib/useStaffAccess';
import Home from './client/pages/Home';
import ClientLayout from './client/components/ClientLayout';
import { AppDialogHost } from './components/ui/app-dialog';
import { IS_TEST_SITE } from './firebase/firebase';
import { checkReservationPayment } from './lib/paymongo';
import './fonts.css';

// Pages load on demand, so guests never download the staff portal code.
const Login = lazy(() => import('./admin/pages/Login'));
const AdminDashboard = lazy(() => import('./admin/pages/Dashboard'));
const RoomManagement = lazy(() => import('./admin/pages/RoomManagement'));
const Housekeeping = lazy(() => import('./admin/pages/Housekeeping'));
const WalkIn = lazy(() => import('./admin/pages/WalkIn'));
const Reservations = lazy(() => import('./admin/pages/Reservations'));
const PhoneDisplay = lazy(() => import('./admin/pages/PhoneDisplay'));
const Billing = lazy(() => import('./admin/pages/Billing'));
const PaymentTransactions = lazy(() => import('./admin/pages/PaymentTransactions'));
const CustomerManagement = lazy(() => import('./admin/pages/CustomerManagement'));
const ReservationHistory = lazy(() => import('./admin/pages/ReservationHistory'));
const Reports = lazy(() => import('./admin/pages/Reports'));
const UserManagement = lazy(() => import('./admin/pages/UserManagement'));
const Feedback = lazy(() => import('./admin/pages/Feedback'));
const ContactInquiries = lazy(() => import('./admin/pages/ContactInquiries'));
const CancellationPolicy = lazy(() => import('./admin/pages/CancellationPolicy'));
const Messages = lazy(() => import('./admin/pages/Messages'));
const ReceptionistDashboard = lazy(() => import('./admin/pages/ReceptionistDashboard'));
const Rooms = lazy(() => import('./client/pages/Rooms'));
const BookRoom = lazy(() => import('./client/pages/BookRoom'));
const BookingWizard = lazy(() => import('./client/pages/BookingWizard'));
const BookingHistory = lazy(() => import('./client/pages/BookingHistory'));
const BookingCheck = lazy(() => import('./client/pages/BookingCheck'));
const GuestChat = lazy(() => import('./client/pages/Chat'));
const About = lazy(() => import('./client/pages/About'));
const Contact = lazy(() => import('./client/pages/Contact'));
const BookingTypeSelection = lazy(() => import('./client/pages/BookingTypeSelection'));
const CorporateBooking = lazy(() => import('./client/pages/CorporateBooking'));
const CottageBooking = lazy(() => import('./client/pages/CottageBooking'));
const Amenities = lazy(() => import('./client/pages/Amenities'));
const Certifications = lazy(() => import('./client/pages/Certifications'));
const CustomerCarePage = lazy(() => import('./client/pages/CustomerCarePage'));
const FeedbackForm = lazy(() => import('./client/pages/FeedbackForm'));
const NewsArticle = lazy(() => import('./client/pages/NewsArticle'));
const Settings = lazy(() => import('./admin/pages/Settings'));
const NewsManagement = lazy(() => import('./admin/pages/NewsManagement.js'));
const Email = lazy(() => import('./admin/pages/Email.js'));
const PromoCodes = lazy(() => import('./admin/pages/PromoCodes'));
const ActivityLog = lazy(() => import('./admin/pages/ActivityLog'));

// Opening another page (e.g. "Book room") starts at the top, not wherever
// the previous page was scrolled to.
// Which font set a page uses (see fonts.css): the staff portal or the guest website.
const fontAreaOf = pathname => (/^\/(admin|receptionist|housekeeper)(\/|$)/.test(pathname) ? 'portal' : 'guest');
if (typeof document !== 'undefined') document.documentElement.setAttribute('data-area', fontAreaOf(window.location.pathname));

function ScrollToTopOnPageChange() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.documentElement.setAttribute('data-area', fontAreaOf(pathname));
  }, [pathname]);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  }, [pathname]);
  return null;
}

function PageLoading() {
  return (
    <div role="status" aria-live="polite" style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', color: '#6b7280', fontSize: '13px', fontFamily: "'Inter', sans-serif" }}>
      Loading…
    </div>
  );
}

function BookingPaymentResult() {
  const navigate = useNavigate();
  const cancelled = window.location.pathname === '/payment/cancelled';
  const reservationId = new URLSearchParams(window.location.search).get('reservationId') || '';
  const bookingRef = reservationId ? reservationId.slice(0, 8).toUpperCase() : '';
  // Ask PayMongo directly whether the payment went through, a few times,
  // so the booking is confirmed even if PayMongo's notice is late.
  const [paymentCheck, setPaymentCheck] = useState(cancelled || !reservationId ? 'skip' : 'checking');
  useEffect(() => {
    if (cancelled || !reservationId) return undefined;
    let stopped = false;
    let timer;
    const waits = [0, 3000, 5000, 8000, 12000, 20000];
    const run = async attempt => {
      try {
        const result = await checkReservationPayment(reservationId);
        if (stopped) return;
        if (result.status === 'paid') { setPaymentCheck('paid'); return; }
      } catch {
        // try again below
      }
      if (stopped) return;
      if (attempt + 1 < waits.length) timer = setTimeout(() => run(attempt + 1), waits[attempt + 1]);
      else setPaymentCheck('pending');
    };
    run(0);
    return () => { stopped = true; clearTimeout(timer); };
  }, [cancelled, reservationId]);

  return (
    <main style={{ minHeight: '100vh', background: '#f7f8f5', display: 'grid', placeItems: 'center', padding: '24px', fontFamily: "'Poppins', sans-serif", color: '#1f2937' }}>
      <section style={{ width: '100%', maxWidth: '500px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '36px', textAlign: 'center' }}>
        <div style={{ width: '54px', height: '54px', margin: '0 auto 18px', borderRadius: '50%', background: cancelled ? '#fff7ed' : '#eaf4ec', color: cancelled ? '#b45309' : '#2f6b3f', display: 'grid', placeItems: 'center' }} aria-hidden="true">
          {cancelled ? '!' : <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4L19 6" /></svg>}
        </div>
        <h1 style={{ fontSize: '22px', margin: '0 0 10px', color: '#1a3a1a' }}>{cancelled ? 'Payment not completed' : 'Thank you for your booking'}</h1>
        <p style={{ fontSize: '13px', lineHeight: 1.7, color: '#6b7280', margin: '0 0 18px' }}>
          {cancelled ? 'Your payment was not completed. Your reservation request may remain pending while the resort reviews it.' : 'Your payment step is complete. The resort is processing your reservation details.'}
        </p>
        {bookingRef && <p style={{ margin: '0 0 18px', fontSize: '12px', color: '#374151' }}>Booking reference <strong>#{bookingRef}</strong></p>}
        {!cancelled && <p role="status" style={{ background: '#f0f7f0', color: '#355a42', borderRadius: '8px', padding: '14px', fontSize: '12px', lineHeight: 1.7, margin: '0 0 22px' }}>
          {paymentCheck === 'checking' && 'Confirming your payment with PayMongo…'}
          {paymentCheck === 'paid' && <><strong>Payment confirmed.</strong> Your receipt and booking confirmation are being sent to the email address you gave.</>}
          {(paymentCheck === 'pending' || paymentCheck === 'skip') && 'Your official booking receipt and confirmation details will be sent to the email address provided once the payment is confirmed.'}
        </p>}
        <button onClick={() => { navigate('/home'); }} style={{ background: '#1a3a1a', color: '#fff', border: 0, borderRadius: '8px', padding: '12px 18px', cursor: 'pointer', fontFamily: "'Poppins', sans-serif" }}>Return to resort website</button>
      </section>
    </main>
  );
}

function App() {
  return (
    <Router>
      {IS_TEST_SITE && (
        <div role="note" style={{ position: 'fixed', top: 0, left: '50%', transform: 'translateX(-50%)', zIndex: 3000, background: '#b91c1c', color: '#fff', font: "700 11px 'Poppins', sans-serif", letterSpacing: '.08em', padding: '3px 12px', borderRadius: '0 0 8px 8px', pointerEvents: 'none' }}>
          TEST SITE · test data and PayMongo test mode only
        </div>
      )}
      <ScrollToTopOnPageChange />
      <ForcePasswordChange />
      <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/admin/login" element={<Login />} />

        {/* Every /admin page is admin-only; receptionists use /receptionist. */}
        <Route path="/admin" element={<RequireStaffRoute allowedRoles={['admin']}><Outlet /></RequireStaffRoute>}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<RequireStaffRoute allowedRoles={['admin']}><AdminDashboard /></RequireStaffRoute>} />
          <Route path="rooms" element={<RoomManagement />} />
          <Route path="housekeeping" element={<Navigate to="/admin/rooms?section=housekeeping" replace />} />
          <Route path="promos" element={<RequireStaffRoute allowedRoles={['admin']}><PromoCodes /></RequireStaffRoute>} />
          <Route path="walkin" element={<WalkIn />} />
          <Route path="reservations" element={<Reservations />} />
          <Route path="phone-display" element={<PhoneDisplay />} />
          <Route path="billing" element={<Billing />} />
          <Route path="payments" element={<PaymentTransactions />} />
          <Route path="customers" element={<CustomerManagement />} />
          <Route path="history" element={<ReservationHistory />} />
          <Route path="reports" element={<Reports />} />
          <Route path="users" element={<UserManagement />} />
          <Route path="activity" element={<ActivityLog />} />
          <Route path="feedback" element={<Feedback />} />
          <Route path="contact-inquiries" element={<ContactInquiries />} />
          <Route path="cancellation" element={<CancellationPolicy />} />
          <Route path="messages" element={<Messages />} />
          <Route path="settings" element={<Settings />} />
          <Route path="email" element={<Email />} />
          <Route path="news" element={<RequireStaffRoute allowedRoles={['admin']}><NewsManagement /></RequireStaffRoute>} />
          <Route path="*" element={<Navigate to="/admin/dashboard" replace />} />
        </Route>

        <Route path="/receptionist" element={<RequireStaffRoute allowedRoles={['receptionist']}><Outlet /></RequireStaffRoute>}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<ReceptionistDashboard />} />
          <Route path="reservations" element={<Reservations />} />
          <Route path="phone-display" element={<PhoneDisplay />} />
          <Route path="walkin" element={<WalkIn />} />
          <Route path="rooms" element={<RoomManagement />} />
          <Route path="housekeeping" element={<Navigate to="/receptionist/rooms?section=housekeeping" replace />} />
          <Route path="billing" element={<Billing />} />
          <Route path="customers" element={<CustomerManagement />} />
          <Route path="history" element={<ReservationHistory />} />
          <Route path="messages" element={<Messages />} />
          {/* Booking Transactions was merged into Billing. */}
          <Route path="transactions" element={<Navigate to="/receptionist/billing" replace />} />
          <Route path="cancellation" element={<CancellationPolicy />} />
          <Route path="settings" element={<Settings />} />
          {/* Admin pages a receptionist can open only while an admin has given them access. */}
          <Route path="reports" element={<RequireFeature feature="reports"><Reports /></RequireFeature>} />
          <Route path="payments" element={<RequireFeature feature="payments"><PaymentTransactions /></RequireFeature>} />
          <Route path="feedback" element={<RequireFeature feature="feedback"><Feedback /></RequireFeature>} />
          <Route path="promos" element={<RequireFeature feature="promos"><PromoCodes /></RequireFeature>} />
          <Route path="news" element={<RequireFeature feature="news"><NewsManagement /></RequireFeature>} />
          <Route path="contact-inquiries" element={<RequireFeature feature="inquiries"><ContactInquiries /></RequireFeature>} />
          <Route path="activity" element={<RequireFeature feature="activity"><ActivityLog /></RequireFeature>} />
          <Route path="*" element={<Navigate to="/receptionist/dashboard" replace />} />
        </Route>

        <Route path="/housekeeper" element={<RequireStaffRoute allowedRoles={['housekeeper']}><Outlet /></RequireStaffRoute>}>
          <Route index element={<Navigate to="housekeeping" replace />} />
          <Route path="housekeeping" element={<Housekeeping />} />
          <Route path="*" element={<Navigate to="/housekeeper/housekeeping" replace />} />
        </Route>

        {/* Client Website */}
        <Route element={<ClientLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/home" element={<Home />} />
          <Route path="/rooms" element={<Rooms />} />
          <Route path="/booking-options" element={<BookingTypeSelection />} />
          <Route path="/corporate-booking" element={<CorporateBooking />} />
          <Route path="/book-cottage" element={<CottageBooking />} />
          <Route path="/book" element={<BookingWizard />} />
          <Route path="/book/:roomId" element={<BookRoom />} />
          <Route path="/my-bookings" element={<BookingHistory />} />
          <Route path="/booking-check" element={<BookingCheck />} />
          <Route path="/amenities" element={<Amenities />} />
          <Route path="/about-us" element={<About />} />
          <Route path="/certifications" element={<Certifications />} />
          <Route path="/news/:articleId" element={<NewsArticle />} />
          <Route path="/contact-us" element={<Contact />} />
          <Route path="/faqs" element={<CustomerCarePage pageKey="faqs" />} />
          <Route path="/safety-guidelines" element={<CustomerCarePage pageKey="safety-guidelines" />} />
          <Route path="/health-and-wellness" element={<CustomerCarePage pageKey="health-and-wellness" />} />
          <Route path="/cancellation-policy" element={<CustomerCarePage pageKey="cancellation-policy" />} />
          <Route path="/privacy-policy" element={<CustomerCarePage pageKey="privacy-policy" />} />
          <Route path="/terms-of-service" element={<CustomerCarePage pageKey="terms-of-service" />} />
          <Route path="/refund-policy" element={<Navigate to="/cancellation-policy" replace />} />
          <Route path="/about" element={<Navigate to="/about-us" replace />} />
          <Route path="/contact" element={<Navigate to="/contact-us" replace />} />
        </Route>
        <Route path="/feedback" element={<FeedbackForm />} />
        <Route path="/chat" element={<GuestChat />} />
        <Route path="/payment/success" element={<BookingPaymentResult />} />
        <Route path="/payment/cancelled" element={<BookingPaymentResult />} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
      </Suspense>
      <AppDialogHost />
    </Router>
  );
}

export default App;