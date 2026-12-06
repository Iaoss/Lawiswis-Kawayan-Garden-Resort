import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { guardedNavigate } from '../lib/leaveGuard';
import { BedDouble, CalendarDays, LayoutGrid, MessageSquare, Receipt, Search, UserPlus, Wallet } from 'lucide-react';
import { AppleSpotlight } from '../../components/ui/apple-spotlight.tsx';
import { collection, collectionGroup, getDocs } from 'firebase/firestore';
import { db } from '../../firebase/firebase';
import {
  AnimatedSidebar,
  AnimatedSidebarContent,
  AnimatedSidebarFooter,
  AnimatedSidebarGroup,
  AnimatedSidebarGroupLabel,
  AnimatedSidebarHeader,
  AnimatedSidebarMenu,
  AnimatedSidebarMenuButton,
  AnimatedSidebarMenuItem,
  AnimatedSidebarMenuSub,
  AnimatedSidebarMenuSubButton,
  AnimatedSidebarMenuSubItem,
  AnimatedSidebarRail,
  useAnimatedSidebar,
} from '../../components/ui/animated-sidebar.tsx';
import { StaffAvatar } from '../../components/ui/beam-avatar.tsx';
import AvatarPickerDialog, { openAvatarPicker } from './AvatarPickerDialog';
import { useStaffAccess } from '../lib/useStaffAccess';

const MENU_GROUPS = [
  {
    label: 'Front Desk / Operations',
    icon: 'ti ti-building-store',
    children: ['Reservations', 'Walk-in', 'Room Management'],
  },
  {
    label: 'Financials',
    icon: 'ti ti-cash',
    children: ['Billing', 'Payments'],
  },
  {
    label: 'Guest Relations',
    icon: 'ti ti-users',
    children: ['Customers', 'Promos & Discounts', 'Feedback & QR'],
  },
  {
    label: 'Communications',
    icon: 'ti ti-messages',
    children: ['Contact Inquiries', 'Email', 'Messages'],
  },
  {
    label: 'Management & Logs',
    icon: 'ti ti-settings-cog',
    children: ['Reports', 'History', 'Activity Log', 'News Management', 'Users', 'Cancellation'],
  },
];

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

