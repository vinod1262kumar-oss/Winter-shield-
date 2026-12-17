import { AlertCircle, CheckCircle2, Clock, Lock, LogIn, RefreshCw, ShieldAlert } from 'lucide-react';
import type { ServerAccessEvaluation } from '../services/accessState.ts';
import type { AuthSessionState } from '../services/supabaseAuth.ts';

interface AuthGateBannerProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  checkingAccess: boolean;
  onSignIn: () => void;
  onRefreshAccess: () => void;
}

export function AuthGateBanner({
  authState,
  accessState,
  authBusy,
  checkingAccess,
  onSignIn,
  onRefreshAccess,
}: AuthGateBannerProps) {
  if (authState.status === 'loading') {
    return (
      <section aria-busy="true" className="ws-surface rounded-2xl p-6">
        <div className="space-y-3">
          <div className="h-5 w-48 rounded bg-[#EEF1EC]" />
          <div className="h-4 w-3/4 rounded bg-[#EEF1EC]" />
        </div>
      </section>
    );
  }

  if (authState.status === 'unconfigured') {
    return (
      <section className="ws-surface rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E]" aria-hidden="true" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#17241B]">
                Supabase Google OAuth Configuration Required
              </h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {authState.publicConfig.configError ??
                  'Frontend public authentication configuration is not set.'}
              </p>
              <p className="text-xs leading-relaxed text-[#4C5B50]">
                Configure public client keys <code className="font-mono">VITE_SUPABASE_URL</code>{' '}
                and <code className="font-mono">VITE_SUPABASE_ANON_KEY</code> along with server-side{' '}
                <code className="font-mono">SUPABASE_URL</code> and Google OAuth redirect URLs in
                Supabase Auth before signing in.
              </p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (authState.status === 'signed_out' || authState.status === 'expired') {
    return (
      <section className="ws-surface rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {authState.status === 'expired' ? (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#991B1B]" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#17241B]">
                {authState.status === 'expired'
                  ? 'Authentication Session Expired'
                  : 'Sign in with Google to Continue'}
              </h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {authState.errorMessage ??
                  'WinterShield uses a single Supabase Google Sign-In flow. After authentication, the backend determines your verified profile role and approval status.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignIn}
            disabled={authBusy}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#24402E]"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{authBusy ? 'Redirecting…' : 'Sign in with Google'}</span>
          </button>
        </div>
      </section>
    );
  }

  // Signed in — display verified backend access evaluation
  const statusDisplay = (() => {
    if (checkingAccess || accessState.status === 'checking') {
      return {
        icon: RefreshCw,
        iconClass: 'text-[#4E6747] animate-spin',
        label: 'Verifying server permissions…',
      };
    }
    switch (accessState.status) {
      case 'active_verified':
        return {
          icon: CheckCircle2,
          iconClass: 'text-[#1B5E3A]',
          label: 'Authenticated & Server-Verified',
        };
      case 'account_inactive':
      case 'organisation_not_approved':
      case 'identity_not_found':
        return {
          icon: Clock,
          iconClass: 'text-[#92400E]',
          label: 'Approval or Provisioning Required',
        };
      case 'session_expired':
      case 'auth_provider_unconfigured':
      case 'database_unavailable':
      case 'error':
        return {
          icon: AlertCircle,
          iconClass: 'text-[#991B1B]',
          label: 'Access Check Blocked',
        };
      default:
        return {
          icon: Lock,
          iconClass: 'text-[#4C5B50]',
          label: 'Pending Verification',
        };
    }
  })();

  const Icon = statusDisplay.icon;

  return (
    <section className="ws-surface rounded-2xl p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#4C5B50]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#17241B]">
              <Icon className={`h-4 w-4 ${statusDisplay.iconClass}`} aria-hidden="true" />
              <span>{statusDisplay.label}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{authState.user?.fullName ?? authState.user?.email ?? 'Google Account'}</span>
            {authState.user?.email && authState.user?.fullName ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="break-all font-mono">{authState.user.email}</span>
              </>
            ) : null}
          </div>
          <p className="text-sm leading-relaxed text-[#4C5B50]">{accessState.message}</p>
          {authState.errorMessage ? (
            <p className="text-xs font-medium text-[#991B1B]">{authState.errorMessage}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {accessState.status === 'session_expired' ? (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#1B3123]"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Re-authenticate</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRefreshAccess}
              disabled={checkingAccess}
              className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 text-[#24402E] ${checkingAccess ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh Access</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
