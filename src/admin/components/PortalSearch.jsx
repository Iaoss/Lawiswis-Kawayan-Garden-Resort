import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { collection, collectionGroup, getDocs } from 'firebase/firestore';
import { db } from '../../firebase/firebase';
import { guardedNavigate } from '../lib/leaveGuard';
import SpotlightTypeahead from '../../components/ui/spotlight-typeahead';

// Portal search: a search icon in the sidebar (or Ctrl / Cmd + K) opens a
// search box over the page. It finds sections of the portal and records
// (rooms, reservations, payments, messages); picking one opens its page.

const searchableCollections = [
  {
    name: 'rooms',
    label: 'Room',
    path: (prefix) => `${prefix}/rooms`,
    fields: ['roomNumber', 'name', 'type', 'status'],
    title: (data) => `Room ${data.roomNumber || data.name || ''}`.trim(),
    detail: (data) => [data.type, data.status].filter(Boolean).join(' · '),
  },
  {
    name: 'reservations',
    label: 'Reservation',
    path: (prefix) => `${prefix}/reservations`,
    fields: ['guestName', 'email', 'phone', 'roomNumber', 'status', 'reservationCode', 'bookingCode'],
    title: (data) => data.guestName || 'Reservation',
    detail: (data) => [`Room ${data.roomNumber || '—'}`, data.status].filter(Boolean).join(' · '),
  },
  {
    name: 'payments',
    label: 'Payment',
    path: (prefix) => `${prefix}/${prefix === '/admin' ? 'payments' : 'billing'}`,
    fields: ['guestName', 'roomNumber', 'reservationId', 'amount', 'method', 'status'],
    title: (data) => data.guestName || 'Payment',
    detail: (data) => [`Room ${data.roomNumber || '—'}`, data.amount ? `₱${data.amount}` : null, data.method].filter(Boolean).join(' · '),
  },
  {
    name: 'conversations',
    label: 'Message',
    path: (prefix) => `${prefix}/messages`,
    fields: ['guestName', 'guestPhone', 'lastMessage'],
    title: (data) => data.guestName || 'Guest conversation',
    detail: (data) => data.lastMessage || data.guestPhone || 'Conversation',
  },
  {
    name: 'messages',
    label: 'Message',
    path: (prefix) => `${prefix}/messages`,
    fields: ['text', 'sender'],
    title: (data) => data.text || 'Message',
    detail: (data, id) => `Conversation ${id} · ${data.sender || 'Guest'}`,
    collectionGroup: true,
  },
];


const isDark = () => typeof document !== 'undefined' && document.documentElement.getAttribute('data-dark') === 'true';

function useRecords(active) {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const cacheRef = useRef(null);
  useEffect(() => {
    if (!active || records || loading) return;
    setLoading(true);
    setError('');
    // Each kind of record is loaded on its own: if one can't be read
    // (permissions, offline), the others are still searchable.
    cacheRef.current = cacheRef.current || Promise.allSettled(
      searchableCollections.map(async (config) => {
        const snapshot = await getDocs(config.collectionGroup ? collectionGroup(db, config.name) : collection(db, config.name));
        return snapshot.docs.map((document) => ({
          config,
          id: config.collectionGroup ? document.ref.parent.parent?.id || document.id : document.id,
          documentId: document.id,
          data: document.data(),
        }));
      }),
    ).then((outcomes) => {
      const loaded = outcomes.filter((outcome) => outcome.status === 'fulfilled');
      if (!loaded.length) throw new Error('No records could be loaded for search.');
      return loaded.flatMap((outcome) => outcome.value);
    });
    cacheRef.current
      .then(setRecords)
      .catch((searchError) => {
        cacheRef.current = null;
        console.error('Unable to search resort records:', searchError);
        setError('Records could not be loaded. Check your connection and try again.');
      })
      .finally(() => setLoading(false));
  }, [active, records, loading]);
  return { records, error, loading };
}

function SearchDialog({ navItems, portalName, onClose, onNavigate }) {
  const [term, setTerm] = useState('');
  const normalized = term.trim().toLocaleLowerCase();
  const { records, error, loading } = useRecords(normalized.length >= 2);
  const prefix = portalName === 'Admin' ? '/admin' : '/receptionist';
  const dark = isDark();
  const colors = dark
    ? { TEXT: '#f0f0f0', MUTED: '#a3a39a', CARD: '#1c1c1c', CARD2: '#232322', BORDER: '#2f2f2d', ACCENT: '#9cb56f' }
    : { TEXT: '#111827', MUTED: '#6b7280', CARD: '#ffffff', CARD2: '#f7f8f5', BORDER: '#e5e7eb', ACCENT: '#9cb56f' };

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const timer = setTimeout(() => document.getElementById('portal-search-input')?.focus(), 30);
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(timer); };
  }, [onClose]);

  const pages = normalized
    ? navItems.filter((item) => item.label.toLocaleLowerCase().includes(normalized)).slice(0, 4)
      .map((item) => ({ key: item.path, title: item.label, detail: 'Open section', meta: 'Page', path: item.path }))
    : [];
  const found = normalized.length >= 2 && records
    ? records.filter(({ config, id, data }) => [id, ...config.fields.map((field) => data[field])]
      .filter((value) => value !== undefined && value !== null)
      .some((value) => String(value).toLocaleLowerCase().includes(normalized)))
      .slice(0, 8)
      .map(({ config, id, documentId, data }) => ({ key: `${config.name}-${documentId}`, title: config.title(data), detail: config.detail(data, id), meta: config.label, path: config.path(prefix) }))
    : [];
  const results = [...pages, ...found].slice(0, 10);
  const emptyText = normalized.length < 2 ? '' : loading && !records ? 'Searching…' : error || 'No matching pages or records.';

  return createPortal((
    <div role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(15, 18, 12, 0.38)', backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '12vh 16px 16px' }}>
      <div role="dialog" aria-modal="true" aria-label="Search" className="lk-enter-soft"
        style={{ width: '100%', maxWidth: 560, background: colors.CARD, border: `1px solid ${colors.BORDER}`, borderRadius: 24, padding: '14px 16px 16px', boxShadow: '0 24px 60px rgba(0,0,0,0.25)' }}>
        <SpotlightTypeahead
          id="portal-search-input"
          label="Search"
          value={term}
          onChange={setTerm}
          results={results}
          onPick={(item) => item && onNavigate(item.path)}
          hints={['Search guests', 'Search room numbers', 'Search booking codes', 'Search pages']}
          emptyText={emptyText}
          colors={colors}
        />
      </div>
    </div>
  ), document.body);
}

export default function PortalSearch({ navItems, portalName, onNavigated }) {
  const routerNavigate = useNavigate();
  // Asks first when the current page has unsaved work (e.g. a half-filled walk-in).
  const navigate = useMemo(() => guardedNavigate(routerNavigate), [routerNavigate]);
  const [open, setOpen] = useState(false);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  // Ctrl + K (Cmd + K on a Mac) opens the search from anywhere in the portal.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        aria-label="Search"
        title={`Search (${isMac ? '⌘' : 'Ctrl'} K)`}
        onClick={() => setOpen(true)}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-sm transition hover:text-foreground hover:shadow-md active:scale-95"
      >
        <Search className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <SearchDialog
          navItems={navItems}
          portalName={portalName}
          onClose={() => setOpen(false)}
          onNavigate={(path) => { setOpen(false); onNavigated?.(); navigate(path); }}
        />
      )}
    </>
  );
}
