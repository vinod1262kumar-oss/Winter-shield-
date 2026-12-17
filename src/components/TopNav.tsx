import {
  Activity,
  Bell,
  Building2,
  ClipboardList,
  HeartHandshake,
  Home,
  LogIn,
  LogOut,
  MessageCircle,
  Settings,
} from 'lucide-react';
import { motion } from 'motion/react';
import { APP_NAME } from '../../shared/constants.ts';
import type { ServerAccessEvaluation } from '../services/accessState.ts';
import type { AuthSessionState } from '../services/supabaseAuth.ts';
import { ShieldMark } from './ShieldMark.tsx';

export type WorkspaceTab =
  | 'overview'
  | 'role-setup'
  | 'profiles'
  | 'login'
  | 'resident'
  | 'organisation'
  | 'volunteer'
  | 'system';

export type ResidentSubview = 'new-request' | 'my-requests' | 'messages';

interface TopNavProps {
  activeTab: WorkspaceTab;
  residentSubview: ResidentSubview;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenResidentSubview: (subview: ResidentSubview) => void;
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  activeRequestsCount: number;
  onSignIn: () => void;
  onSignOut: () => void;
}

interface NavItem {
  id: string;
  label: string;
  tab: WorkspaceTab;
  residentTarget?: ResidentSubview;
  icon: typeof Home;
}