function PortalGlobalSearch({ navItems, portalName }) {
  const routerNavigate = useNavigate();
  // Asks first when the current page has unsaved work (e.g. a half-filled walk-in).
  const navigate = useMemo(() => guardedNavigate(routerNavigate), [routerNavigate]);
  const { isMobile, state, setOpenMobile } = useAnimatedSidebar();
  const [term, setTerm] = useState('');
  const [records, setRecords] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const cacheRef = useRef(null);
  const timerRef = useRef(null);
  const prefix = portalName === 'Admin' ? '/admin' : '/receptionist';
  const normalizedTerm = term.trim().toLocaleLowerCase();

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  useEffect(() => {
    if (normalizedTerm.length < 2 || records || loading) return undefined;

    timerRef.current = window.setTimeout(() => {
      setLoading(true);
      setError('');
      if (!cacheRef.current) {
        // Each kind of record is loaded on its own: if one can't be read
        // (permissions, offline), the others are still searchable.
        cacheRef.current = Promise.allSettled(
          searchableCollections.map(async (config) => {
              const snapshot = await getDocs(
                config.collectionGroup
                  ? collectionGroup(db, config.name)
                  : collection(db, config.name),
              );
              return snapshot.docs.map((document) => ({
                config,
                id: config.collectionGroup ? document.ref.parent.parent?.id || document.id : document.id,
                documentId: document.id,
                data: document.data(),
              }));
          }),
        ).then((outcomes) => {
          const loaded = outcomes.filter((outcome) => outcome.status === 'fulfilled');
          outcomes.forEach((outcome, index) => {
            if (outcome.status === 'rejected') console.warn(`Search skipped ${searchableCollections[index].name}:`, outcome.reason?.message);
          });
          if (!loaded.length) throw new Error('No records could be loaded for search.');
          return loaded.flatMap((outcome) => outcome.value);
        });
      }

      cacheRef.current
        .then(setRecords)
        .catch((searchError) => {
          cacheRef.current = null;
          console.error('Unable to search resort records:', searchError);
          setError('Search is unavailable. Check your connection and try again.');
        })
        .finally(() => setLoading(false));
    }, 250);

    return () => window.clearTimeout(timerRef.current);
  }, [loading, normalizedTerm, records]);

  const pageResults = normalizedTerm.length > 0
    ? navItems.filter((item) => item.label.toLocaleLowerCase().includes(normalizedTerm))
      .slice(0, 4)
      .map((item) => ({
        id: item.path,
        kind: 'Page',
        title: item.label,
        detail: 'Open section',
        path: item.path,
      }))
    : [];

  const recordResults = normalizedTerm.length >= 2 && records
    ? records
      .filter(({ config, id, data }) =>
        [id, ...config.fields.map((field) => data[field])]
          .filter((value) => value !== undefined && value !== null)
          .some((value) => String(value).toLocaleLowerCase().includes(normalizedTerm)),
      )
      .slice(0, 8)
      .map(({ config, id, documentId, data }) => ({
        id: `${config.name}-${documentId}`,
        kind: config.label,
        title: config.title(data),
        detail: config.detail(data, id),
        path: config.path(prefix),
      }))
    : [];

  const results = [...pageResults, ...recordResults].slice(0, 10);
  const collapsed = !isMobile && state === 'collapsed';
  const [open, setOpenSpotlight] = useState(false);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

  const close = useCallback(() => { setOpenSpotlight(false); setTerm(''); }, []);
  const go = useCallback((path) => {
    if (isMobile) setOpenMobile(false);
    close();
    navigate(path);
  }, [close, isMobile, navigate, setOpenMobile]);

  // Ctrl + K (Cmd + K on a Mac) opens the search from anywhere in the portal.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpenSpotlight(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const KIND_ICONS = { Page: LayoutGrid, Room: BedDouble, Reservation: CalendarDays, Payment: Wallet, Message: MessageSquare };
  const spotlightResults = results.map((result) => {
    const Icon = KIND_ICONS[result.kind] || Search;
    return { id: result.id, icon: <Icon />, label: result.title, description: `${result.kind} · ${result.detail}`, link: result.path, onSelect: () => go(result.path) };
  });
  // Quick buttons beside the search: the sections staff open most.
  const shortcuts = [
    ['Reservations', CalendarDays],
    ['Walk-in', UserPlus],
    ['Billing', Receipt],
    ['Room Management', BedDouble],
  ].map(([label, Icon]) => {
    const item = navItems.find((nav) => nav.label === label);
    return item && { label, icon: <Icon />, link: item.path, onSelect: () => go(item.path) };
  }).filter(Boolean);
  const status = normalizedTerm.length === 0 ? ''
    : normalizedTerm.length < 2 && !results.length ? 'Type at least 2 characters to search records.'
      : loading && !recordResults.length ? 'Searching…'
        : error ? error
          : !results.length && records ? 'No matching pages or records found.' : '';

  // Shown over the whole page (outside the sidebar, which may be animated).
  const spotlight = typeof document === 'undefined' ? null : createPortal((
    <AppleSpotlight
      isOpen={open}
      handleClose={close}
      value={term}
      onValueChange={setTerm}
      results={spotlightResults}
      shortcuts={shortcuts}
      status={status}
      placeholder="Search guests, rooms, bookings"
    />
  ), document.body);

  if (collapsed) {
    return (
      <div className="flex justify-center px-2 pb-2">
        <button
          type="button"
          aria-label="Search"
          title={`Search (${isMac ? '⌘' : 'Ctrl'} K)`}
          onClick={() => setOpenSpotlight(true)}
          className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Search className="h-4 w-4" />
        </button>
        {spotlight}
      </div>
    );
  }

  return (
    <div className="relative z-20 px-3 pb-3">
      <button
        type="button"
        onClick={() => setOpenSpotlight(true)}
        aria-label="Search pages, rooms, reservations, guests, payments, and messages"
        className="group flex h-9 w-full items-center gap-2 rounded-full border border-border bg-muted/50 px-3 text-xs font-medium text-muted-foreground shadow-sm transition hover:bg-background hover:text-foreground hover:shadow-md active:scale-[0.98]"
      >
        <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">Search</span>
        <kbd className="rounded-md border border-border bg-background px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">{isMac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      {spotlight}
    </div>
  );
}

function SidebarAccount({ name, role, email, onLogout }) {
  const { isMobile, state } = useAnimatedSidebar();
  const collapsed = !isMobile && state === 'collapsed';
  const { user } = useStaffAccess();
  const avatar = user?.avatar || '';
  // Live from the account, so a name change shows straight away.
  if (user?.name) name = user.name;

  return (
    <AnimatedSidebarFooter className="gap-3">
      {!collapsed && (
        <button
          type="button"
          onClick={openAvatarPicker}
          title="Edit profile"
          className="group flex min-w-0 items-center gap-2.5 rounded-lg px-1 py-1 text-left hover:bg-muted"
        >
          <span className="relative shrink-0">
            <StaffAvatar seed={avatar} name={name} size={36} />
            <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border border-border bg-background text-[9px] text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
              <i className="ti ti-pencil" />
            </span>
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-foreground">{name}</span>
            <span className="block truncate text-[10px] capitalize text-muted-foreground">{role}</span>
            {email && <span className="block max-w-[150px] truncate text-[9px] text-muted-foreground">{email}</span>}
          </span>
        </button>
      )}
      <AnimatedSidebarMenu>
        <AnimatedSidebarMenuItem>
          <AnimatedSidebarMenuButton
            icon={collapsed ? <StaffAvatar seed={avatar} name={name} size={22} /> : <i className="ti ti-mood-smile" />}
            onSelect={openAvatarPicker}
          >
            Edit profile
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuItem>
          <AnimatedSidebarMenuButton
            icon={<i className="ti ti-logout" />}
            onSelect={onLogout}
          >
            Sign out
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
      </AnimatedSidebarMenu>
    </AnimatedSidebarFooter>
  );
}

export default function PortalSidebar({
  navItems,
  currentPath,
  unreadCount = 0,
  emailUnread = 0,
  logo,
  portalName,
  name,
  role,
  email,
  initials,
  onLogout,
  // flat: every page as its own line, no grouped dropdowns (receptionists
  // only see their own front-desk pages, so groups made it look like the
  // admin menu).
  flat = false,
}) {
  const { isMobile, state } = useAnimatedSidebar();
  const collapsed = !isMobile && state === 'collapsed';
  const [expandedMenus, setExpandedMenus] = useState(() => {
    const activeGroup = MENU_GROUPS.find((group) =>
      group.children.some((label) =>
        navItems.some((item) => item.label === label && item.path === currentPath),
      ),
    );
    return activeGroup ? { [activeGroup.label]: true } : {};
  });
  const toggleGroup = (label) => {
    setExpandedMenus((previous) => ({ ...previous, [label]: !previous[label] }));
  };
  const linkFor = (label) => navItems.find((item) => item.label === label);
  const badgeFor = (item) => {
    const count = item.path === '/admin/email'
      ? emailUnread
      : item.path.endsWith('/messages')
        ? unreadCount
        : 0;
    return count > 0 ? (count > 9 ? '9+' : count) : null;
  };
  const dashboard = linkFor('Dashboard');
  const settings = linkFor('Settings');

  return (
    <AnimatedSidebar
      ariaLabel={`${portalName} navigation`}
      collapsible="icon"
      panelClassName="border-border bg-background"
      className="portal-sidebar"
    >
      <AnimatedSidebarHeader className="shrink-0 gap-3 border-border border-b px-3 py-3">
        <div className="flex min-h-[48px] min-w-0 items-center gap-2.5">
          <img src={logo} alt="Lawiswis Kawayan Garden Resort" className="h-10 w-8 shrink-0 rounded-md object-cover" />
          {!collapsed && (
            <div className="min-w-0 whitespace-nowrap">
              <div className="text-xs font-bold leading-tight text-foreground">Lawiswis Kawayan</div>
              <div className="text-[9px] font-semibold uppercase tracking-wider text-[var(--accent)]">Garden Resort</div>
              <div className="mt-0.5 text-[9px] text-muted-foreground">{`HuaPro ${portalName}`}</div>
            </div>
          )}
        </div>
        <PortalGlobalSearch navItems={navItems} portalName={portalName} />
      </AnimatedSidebarHeader>

      <AnimatedSidebarContent>
        <AnimatedSidebarGroup>
          {!collapsed && (
            <AnimatedSidebarGroupLabel className="px-2 text-[10px] uppercase tracking-wider text-muted-foreground">
              Workspace
            </AnimatedSidebarGroupLabel>
          )}
          <AnimatedSidebarMenu>
            {dashboard && (
              <AnimatedSidebarMenuItem key={dashboard.path}>
                <AnimatedSidebarMenuButton
                  href={dashboard.path}
                  icon={<i className={`ti ${dashboard.icon}`} />}
                  isActive={currentPath === dashboard.path}
                >
                  {dashboard.label}
                </AnimatedSidebarMenuButton>
              </AnimatedSidebarMenuItem>
            )}

            {flat && navItems
              .filter((item) => item !== dashboard && item !== settings)
              .map((item) => {
                const badge = badgeFor(item);
                return (
                  <AnimatedSidebarMenuItem key={item.path}>
                    <AnimatedSidebarMenuButton
                      href={item.path}
                      icon={<i className={`ti ${item.icon}`} />}
                      isActive={currentPath === item.path}
                    >
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {badge && (
                        <span className="shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white">
                          {badge}
                        </span>
                      )}
                    </AnimatedSidebarMenuButton>
                  </AnimatedSidebarMenuItem>
                );
              })}

            {!flat && MENU_GROUPS.map((group) => {
              const items = group.children.map(linkFor).filter(Boolean);
              if (!items.length) return null;

              const isActive = items.some((item) => item.path === currentPath);
              const isExpanded = Boolean(expandedMenus[group.label]);
              return (
                <AnimatedSidebarMenuItem key={group.label}>
                  <AnimatedSidebarMenuButton
                    icon={<i className={group.icon} />}
                    isActive={isActive}
                    ariaExpanded={isExpanded}
                    closeOnSelect={false}
                    onSelect={() => toggleGroup(group.label)}
                  >
                    {group.label}
                  </AnimatedSidebarMenuButton>
                  <AnimatedSidebarMenuSub open={isExpanded}>
                    {items.map((item) => {
                      const badge = badgeFor(item);
                      return (
                        <AnimatedSidebarMenuSubItem key={item.path}>
                          <AnimatedSidebarMenuSubButton
                            href={item.path}
                            icon={<i className={`ti ${item.icon}`} />}
                            isActive={currentPath === item.path}
                          >
                            <span className="min-w-0 flex-1 truncate">{item.label}</span>
                            {badge && (
                              <span className="shrink-0 rounded-full bg-red-500 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white">
                                {badge}
                              </span>
                            )}
                          </AnimatedSidebarMenuSubButton>
                        </AnimatedSidebarMenuSubItem>
                      );
                    })}
                  </AnimatedSidebarMenuSub>
                </AnimatedSidebarMenuItem>
              );
            })}

            {settings && (
              <AnimatedSidebarMenuItem key={settings.path}>
                <AnimatedSidebarMenuButton
                  href={settings.path}
                  icon={<i className={`ti ${settings.icon}`} />}
                  isActive={currentPath === settings.path}
                >
                  {settings.label}
                </AnimatedSidebarMenuButton>
              </AnimatedSidebarMenuItem>
            )}
          </AnimatedSidebarMenu>
        </AnimatedSidebarGroup>
      </AnimatedSidebarContent>

      <SidebarAccount
        name={name || portalName}
        role={role}
        email={email}
        onLogout={onLogout}
      />
      <AvatarPickerDialog />
      <AnimatedSidebarRail aria-label="Collapse or expand sidebar" />
    </AnimatedSidebar>
  );
}
