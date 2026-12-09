import PillTabs, { FolderPanel } from '../components/PillTabs';
import { playNotificationSound } from '../lib/uiSounds';
import React, { useState, useEffect } from 'react';
import PageLayout from '../components/PageLayout';
import { useSettings, DEFAULT_SETTINGS, DASHBOARD_KEYS } from '../components/SettingsContext';
import { auth } from '../../firebase/firebase';
import QuickRepliesManager from '../components/QuickRepliesManager';
import CottageInventoryManager from '../components/CottageInventoryManager';
import ClosedDatesManager from '../components/ClosedDatesManager';
import AccessRequestPanel from '../components/AccessRequestPanel';
import ExtraFeesManager from '../components/ExtraFeesManager';
import { appConfirm } from '../../components/ui/app-dialog';
import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase/firebase';
import { staffApi } from '../lib/staffApi';
import { RECEPTIONIST_DASHBOARD_SECTIONS, getReceptionistSections } from '../../lib/receptionistDashboard';


const TABS = [
  { id: 'appearance',    label: 'Appearance',    icon: 'ti-palette' },
  { id: 'notifications', label: 'Alerts & security', icon: 'ti-bell' },
  { id: 'regional',      label: 'Regional',      icon: 'ti-world' },
  { id: 'dashboard',     label: 'Dashboard',     icon: 'ti-layout-dashboard' },
  { id: 'availability',  label: 'Resort Status', icon: 'ti-building-store' },
  { id: 'quickReplies',  label: 'Quick Replies', icon: 'ti-message-2-bolt' },
  // Receptionists only: ask an admin for extra access.
  { id: 'access',        label: 'Admin access',  icon: 'ti-key' },
];

// ── Sub-components live outside the page component so they are not
// redefined (and remounted) on every state change. ──────────────────
function Toggle({ value, onChange, t }) {
  return (
    <div onClick={() => onChange(!value)}
      style={{
        width: 44, height: 24, borderRadius: 999, cursor: 'pointer',
        background: value ? t.TOGGLE_ON : t.TOGGLE_OFF,
        position: 'relative', transition: 'background 0.2s', flexShrink: 0,
      }}>
      <div style={{
        position: 'absolute', top: 3, left: value ? 23 : 3,
        width: 18, height: 18, borderRadius: '50%',
        background: value ? t.ACCENT : '#fff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
        transition: 'left 0.2s, background 0.2s',
      }} />
    </div>
  );
}

function SettingRow({ icon, label, desc, children, t, last }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 0', borderBottom: last ? 'none' : `1px solid ${t.BORDER}`,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{
          width: 36, height: 36, borderRadius: 10, background: t.CARD2,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>
          <i className={`ti ${icon}`} style={{ fontSize: 17, color: t.TEXT }} />
        </div>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: t.TEXT }}>{label}</div>
          {desc && <div style={{ fontSize: 11, color: t.MUTED, marginTop: 1 }}>{desc}</div>}
        </div>
      </div>
      <div style={{ flexShrink: 0, marginLeft: 16 }}>{children}</div>
    </div>
  );
}

