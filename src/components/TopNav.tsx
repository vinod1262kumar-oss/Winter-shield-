import { LogIn, LogOut } from 'lucide-react';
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

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

function getNavItems(
  isSignedIn: boolean,
  capability: string,
): Array<{ id: WorkspaceTab; label: string }> {
  if (!isSignedIn) {
    return [
      { id: 'overview', label: 'Overview' },
      { id: 'role-setup', label: 'Who Are You?' },
      { id: 'profiles', label: 'Profiles' },
      { id: 'login', label: 'Sign In' },
      { id: 'system', label: 'System Status' },
    ];
  }

  if (capability === 'admin_or_org_admin_projection') {
    return [
      { id: 'overview', label: 'Overview' },
      { id: 'organisation', label: 'Organisation Portal' },
      { id: 'profiles', label: 'Profiles' },
      { id: 'system', label: 'System Status' },
    ];
  }

  if (capability === 'responder_projection') {
    return [
      { id: 'overview', label: 'Overview' },
      { id: 'volunteer', label: 'Volunteer Portal' },
      { id: 'profiles', label: 'Profiles' },
      { id: 'system', label: 'System Status' },
    ];
  }

  return [
    { id: 'overview', label: 'Overview' },
    { id: 'resident', label: 'Resident Workspace' },
    { id: 'profiles', label: 'Profiles' },
    { id: 'system', label: 'System Status' },
  ];
}

export function TopNav({
  activeTab,
  onSelectTab,
  authState,
  accessState,
  authBusy,
  onSignIn,
  onSignOut,
}: TopNavProps) {
  const isSignedIn = authState.status === 'signed_in';
  const navItems = getNavItems(isSignedIn, accessState.capability);

  return (
    <>
      <header className="ws-glass-header sticky top-0 z-30 h-14 sm:h-16">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-4 px-4 sm:gap-6 sm:px-6">
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E]"
          >
            <ShieldMark className="h-7 w-7 shrink-0" />
            <span className="text-lg font-semibold tracking-tight text-[#17241B] font-['Outfit']">
              {APP_NAME}
            </span>
          </button>

          <nav
            aria-label="Primary workspace navigation"
            className="hidden lg:flex items-center gap-4 xl:gap-5"
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E] ${
                    isActive
                      ? 'text-[#24402E] underline decoration-2 underline-offset-8'
                      : 'text-[#4C5B50] hover:text-[#17241B] hover:underline hover:decoration-[#4E6747]/50 hover:underline-offset-8'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {isSignedIn ? (
              <button
                type="button"
                onClick={onSignOut}
                disabled={authBusy}
                className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E]"
              >
                <LogOut className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                <span>{authBusy ? 'Signing out…' : 'Sign out'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E]"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>{authBusy ? 'Connecting…' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <nav
        aria-label="Mobile workspace navigation"
        className="border-b border-[#17241B]/10 bg-[#FFFFFF]/80 px-4 py-2 lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[44px] rounded-xl px-3.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E] ${
                  isActive
                    ? 'bg-[#24402E] text-white'
                    : 'text-[#4C5B50] hover:bg-[#EEF1EC] hover:text-[#17241B]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
