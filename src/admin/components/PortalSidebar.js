import React, { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { guardedNavigate } from '../lib/leaveGuard';
import { BedDouble, CalendarDays, Receipt, UserPlus } from 'lucide-react';
import { GooeyActions } from '../../components/ui/gooey-actions.tsx';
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

// Round shortcut buttons under the logo: a "+" that spills out the sections
// staff open most (see gooey-actions.tsx).
function SidebarQuickActions({ navItems }) {
  const routerNavigate = useNavigate();
  // Asks first when the current page has unsaved work (e.g. a half-filled walk-in).
  const navigate = useMemo(() => guardedNavigate(routerNavigate), [routerNavigate]);
  const { isMobile, state, setOpenMobile } = useAnimatedSidebar();
  if (!isMobile && state === 'collapsed') return null;
  const actions = [
    ['Reservations', CalendarDays],
    ['Walk-in', UserPlus],
    ['Billing', Receipt],
    ['Room Management', BedDouble],
  ].map(([label, Icon]) => {
    const item = navItems.find((nav) => nav.label === label);
    return item && {
      label,
      icon: <Icon />,
      onSelect: () => { if (isMobile) setOpenMobile(false); navigate(item.path); },
    };
  }).filter(Boolean);
  if (!actions.length) return null;
  return <GooeyActions actions={actions} size={30} />;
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
        <SidebarQuickActions navItems={navItems} />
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