// Emails a backup (restorable data file + PDF) to the resort's Gmail now,
// instead of waiting for the automatic one at 9 AM.
function BackupNow({ t }) {
  const [state, setState] = useState({ busy: false, message: '', error: '' });
  const run = async () => {
    setState({ busy: true, message: '', error: '' });
    try {
      const result = await staffApi('arrival-reminders', { action: 'backup-now' });
      const total = Object.values(result.counts || {}).reduce((sum, n) => sum + Number(n || 0), 0);
      setState({ busy: false, error: '', message: `Backup emailed to the resort Gmail: ${total.toLocaleString()} records${result.failed?.length ? ` (could not read: ${result.failed.join(', ')})` : ''}.` });
    } catch (error) {
      setState({ busy: false, message: '', error: error.message || 'The backup could not be made.' });
    }
  };
  return (
    <>
      <SettingRow t={t} icon="ti-database-export" label="Back up now"
        desc="Emails a backup to the resort Gmail right away: a data file that can be restored, plus a readable PDF. An automatic backup is also emailed every day at 9 AM." last>
        <button type="button" onClick={run} disabled={state.busy}
          style={{ padding: '8px 14px', border: 0, borderRadius: 9, background: t.ACCENT, color: t.ACCENT_TEXT, fontSize: 12, fontWeight: 700, cursor: state.busy ? 'wait' : 'pointer', opacity: state.busy ? 0.6 : 1, fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
          {state.busy ? 'Backing up…' : 'Back up now'}
        </button>
      </SettingRow>
      {state.message && <div role="status" style={{ color: '#15803d', fontSize: 12, padding: '0 0 12px' }}>{state.message}</div>}
      {state.error && <div role="alert" style={{ color: '#b91c1c', fontSize: 12, padding: '0 0 12px' }}>{state.error}</div>}
    </>
  );
}

function Section({ title, children, t }) {
  return (
    <div style={{
      background: t.CARD, borderRadius: 16, border: `1px solid ${t.BORDER}`,
      padding: '4px 20px', marginBottom: 16,
      boxShadow: t.dark ? '0 4px 16px rgba(0,0,0,0.3)' : 'none',
    }}>
      <div style={{
        fontSize: 11, fontWeight: 700, color: t.MUTED, textTransform: 'uppercase',
        letterSpacing: '0.08em', padding: '16px 0 8px',
      }}>{title}</div>
      {children}
    </div>
  );
}

export default function Settings() {
  const { settings, updateSetting, saveAll, resetAll, settingsLoaded } = useSettings();
  const dark = !!settings?.darkMode;

  const t = {
    dark,
    ACCENT:     settings?.accentColor || '#9cb56f',
    ACCENT_TEXT:'#0a1a0a',
    BG:         dark ? '#020b09' : '#f4f6f4',
    CARD:       dark ? '#1c1c1c' : '#ffffff',
    CARD2:      dark ? '#282827' : '#f4f6f4',
    BORDER:     dark ? '#2a2a28' : '#e5e7eb',
    TEXT:       dark ? '#f0f0f0' : '#111827',
    SUBTEXT:    dark ? '#c7c7c0' : '#6b7280',
    MUTED:      '#9ca3af',
    TOGGLE_ON:  dark ? '#282827' : '#1a3a1a',
    TOGGLE_OFF: dark ? '#3a3a38' : '#e5e7eb',
  };
  // Folder tabs: a soft green-grey panel so the white sections inside stand out.
  const folderColors = { CARD: dark ? '#111815' : '#e7ece4', CARD2: dark ? '#1b221e' : '#d6ded1', BORDER: t.BORDER, TEXT: t.TEXT, MUTED: t.SUBTEXT, ACCENT: t.ACCENT, ACCENT_TEXT: t.ACCENT_TEXT };

  const [local, setLocal] = useState({ ...DEFAULT_SETTINGS, ...settings });
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState('appearance');
  // Only admins change the resort status, so receptionists don't see that tab.
  const isReceptionistPortal = window.location.pathname.startsWith('/receptionist');
  // Admins choose what receptionists see on their dashboard (shared setting).
  const [receptionistSections, setReceptionistSections] = useState(() => getReceptionistSections(null));
  const [sectionsError, setSectionsError] = useState('');
  useEffect(() => {
    if (isReceptionistPortal) return undefined;
    return onSnapshot(doc(db, 'settings', 'receptionistDashboard'),
      snapshot => setReceptionistSections(getReceptionistSections(snapshot.data())),
      () => setSectionsError('The receptionist dashboard settings could not be loaded.'));
  }, [isReceptionistPortal]);
  const toggleReceptionistSection = async (id, value) => {
    const next = { ...receptionistSections, [id]: value };
    setReceptionistSections(next);
    setSectionsError('');
    try {
      await setDoc(doc(db, 'settings', 'receptionistDashboard'), { sections: next, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.email || '' });
    } catch (error) {
      setSectionsError(error.message || 'Could not save.');
    }
  };
  const [resortAvailable, setResortAvailable] = useState(true);
  const [resortLimited, setResortLimited] = useState(false);
  const [availabilityReason, setAvailabilityReason] = useState('');
  const [availabilityLoading, setAvailabilityLoading] = useState(true);
  const [availabilitySaving, setAvailabilitySaving] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilitySaved, setAvailabilitySaved] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/resort-availability')
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not load resort status.');
        if (active) {
          setResortAvailable(data.available !== false);
          setResortLimited(data.available !== false && data.limited === true);
          setAvailabilityReason(data.reason || '');
        }
      })
      .catch(error => {
        console.error('Unable to load resort availability:', error);
        if (active) setAvailabilityError(error.message);
      })
      .finally(() => { if (active) setAvailabilityLoading(false); });
    return () => { active = false; };
  }, []);

  // Sync staged state once the per-user settings finish loading from Firestore.
  useEffect(() => {
    if (settingsLoaded) setLocal({ ...DEFAULT_SETTINGS, ...settings });
  }, [settingsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key, value) => setLocal(prev => ({ ...prev, [key]: value }));

  // Appearance changes apply immediately so you can see them.
  const setLive = (key, value) => {
    set(key, value);
    updateSetting(key, value);
  };

  const playSoundPreview = playNotificationSound;

  const handleSave = () => {
    saveAll({ ...settings, ...local });
    setSaved(true);
    setToast('Settings saved');
    setTimeout(() => setSaved(false), 2500);
    setTimeout(() => setToast(''), 2500);
  };

  const handleReset = () => {
    if (activeTab === 'dashboard') {
      const defaults = Object.fromEntries(DASHBOARD_KEYS.map(k => [k, DEFAULT_SETTINGS[k]]));
      setLocal(prev => ({ ...prev, ...defaults }));
      saveAll({ ...settings, ...local, ...defaults });
      setToast('Dashboard preferences reset to defaults');
      setTimeout(() => setToast(''), 2500);
      return;
    }
    appConfirm('Your theme, colours and display options go back to the defaults.', { title: 'Reset all settings?', tone: 'warning', confirmLabel: 'Reset' })
      .then(confirmed => {
        if (!confirmed) return;
        setLocal({ ...DEFAULT_SETTINGS });
        resetAll();
      });
  };

  const saveAvailability = async () => {
    const user = auth.currentUser;
    if (!user) {
      setAvailabilityError('Please sign in again to update resort availability.');
      return;
    }
    setAvailabilitySaving(true);
    setAvailabilityError('');
    setAvailabilitySaved(false);
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/resort-availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ available: resortAvailable, limited: resortAvailable && resortLimited, reason: availabilityReason }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save resort availability.');
      setAvailabilitySaved(true);
    } catch (error) {
      console.error('Unable to save resort availability:', error);
      setAvailabilityError(error.message || 'Could not save resort availability.');
    } finally {
      setAvailabilitySaving(false);
    }
  };

  const selectStyle = {
    border: `1px solid ${t.BORDER}`, borderRadius: 8,
    padding: '6px 10px', fontSize: 12,
    fontFamily: 'inherit', outline: 'none', cursor: 'pointer',
    background: t.CARD2, color: t.TEXT,
  };

  return (
    <PageLayout>
      <div style={{ fontFamily: "'Poppins', sans-serif", maxWidth: 980, margin: '0 auto' }}>
        {toast && (
          <div role="status" style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 1000, padding: '11px 16px', borderRadius: 10, background: t.ACCENT, color: t.ACCENT_TEXT, fontSize: 12, fontWeight: 700, boxShadow: '0 8px 24px rgba(0,0,0,0.25)' }}>
            <i className="ti ti-check" style={{ marginRight: 6 }} />{toast}
          </div>
        )}

        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 }}>
          <div>
            <h2 style={{ fontSize: 20, fontWeight: 700, color: t.TEXT, margin: 0 }}>Settings</h2>
            <p style={{ fontSize: 12, color: t.SUBTEXT, margin: '4px 0 0' }}>Manage your preferences</p>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={handleReset}
              style={{ padding: '8px 16px', border: `1px solid ${t.BORDER}`, borderRadius: 10, background: t.CARD, color: t.SUBTEXT, fontSize: 12, cursor: 'pointer', fontFamily: 'inherit' }}>
              Reset defaults
            </button>
            <button onClick={handleSave}
              style={{ padding: '8px 20px', border: 'none', borderRadius: 10, background: t.ACCENT, color: t.ACCENT_TEXT, fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 6 }}>
              {saved && <i className="ti ti-check" style={{ fontSize: 13 }} />}
              {saved ? 'Saved' : 'Save changes'}
            </button>
          </div>
        </div>

        {/* Tabs */}
        <PillTabs label="Settings sections" t={folderColors} value={activeTab} onChange={setActiveTab}
          items={TABS.filter(tab => (isReceptionistPortal ? tab.id !== 'availability' : tab.id !== 'access'))} />
        <FolderPanel t={folderColors} key={activeTab} className="lk-enter-soft">

        {/* ── APPEARANCE ── */}
        {activeTab === 'appearance' && (
          <>
            <Section title="Text size" t={t}>
              <div style={{ padding: '12px 0 16px' }}>
                <div style={{ fontSize: 12, color: t.SUBTEXT, marginBottom: 12 }}>Base font size of the panel</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {['small', 'medium', 'large'].map(size => (
                    <button key={size} onClick={() => setLive('fontSize', size)}
                      style={{
                        flex: 1, padding: '10px',
                        border: settings.fontSize === size ? `2px solid ${t.ACCENT}` : `1px solid ${t.BORDER}`,
                        borderRadius: 10,
                        background: settings.fontSize === size ? t.CARD2 : t.CARD,
                        fontSize: size === 'small' ? 11 : size === 'medium' ? 13 : 15,
                        fontWeight: settings.fontSize === size ? 700 : 400,
                        cursor: 'pointer', fontFamily: 'inherit', color: t.TEXT,
                        textTransform: 'capitalize',
                      }}>
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            </Section>
          </>
        )}

        {/* ── NOTIFICATIONS ── */}
        {activeTab === 'notifications' && (
          <Section title="Alerts" t={t}>
            <SettingRow t={t} icon="ti-bell" label="Bell notifications" desc="Show alerts for new bookings, payments and messages">
              <Toggle t={t} value={local.notifications} onChange={v => set('notifications', v)} />
            </SettingRow>
            <SettingRow t={t} icon="ti-volume" label="Sound alerts" desc="In-app chime; background sound follows your phone’s notification settings" last>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button type="button" onClick={playSoundPreview}
                  style={{ padding: '7px 10px', border: `1px solid ${t.BORDER}`, borderRadius: 9, background: t.CARD, color: t.TEXT, fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                  Test sound
                </button>
                <Toggle t={t} value={local.soundAlerts} onChange={v => { setLive('soundAlerts', v); if (v) playSoundPreview(); }} />
              </div>
            </SettingRow>
          </Section>
        )}
        {activeTab === 'notifications' && (
          <Section title="Security on this computer" t={t}>
            <SettingRow t={t} icon="ti-lock" label="Sign out when inactive" desc="Protects a shared front-desk computer if someone forgets to sign out">
              <Toggle t={t} value={local.sessionTimeout !== false} onChange={v => set('sessionTimeout', v)} />
            </SettingRow>
            <SettingRow t={t} icon="ti-clock" label="Inactive for" desc="You get a warning 1 minute before" last>
              <select value={String(local.autoLogout || '30')} disabled={local.sessionTimeout === false} onChange={e => set('autoLogout', e.target.value)} style={selectStyle}>
                <option value="15">15 minutes</option>
                <option value="30">30 minutes</option>
                <option value="60">1 hour</option>
                <option value="120">2 hours</option>
              </select>
            </SettingRow>
          </Section>
        )}

        {activeTab === 'notifications' && !isReceptionistPortal && (
          <Section title="Backup" t={t}>
            <BackupNow t={t} />
          </Section>
        )}

        {/* ── REGIONAL ── */}
        {activeTab === 'regional' && (
          <Section title="Currency and dates" t={t}>
            <SettingRow t={t} icon="ti-currency-peso" label="Currency" desc="Shown in billing, payments and reports">
              <select value={local.currency} onChange={e => set('currency', e.target.value)} style={selectStyle}>
                <option value="PHP">PHP — Philippine Peso (₱)</option>
                <option value="USD">USD — US Dollar ($)</option>
              </select>
            </SettingRow>
            {local.currency === 'USD' && (
              <SettingRow t={t} icon="ti-arrows-exchange" label="Exchange rate"
                desc="Pesos per US$1. Amounts in the staff portal are converted with this rate. Guests are still charged in pesos, and amounts you type (payments, prices) are in pesos.">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 13 }}>$1 = ₱</span>
                  <input type="number" min="1" step="0.01" value={local.usdRate ?? 58}
                    onChange={e => set('usdRate', e.target.value === '' ? '' : Number(e.target.value))}
                    style={{ ...selectStyle, width: 90 }} />
                </div>
              </SettingRow>
            )}
            <SettingRow t={t} icon="ti-calendar" label="Date format" desc="How dates appear across the system" last>
              <select value={local.dateFormat} onChange={e => set('dateFormat', e.target.value)} style={selectStyle}>
                <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
              </select>
            </SettingRow>
          </Section>
        )}

        {/* ── DASHBOARD ── */}
        {activeTab === 'dashboard' && (
          <Section title="Visible cards" t={t}>
            <SettingRow t={t} icon="ti-cash" label="Total revenue" desc="Show the revenue card on the dashboard">
              <Toggle t={t} value={local.showTotalRevenue} onChange={v => set('showTotalRevenue', v)} />
            </SettingRow>
            <SettingRow t={t} icon="ti-bed" label="Occupancy rate" desc="Show the room occupancy card">
              <Toggle t={t} value={local.showOccupancyRate} onChange={v => set('showOccupancyRate', v)} />
            </SettingRow>
            <SettingRow t={t} icon="ti-clipboard-list" label="Recent reservations" desc="Show the latest bookings list">
              <Toggle t={t} value={local.showRecentReservations} onChange={v => set('showRecentReservations', v)} />
            </SettingRow>
            <SettingRow t={t} icon="ti-chart-bar" label="Revenue chart" desc="Show the 6-month revenue chart" last>
              <Toggle t={t} value={local.showRevenueChart} onChange={v => set('showRevenueChart', v)} />
            </SettingRow>
          </Section>
        )}
        {activeTab === 'dashboard' && !isReceptionistPortal && (
          <Section title="What receptionists see on their dashboard" t={t}>
            {RECEPTIONIST_DASHBOARD_SECTIONS.map((section, index) => (
              <SettingRow key={section.id} t={t} icon={section.icon} label={section.label} desc={section.desc} last={index === RECEPTIONIST_DASHBOARD_SECTIONS.length - 1}>
                <Toggle t={t} value={receptionistSections[section.id]} onChange={v => toggleReceptionistSection(section.id, v)} />
              </SettingRow>
            ))}
            {sectionsError && <div role="alert" style={{ color: '#dc2626', fontSize: 12, padding: '8px 0 0' }}>{sectionsError}</div>}
            <div style={{ fontSize: 11.5, color: t.MUTED || '#9ca3af', padding: '8px 0 0' }}>Applies to every receptionist right away. Saved for everyone, not just this computer.</div>
          </Section>
        )}

        {activeTab === 'availability' && !isReceptionistPortal && (
          <Section title="Resort availability" t={t}>
            <SettingRow
              t={t}
              icon="ti-building-store"
              label={`Resort status: ${!resortAvailable ? 'Closed' : resortLimited ? 'Limited' : 'Open'}`}
              desc={!resortAvailable
                ? 'Bookings are turned off on the website, and visitors see your message.'
                : resortLimited
                  ? 'Guests can still book, and the website shows your message about what is limited.'
                  : 'Guests can book stays through the website.'}
              last
            >
              <div role="radiogroup" aria-label="Resort status" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {[
                  { id: 'open', label: 'Open', on: resortAvailable && !resortLimited, set: () => { setResortAvailable(true); setResortLimited(false); } },
                  { id: 'limited', label: 'Limited', on: resortAvailable && resortLimited, set: () => { setResortAvailable(true); setResortLimited(true); } },
                  { id: 'closed', label: 'Closed', on: !resortAvailable, set: () => { setResortAvailable(false); setResortLimited(false); } },
                ].map(option => (
                  <button key={option.id} type="button" role="radio" aria-checked={option.on}
                    onClick={() => { option.set(); setAvailabilitySaved(false); }}
                    style={{ padding: '7px 14px', borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: 'pointer', border: `1px solid ${option.on ? t.ACCENT : t.BORDER}`, background: option.on ? t.ACCENT : 'transparent', color: option.on ? t.ACCENT_TEXT : t.TEXT }}>
                    {option.label}
                  </button>
                ))}
              </div>
            </SettingRow>
            <label style={{ display: 'grid', gap: 7, padding: '14px 0', color: t.SUBTEXT, fontSize: 12 }}>
              {resortLimited && resortAvailable ? 'What is limited? (shown on the website)' : 'Closure reason or visitor message'}
              <textarea
                maxLength={300}
                value={availabilityReason}
                onChange={event => { setAvailabilityReason(event.target.value); setAvailabilitySaved(false); }}
                placeholder="For example: Undergoing private renovation until October 15."
                style={{ ...selectStyle, minHeight: 80, resize: 'vertical' }}
              />
              <span>{availabilityReason.length}/300</span>
            </label>
            {availabilityError && <div role="alert" style={{ color: '#b91c1c', fontSize: 12, padding: '8px 0' }}>{availabilityError}</div>}
            {availabilitySaved && <div role="status" style={{ color: '#15803d', fontSize: 12, padding: '8px 0' }}>Resort availability updated.</div>}
            {availabilityLoading && <div style={{ color: t.MUTED, fontSize: 12, paddingBottom: 12 }}>Loading current resort status…</div>}
            <button type="button" onClick={saveAvailability} disabled={availabilitySaving || availabilityLoading}
              style={{ margin: '4px 0 16px', padding: '9px 16px', border: 0, borderRadius: 9, background: t.ACCENT, color: t.ACCENT_TEXT, fontSize: 12, fontWeight: 700, cursor: availabilitySaving ? 'wait' : 'pointer', opacity: availabilitySaving || availabilityLoading ? 0.65 : 1 }}>
              {availabilitySaving ? 'Saving…' : 'Save resort status'}
            </button>
            <ClosedDatesManager t={t} />
            <CottageInventoryManager t={t} />
            <ExtraFeesManager t={t} />
          </Section>
        )}

        {activeTab === 'quickReplies' && <QuickRepliesManager t={t} />}
        {activeTab === 'access' && isReceptionistPortal && <AccessRequestPanel t={t} />}
        </FolderPanel>

        {saved && (
          <div style={{
            position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
            background: t.ACCENT, color: t.ACCENT_TEXT, borderRadius: 12,
            padding: '12px 28px', fontSize: 13, fontWeight: 700,
            boxShadow: '0 8px 24px rgba(0,0,0,0.35)', zIndex: 999,
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <i className="ti ti-check" style={{ fontSize: 15 }} />
            Settings saved
          </div>
        )}
      </div>
    </PageLayout>
  );
}