function getDesktopNavItems(
  isSignedIn: boolean,
  capability: string,
  role?: string | null,
): NavItem[] {
  if (capability === 'admin_or_org_admin_projection' && isSignedIn) {
    return [
      { id: 'home', label: 'Home', tab: 'overview', icon: Home },
      {
        id: 'organisation',
        label: role === 'PLATFORM_ADMIN' ? 'Admin & Orgs' : 'Organisation',
        tab: 'organisation',
        icon: Building2,
      },
      { id: 'system', label: 'System Status', tab: 'system', icon: Activity },
      { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
    ];
  }

  if (capability === 'responder_projection' && isSignedIn) {
    return [
      { id: 'home', label: 'Home', tab: 'overview', icon: Home },
      { id: 'volunteer', label: 'Assignments', tab: 'volunteer', icon: HeartHandshake },
      { id: 'system', label: 'System Status', tab: 'system', icon: Activity },
      { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
    ];
  }

  return [
    { id: 'home', label: 'Home', tab: 'overview', icon: Home },
    {
      id: 'my-requests',
      label: 'My Requests',
      tab: 'resident',
      residentTarget: 'my-requests',
      icon: ClipboardList,
    },
    {
      id: 'messages',
      label: 'Messages',
      tab: 'resident',
      residentTarget: 'messages',
      icon: MessageCircle,
    },
    { id: 'system', label: 'System Status', tab: 'system', icon: Activity },
    { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
  ];
}

function getBottomDockItems(
  isSignedIn: boolean,
  capability: string,
  role?: string | null,
): NavItem[] {
  if (capability === 'admin_or_org_admin_projection' && isSignedIn) {
    return [
      { id: 'home', label: 'Home', tab: 'overview', icon: Home },
      {
        id: 'organisation',
        label: role === 'PLATFORM_ADMIN' ? 'Admin' : 'Organisation',
        tab: 'organisation',
        icon: Building2,
      },
      { id: 'system', label: 'Status', tab: 'system', icon: Activity },
      { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
    ];
  }

  if (capability === 'responder_projection' && isSignedIn) {
    return [
      { id: 'home', label: 'Home', tab: 'overview', icon: Home },
      { id: 'volunteer', label: 'Assignments', tab: 'volunteer', icon: HeartHandshake },
      { id: 'system', label: 'Status', tab: 'system', icon: Activity },
      { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
    ];
  }

  return [
    { id: 'home', label: 'Home', tab: 'overview', icon: Home },
    {
      id: 'my-requests',
      label: 'My Requests',
      tab: 'resident',
      residentTarget: 'my-requests',
      icon: ClipboardList,
    },
    {
      id: 'messages',
      label: 'Messages',
      tab: 'resident',
      residentTarget: 'messages',
      icon: MessageCircle,
    },
    { id: 'settings', label: 'Settings', tab: 'profiles', icon: Settings },
  ];
}

function isItemActive(
  item: NavItem,
  activeTab: WorkspaceTab,
  residentSubview: ResidentSubview,
): boolean {
  if (item.residentTarget) {
    return activeTab === 'resident' && residentSubview === item.residentTarget;
  }
  return activeTab === item.tab;
}

export function TopNav({
  activeTab,
  residentSubview,
  onSelectTab,
  onOpenResidentSubview,
  authState,
  accessState,
  authBusy,
  activeRequestsCount,
  onSignIn,
  onSignOut,
}: TopNavProps) {
  const isSignedIn = authState.status === 'signed_in';
  const actorRole = accessState.actor?.role ?? null;
  const desktopItems = getDesktopNavItems(isSignedIn, accessState.capability, actorRole);
  const bottomItems = getBottomDockItems(isSignedIn, accessState.capability, actorRole);

  const handleNavClick = (item: NavItem) => {
    if (item.residentTarget) {
      onOpenResidentSubview(item.residentTarget);
      return;
    }
    onSelectTab(item.tab);
  };

  const handleBellClick = () => {
    if (accessState.canAccessOrganisationDashboard && isSignedIn) {
      onSelectTab('organisation');
      return;
    }
    if (accessState.canAccessVolunteerDashboard && isSignedIn) {
      onSelectTab('volunteer');
      return;
    }
    if (isSignedIn) {
      onOpenResidentSubview('my-requests');
      return;
    }
    onSelectTab('system');
  };

  return (
    <>
      <header className="ws-glass-header sticky top-0 z-30 h-14 sm:h-16">
        <div className="mx-auto flex h-full max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer rounded-xl py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5CF2C7]"
          >
            <ShieldMark variant="white" className="h-7 w-7 shrink-0 drop-shadow-xs" />
            <span className="text-lg font-semibold tracking-tight text-white font-['Outfit']">
              {APP_NAME}
            </span>
          </button>

          <nav
            aria-label="Primary workspace navigation"
            className="hidden lg:flex items-center gap-5"
          >
            {desktopItems.map((item) => {
              const isActive = isItemActive(item, activeTab, residentSubview);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5CF2C7] ${
                    isActive ? 'text-white' : 'text-white/75 hover:text-white'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive ? (
                    <motion.span
                      layoutId="ws-top-nav-indicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-x-0 -bottom-0.5 h-[2.5px] rounded-full bg-[#5CF2C7]"
                    />
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleBellClick}
              aria-label={
                activeRequestsCount > 0
                  ? `View updates (${activeRequestsCount} active)`
                  : 'View updates and system status'
              }
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white transition-colors hover:bg-white/20 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5CF2C7]"
            >
              <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
              {activeRequestsCount > 0 ? (
                <span
                  aria-hidden="true"
                  className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-[#5CF2C7] ring-2 ring-[#0A362F]"
                />
              ) : null}
            </button>

            {isSignedIn ? (
              <button
                type="button"
                onClick={onSignOut}
                disabled={authBusy}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/30 bg-white/12 px-3.5 py-1.5 text-xs sm:text-sm font-medium text-white backdrop-blur-md transition-colors hover:bg-white/20 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5CF2C7]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{authBusy ? 'Signing out…' : 'Sign out'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#5CF2C7]/75 bg-[#0E5947]/85 px-3.5 py-1.5 text-xs sm:text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#136E58] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5CF2C7]"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sm:hidden">{authBusy ? 'Wait…' : 'Sign in'}</span>
                <span className="hidden sm:inline">
                  {authBusy ? 'Connecting…' : 'Sign in with Google'}
                </span>
              </button>
            )}
          </div>
        </div>
      </header>

      <nav
        aria-label="Mobile bottom navigation"
        className="ws-glass-dock fixed inset-x-0 bottom-0 z-30 pb-safe lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 px-2 pt-1.5 pb-1">
          {bottomItems.map((item) => {
            const Icon = item.icon;
            const isActive = isItemActive(item, activeTab, residentSubview);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0D5E4A] ${
                  isActive ? 'text-[#0D5E4A]' : 'text-[#435C56] hover:text-[#132A23]'
                }`}
              >
                <Icon className="h-[19px] w-[19px]" strokeWidth={isActive ? 2.25 : 1.85} aria-hidden="true" />
                <span className={`text-[11px] leading-none ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {item.label}
                </span>
                {isActive ? (
                  <motion.span
                    layoutId="ws-bottom-nav-indicator"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="mt-0.5 h-[2.5px] w-7 rounded-full bg-[#145E45]"
                  />
                ) : (
                  <span className="mt-0.5 h-[2.5px] w-7" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
