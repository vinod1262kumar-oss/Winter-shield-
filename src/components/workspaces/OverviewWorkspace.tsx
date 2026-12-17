import {
  AlertTriangle,
  ArrowRight,
  Building2,
  HeartHandshake,
  Home,
  Lock,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserCog,
} from 'lucide-react';
import { EMERGENCY_NON_DISPATCH_NOTICE } from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type { RememberedPersonProfile } from '../../services/cookieConsent.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import type { WorkspaceTab } from '../TopNav.tsx';

interface OverviewWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  rememberedProfile?: RememberedPersonProfile;
  authBusy: boolean;
  onSignIn: () => void;
  onRefreshAccess?: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

export function OverviewWorkspace({
  authState,
  accessState,
  rememberedProfile,
  authBusy,
  onSignIn,
  onRefreshAccess,
  onNavigateTab,
}: OverviewWorkspaceProps) {
  const isSignedIn = authState.status === 'signed_in';
  const isDatabaseError =
    isSignedIn &&
    (accessState.status === 'database_unavailable' ||
      accessState.status === 'error' ||
      accessState.errorCode === 'DATABASE_ERROR' ||
      accessState.errorCode === 'DATABASE_UNAVAILABLE');
  const isOrgActor = isSignedIn && !isDatabaseError && accessState.canAccessOrganisationDashboard;
  const isVolunteerActor = isSignedIn && !isDatabaseError && accessState.canAccessVolunteerDashboard && !isOrgActor;
  const isResidentActor =
    isSignedIn &&
    !isDatabaseError &&
    accessState.status === 'active_verified' &&
    (accessState.capability === 'resident_projection' || accessState.capability === 'unverified_empty');
  const isPendingOrUnverified =
    isSignedIn && !isDatabaseError && !isOrgActor && !isVolunteerActor && !isResidentActor;

  return (
    <div className="space-y-6">
      <section className="ws-surface rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-medium text-[#4E6747]">
              Community Winter Emergency Coordination
              {rememberedProfile?.displayName ? ` · Welcome back, ${rememberedProfile.displayName}` : ''}
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-[#17241B] sm:text-4xl [text-wrap:balance]">
              {isDatabaseError
                ? 'Database Service Connection Error'
                : isOrgActor
                  ? 'Organisation Coordination Portal'
                  : isVolunteerActor
                    ? 'Volunteer Responder Portal'
                    : isResidentActor
                      ? 'Resident Winter Support Workspace'
                      : isPendingOrUnverified
                        ? 'Account Awaiting Verification'
                        : 'Verified cold-weather assistance, coordinated safely'}
            </h1>
            <p className="text-base leading-relaxed text-[#4C5B50]">
              {isDatabaseError
                ? 'Unable to complete the database operation due to a temporary database connectivity or server issue. Please retry or refresh access.'
                : isOrgActor
                  ? 'Review assigned community requests, verify emergency incidents, and maintain auditable progress updates.'
                  : isVolunteerActor
                    ? 'Access your authorised field assignments, accept or decline dispatch, and log completion progress.'
                    : isResidentActor
                      ? 'Submit cold-weather heating, food, or medical support requests and track verified coordination status.'
                      : isPendingOrUnverified
                        ? accessState.message
                        : 'Sign in once with Google through Supabase Auth. WinterShield verifies your actual account status and approved role on the server before granting access.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {isSignedIn ? (
              <button
                type="button"
                onClick={() =>
                  onNavigateTab(
                    isOrgActor
                      ? 'organisation'
                      : isVolunteerActor
                        ? 'volunteer'
                        : isResidentActor
                          ? 'resident'
                          : 'profiles',
                  )
                }
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{isPendingOrUnverified ? 'View Account Status' : 'Open My Workspace'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55"
              >
                <span>{authBusy ? 'Connecting…' : 'Sign in with Google'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            {!isSignedIn ? (
              <button
                type="button"
                onClick={() => onNavigateTab('role-setup')}
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <UserCog className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                <span>Who Are You?</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onNavigateTab('profiles')}
              className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
              <span>Profiles</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('system')}
              className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
              <span>System Readiness</span>
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-[#17241B]/10 pt-4">
          <div className="flex items-start gap-3 text-sm text-[#4C5B50]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold text-[#17241B]">Emergency Disclaimer: </strong>
              {EMERGENCY_NON_DISPATCH_NOTICE}
            </p>
          </div>
        </div>
      </section>

      {/* Role-Focused Single Primary Action Card */}
      <section aria-label="Role primary workspace" className="grid grid-cols-1 gap-6">
        {isDatabaseError ? (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8 border border-red-200 bg-red-50/20">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-100 text-red-700">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Database Service Error</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {accessState.message || 'Unable to complete the database operation due to a temporary server or database error. Please refresh access to retry.'}
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  if (onRefreshAccess) {
                    onRefreshAccess();
                  } else {
                    window.location.reload();
                  }
                }}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer"
              >
                <span>Retry Connection</span>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        ) : isOrgActor ? (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                <Building2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Partner Organisation Portal</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                Your account holds approved organisation coordination privileges. Verify assigned
                community requests, dispatch approved volunteers, and manage operational logs securely.
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => onNavigateTab('organisation')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer"
              >
                <span>Open Organisation Portal</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        ) : isVolunteerActor ? (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                <HeartHandshake className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Volunteer Responder Portal</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                Your account is authorized for field response. Review assigned incidents, accept or
                decline dispatch, and log progress updates.
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => onNavigateTab('volunteer')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer"
              >
                <span>Open Volunteer Portal</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        ) : isResidentActor ? (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                <Home className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Resident Support Workspace</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                Request heating, food, medical supplies, or wellbeing checks with explicit location
                consent and real-time verification history.
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => onNavigateTab('resident')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer"
              >
                <span>Open Resident Workspace</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        ) : isPendingOrUnverified ? (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FEF7EC] text-[#92400E]">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Account Access Pending</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {accessState.message}
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => onNavigateTab('profiles')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer"
              >
                <span>View Profile &amp; Status</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </article>
        ) : (
          <article className="ws-surface flex flex-col justify-between rounded-2xl p-6 sm:p-8">
            <div className="space-y-3 max-w-2xl">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                <Home className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-xl font-semibold text-[#17241B]">Get Started with WinterShield</h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                Sign in with Google to access secure cold-weather emergency coordination and verified
                workspaces for residents, organisations, and volunteers.
              </p>
            </div>
            <div className="mt-6 border-t border-[#17241B]/10 pt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer disabled:opacity-55"
              >
                <span>{authBusy ? 'Connecting…' : 'Sign in with Google'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('role-setup')}
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-[#17241B] cursor-pointer"
              >
                <span>Choose Role (&ldquo;Who Are You?&rdquo;)</span>
              </button>
            </div>
          </article>
        )}
      </section>
    </div>
  );
}
