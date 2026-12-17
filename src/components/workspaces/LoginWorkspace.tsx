import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { EMERGENCY_NON_DISPATCH_NOTICE } from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import { formatTimestamp } from '../../utils/formatters.ts';
import { MissingContractNotice } from '../MissingContractNotice.tsx';
import type { WorkspaceTab } from '../TopNav.tsx';

interface LoginWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  checkingAccess: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onRefreshAccess: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

export function LoginWorkspace({
  authState,
  accessState,
  authBusy,
  checkingAccess,
  onSignIn,
  onSignOut,
  onRefreshAccess,
  onNavigateTab,
}: LoginWorkspaceProps) {
  const isSignedIn = authState.status === 'signed_in';
  const isUnconfigured = authState.status === 'unconfigured';

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="space-y-1 pt-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#5CF2C7]">
          Unified Authentication · Supabase Google OAuth
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white drop-shadow-xs">
          {isSignedIn ? 'Your WinterShield Account Session' : 'Sign in to WinterShield'}
        </h1>
      </div>

      <section className="ws-glass-card rounded-[24px] p-6 sm:p-8 space-y-6">
        <p className="text-sm leading-relaxed text-[#435C56]">
          One shared Google Sign-In flow for Residents, Partner Organisations, and Volunteer
          Responders. After sign-in, your backend profile role and organisation approval status are
          verified on the server before unlocking workspaces.
        </p>

        {isUnconfigured ? (
          <div className="rounded-2xl border border-[#92400E]/20 bg-[#FEF7EC]/90 p-4 text-sm text-[#132A23] space-y-2">
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E]" aria-hidden="true" />
              <div className="space-y-1.5">
                <p className="font-semibold">Supabase Public Environment Keys Needed</p>
                <p className="text-[#435C56]">
                  {authState.publicConfig.configError ??
                    'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are not yet configured in this runtime.'}
                </p>
                <p className="text-xs text-[#435C56]">
                  Configure <code className="font-mono">VITE_SUPABASE_URL</code>,{' '}
                  <code className="font-mono">VITE_SUPABASE_ANON_KEY</code>, and server-side{' '}
                  <code className="font-mono">SUPABASE_URL</code> in Secrets, then restart the
                  server to enable Google Sign-In.
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {authState.status === 'expired' || authState.errorMessage ? (
          <div
            role="alert"
            className="rounded-2xl border border-[#991B1B]/20 bg-[#FEF2F2]/90 p-4 text-sm text-[#991B1B]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                {authState.errorMessage ?? 'Your authentication session expired. Please sign in again.'}
              </p>
            </div>
          </div>
        ) : null}

        {!isSignedIn ? (
          <div className="ws-glass-info rounded-[20px] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
              <div className="space-y-1 text-sm">
                <p className="font-semibold text-[#132A23]">Continue with Google</p>
                <p className="text-[#36554E]">
                  You will be redirected to Google through Supabase Auth (PKCE flow) and returned
                  here with a verified session token.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy || isUnconfigured || authState.status === 'loading'}
              className="ws-cta-emerald inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-full px-5 py-2.5 text-sm font-semibold text-white cursor-pointer disabled:opacity-55"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>
                {authState.status === 'loading'
                  ? 'Checking session…'
                  : authBusy
                    ? 'Redirecting to Google…'
                    : 'Sign in with Google'}
              </span>
            </button>
          </div>
        ) : (
          <div className="space-y-5 border-t border-[#132A23]/10 pt-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0F5132]" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-[#132A23]">
                    {authState.user?.fullName ?? authState.user?.email ?? 'Authenticated User'}
                  </p>
                  {authState.user?.email ? (
                    <p className="font-mono text-xs text-[#435C56]">{authState.user.email}</p>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onRefreshAccess}
                  disabled={checkingAccess}
                  className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium text-[#132A23] cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#0D5E4A] ${checkingAccess ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh Access</span>
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={authBusy}
                  className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium text-[#991B1B] cursor-pointer disabled:opacity-60"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{authBusy ? 'Signing out…' : 'Sign out'}</span>
                </button>
              </div>
            </div>

            <dl className="ws-input-glass grid grid-cols-1 gap-4 rounded-2xl p-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-[#435C56]">Backend Verification</dt>
                <dd className="mt-1 inline-flex items-center gap-1.5 font-semibold text-[#132A23]">
                  {accessState.status === 'active_verified' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#0F5132]" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-[#92400E]" aria-hidden="true" />
                  )}
                  <span>{accessState.status}</span>
                </dd>
              </div>
              <div>
                <dt className="text-[#435C56]">Verified Capability</dt>
                <dd className="mt-1 font-mono text-[#132A23]">{accessState.capability}</dd>
              </div>
              <div>
                <dt className="text-[#435C56]">Session Expires</dt>
                <dd className="mt-1 font-mono text-[#132A23]">
                  {authState.expiresAt
                    ? formatTimestamp(new Date(authState.expiresAt * 1000).toISOString())
                    : '—'}
                </dd>
              </div>
            </dl>

            <p className="text-sm leading-relaxed text-[#435C56]">{accessState.message}</p>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() =>
                  onNavigateTab(
                    accessState.canAccessOrganisationDashboard
                      ? 'organisation'
                      : accessState.canAccessVolunteerDashboard
                        ? 'volunteer'
                        : 'resident',
                  )
                }
                className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white cursor-pointer"
              >
                <span>Open My Workspace</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        <MissingContractNotice
          title="First-Time Self-Registration & Profile Lookup Require Backend Support"
          missingContract="POST /api/v1/auth/register, PATCH /api/v1/me"
          description="Google accounts without an existing server-side profile receive 401 IDENTITY_NOT_FOUND from the existing backend until provisioned in PostgreSQL."
        />

        <div className="border-t border-[#132A23]/10 pt-4 text-xs text-[#435C56]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
            <p className="leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
