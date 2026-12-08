// Turns on the offline file cache (src/service-worker.js) on the live site.
// Not used while developing (npm start), so code changes show straight away.
//
// The cache means a page keeps running the version it was opened with. When a
// new version has been deployed and taken over, the page reloads by itself if
// it is in the background, was only just opened, or is a guest page where
// nobody is filling in a form. Otherwise (a staff page in use) it shows a small "Reload"
// bar, so nobody loses what they are typing. It also checks for a new version
// every 30 minutes and whenever the tab is opened again.
const CHECK_EVERY_MS = 30 * 60 * 1000;
const JUST_OPENED_MS = 20 * 1000;
const openedAt = Date.now();

// Staff pages and guest pages with forms (a half-filled booking must not be lost).
const isStaffPage = () => /^\/(admin|receptionist|staff|housekeep|book|corporate-booking|my-bookings|booking-check|contact|feedback|chat)/.test(window.location.pathname);
const isTyping = () => {
  const el = document.activeElement;
  return Boolean(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable));
};
const canReloadNow = () => document.visibilityState === 'hidden'
  || Date.now() - openedAt < JUST_OPENED_MS
  || (!isStaffPage() && !isTyping());

function showUpdateBar() {
  if (document.getElementById('lkgr-update-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'lkgr-update-bar';
  bar.setAttribute('role', 'status');
  bar.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:12px;'
    + 'max-width:calc(100% - 24px);box-sizing:border-box;padding:10px 12px 10px 16px;border-radius:12px;background:#22261b;color:#fff;'
    + 'font:500 13px/1.4 Poppins,Inter,system-ui,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.3)';
  const text = document.createElement('span');
  text.textContent = 'A new version of the website is ready.';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Reload';
  button.style.cssText = 'border:0;border-radius:8px;padding:7px 14px;background:#d4f550;color:#22261b;font:700 12.5px Poppins,Inter,system-ui,sans-serif;cursor:pointer';
  button.addEventListener('click', () => window.location.reload());
  bar.append(text, button);
  document.body.appendChild(bar);
}

export function register() {
  if (process.env.NODE_ENV !== 'production' || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // Only an update (not the very first install) should prompt a reload.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let handled = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || handled) return;
    handled = true;
    if (canReloadNow()) window.location.reload();
    else showUpdateBar();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${process.env.PUBLIC_URL}/service-worker.js`).then(registration => {
      const check = () => registration.update().catch(() => {});
      setInterval(check, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
      });
    }).catch(error => {
      console.warn('Offline support could not be turned on:', error);
    });
  });
}
