import { AlertCircle, CheckCircle2, Clock, Lock, LogIn, RefreshCw, ShieldAlert } from 'lucide-react';
import type { ServerAccessEvaluation } from '../services/accessState.ts';
import type { AuthSessionState } from '../services/supabaseAuth.ts';
import { SpringButton } from './MotionPrimitives.tsx';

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
      <section aria-busy="true" className="ws-glass-card rounded-[22px] p-5 sm:p-6">
        <div className="space-y-3">
          <div className="h-5 w-48 rounded-lg bg-[#D8E7EF]" />
          <div className="h-4 w-3/4 rounded-lg bg-[#E4EFF4]" />
        </div>
      </section>
    );
  }

  if (authState.status === 'unconfigured') {
    return (
      <section className="ws-glass-card rounded-[22px] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#92400E]" aria-hidden="true" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#132A23]">
                Supabase Google OAuth Configuration Required
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.publicConfig.configError ??
                  'Frontend public authentication configuration is not set.'}
              </p>
              <p className="text-xs leading-relaxed text-[#435C56]">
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
      <section className="ws-glass-card rounded-[22px] p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {authState.status === 'expired' ? (
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#991B1B]" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-[#132A23]">
                {authState.status === 'expired'
                  ? 'Authentication Session Expired'
                  : 'Sign in with Google to Continue'}
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.errorMessage ??
                  'WinterShield uses a single Supabase Google Sign-In flow. After authentication, the backend determines your verified profile role and approval status.'}
              </p>
            </div>
          </div>

          <SpringButton
            type="button"
            onClick={onSignIn}
            disabled={authBusy}
            className="ws-cta-emerald inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{authBusy ? 'Redirecting…' : 'Sign in with Google'}</span>
          </SpringButton>
        </div>
      </section>
    );
  }

  const statusDisplay = (() => {
    if (checkingAccess || accessState.status === 'checking') {
      return {
        icon: RefreshCw,
        iconClass: 'text-[#0D5E4A] animate-spin',
        label: 'Verifying server permissions…',
      };
    }
    switch (accessState.status) {
      case 'active_verified':
        return {
          icon: CheckCircle2,
          iconClass: 'text-[#0F5132]',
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
          iconClass: 'text-[#435C56]',
          label: 'Pending Verification',
        };
    }
  })();

  const Icon = statusDisplay.icon;

  return (
    <section className="ws-glass-card rounded-[22px] p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#435C56]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#132A23]">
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
          <p className="text-sm leading-relaxed text-[#435C56]">{accessState.message}</p>
          {authState.errorMessage ? (
            <p className="text-xs font-medium text-[#991B1B]">{authState.errorMessage}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {accessState.status === 'session_expired' ? (
            <SpringButton
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Re-authenticate</span>
            </SpringButton>
          ) : (
            <SpringButton
              type="button"
              onClick={onRefreshAccess}
              disabled={checkingAccess}
              className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 text-[#0D5E4A] ${checkingAccess ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh Access</span>
            </SpringButton>
          )}
        </div>
      </div>
    </section>
  );
}
