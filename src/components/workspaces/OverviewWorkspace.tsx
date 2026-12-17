import {
  AlertTriangle,
  Building2,
  Check,
  ChevronRight,
  ClipboardList,
  HeartHandshake,
  LogIn,
  Mail,
  RefreshCw,
  UserCog,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { HealthData, ReadinessData } from '../../../shared/index.ts';
import { EMERGENCY_NON_DISPATCH_NOTICE } from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type { RememberedPersonProfile } from '../../services/cookieConsent.ts';
import type { EndpointCheckResult } from '../../services/statusApi.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import { APPLE_EASE, StaggerReveal } from '../MotionPrimitives.tsx';
import { ShieldMark } from '../ShieldMark.tsx';
import type { ResidentSubview, WorkspaceTab } from '../TopNav.tsx';

interface OverviewWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  rememberedProfile?: RememberedPersonProfile;
  authBusy: boolean;
  healthResult: EndpointCheckResult<HealthData> | null;
  readyResult: EndpointCheckResult<ReadinessData> | null;
  loadingStatus: boolean;
  onSignIn: () => void;
  onRefreshAccess?: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
  onOpenResidentSubview: (subview: ResidentSubview) => void;
}

export function OverviewWorkspace({
  authState,
  accessState,
  rememberedProfile,
  authBusy,
  healthResult,
  readyResult,
  loadingStatus,
  onSignIn,
  onRefreshAccess,
  onNavigateTab,
  onOpenResidentSubview,
}: OverviewWorkspaceProps) {
  const isSignedIn = authState.status === 'signed_in';
  const isDatabaseError =
    isSignedIn &&
    (accessState.status === 'database_unavailable' ||
      accessState.status === 'error' ||
      accessState.errorCode === 'DATABASE_ERROR' ||
      accessState.errorCode === 'DATABASE_UNAVAILABLE');

  const isOrgActor = isSignedIn && !isDatabaseError && accessState.canAccessOrganisationDashboard;
  const isVolunteerActor =
    isSignedIn && !isDatabaseError && accessState.canAccessVolunteerDashboard && !isOrgActor;
  const isResidentActor =
    isSignedIn &&
    !isDatabaseError &&
    accessState.status === 'active_verified' &&
    (accessState.capability === 'resident_projection' || accessState.capability === 'unverified_empty');
  const isPendingOrUnverified =
    isSignedIn && !isDatabaseError && !isOrgActor && !isVolunteerActor && !isResidentActor;

  const displayName =
    accessState.actor?.displayName ||
    rememberedProfile?.displayName ||
    authState.user?.fullName?.split(' ')[0] ||
    'Resident';

  const heroGreeting = isOrgActor
    ? accessState.actor?.role === 'PLATFORM_ADMIN'
      ? `Hello, ${displayName}`
      : `Hello, ${displayName}`
    : isVolunteerActor
      ? `Hello, ${displayName}`
      : isSignedIn
        ? `Hello, ${displayName}`
        : 'Hello, Resident';

  const heroSubtitle = isDatabaseError
    ? 'A temporary service issue interrupted verification.'
    : isPendingOrUnverified
      ? accessState.message
      : 'You are not alone.';

  // Real live status summary derived strictly from /api/v1/health + /api/v1/ready
  const isApiHealthy = Boolean(healthResult?.ok && healthResult.data?.status === 'ok');
  const dbState = readyResult?.data?.database?.state ?? null;
  const isAllOperational = isApiHealthy && dbState === 'connected';

  const systemStatusSummary = (() => {
    if (loadingStatus && !healthResult && !readyResult) {
      return {
        label: 'Checking live services…',
        dotClass: 'bg-[#64748B]',
        badgeBg: 'bg-[#64748B]/20 text-[#36554E]',
        isHealthy: false,
      };
    }
    if (isAllOperational) {
      return {
        label: 'All Services Operational',
        dotClass: 'bg-[#10B981]',
        badgeBg: 'bg-[#129666] text-white',
        isHealthy: true,
      };
    }
    if (isApiHealthy && dbState === 'unconfigured') {
      return {
        label: 'Database Not Configured',
        dotClass: 'bg-[#D97706]',
        badgeBg: 'bg-[#FEF3C7] text-[#92400E]',
        isHealthy: false,
      };
    }
    if (isApiHealthy) {
      return {
        label: 'Database Unavailable',
        dotClass: 'bg-[#DC2626]',
        badgeBg: 'bg-[#FEE2E2] text-[#991B1B]',
        isHealthy: false,
      };
    }
    return {
      label: 'API Service Unreachable',
      dotClass: 'bg-[#DC2626]',
      badgeBg: 'bg-[#FEE2E2] text-[#991B1B]',
      isHealthy: false,
    };
  })();

  const handlePrimaryHeroAction = () => {
    if (isDatabaseError) {
      onRefreshAccess?.();
      return;
    }
    if (isOrgActor) {
      onNavigateTab('organisation');
      return;
    }
    if (isVolunteerActor) {
      onNavigateTab('volunteer');
      return;
    }
    if (isPendingOrUnverified) {
      onNavigateTab('profiles');
      return;
    }
    onOpenResidentSubview('new-request');
  };

  return (
    <div className="mx-auto max-w-2xl lg:max-w-4xl space-y-5">
      {/* Alpine Hero Greeting + Immediate Primary CTA (no entrance delay) */}
      <section className="pt-2 sm:pt-4 space-y-5">
        <div className="space-y-1 px-1">
          <h1 className="text-[30px] sm:text-4xl font-semibold tracking-tight text-white drop-shadow-xs">
            {heroGreeting}
          </h1>
          <p className="text-base sm:text-lg text-white/88 leading-snug max-w-xl">
            {heroSubtitle}
          </p>
        </div>

        {/* Glowing Emerald Pill Hero CTA matching "Request Help >" */}
        {isOrgActor ? (
          <motion.button
            type="button"
            onClick={handlePrimaryHeroAction}
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
            className="ws-cta-glow flex w-full min-h-[64px] items-center justify-between rounded-full px-6 py-4 text-white cursor-pointer"
          >
            <span className="flex items-center gap-3.5 text-lg sm:text-xl font-semibold">
              <Building2 className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span>
                {accessState.actor?.role === 'PLATFORM_ADMIN'
                  ? 'Open Platform Admin Portal'
                  : 'Open Organisation Portal'}
              </span>
            </span>
            <ChevronRight className="h-6 w-6 shrink-0 opacity-90" aria-hidden="true" />
          </motion.button>
        ) : isVolunteerActor ? (
          <motion.button
            type="button"
            onClick={handlePrimaryHeroAction}
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
            className="ws-cta-glow flex w-full min-h-[64px] items-center justify-between rounded-full px-6 py-4 text-white cursor-pointer"
          >
            <span className="flex items-center gap-3.5 text-lg sm:text-xl font-semibold">
              <HeartHandshake className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span>Open Volunteer Assignments</span>
            </span>
            <ChevronRight className="h-6 w-6 shrink-0 opacity-90" aria-hidden="true" />
          </motion.button>
        ) : isDatabaseError ? (
          <motion.button
            type="button"
            onClick={handlePrimaryHeroAction}
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
            className="ws-cta-glow flex w-full min-h-[64px] items-center justify-between rounded-full px-6 py-4 text-white cursor-pointer"
          >
            <span className="flex items-center gap-3.5 text-lg sm:text-xl font-semibold">
              <RefreshCw className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span>Retry Access Check</span>
            </span>
            <ChevronRight className="h-6 w-6 shrink-0 opacity-90" aria-hidden="true" />
          </motion.button>
        ) : (
          <motion.button
            type="button"
            onClick={handlePrimaryHeroAction}
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
            className="ws-cta-glow flex w-full min-h-[64px] items-center justify-between rounded-full px-6 py-4 text-white cursor-pointer"
          >
            <span className="flex items-center gap-3.5 text-lg sm:text-xl font-semibold">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
                <AlertTriangle className="h-5 w-5 fill-white text-[#0E5A47]" aria-hidden="true" />
              </span>
              <span>{isPendingOrUnverified ? 'Account Status & Request Help' : 'Request Help'}</span>
            </span>
            <ChevronRight className="h-6 w-6 shrink-0 opacity-90" aria-hidden="true" />
          </motion.button>
        )}
      </section>

      {/* Live System Status Frosted Card */}
      <StaggerReveal delay={0.04}>
        <button
          type="button"
          onClick={() => onNavigateTab('system')}
          className="ws-glass-card flex w-full items-center justify-between gap-4 rounded-[22px] px-5 py-4 text-left transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className={`mt-2 h-2.5 w-2.5 shrink-0 rounded-full ${systemStatusSummary.dotClass}`}
            />
            <div>
              <p className="text-xs font-medium text-[#435C56]">System Status</p>
              <p className="mt-0.5 text-base sm:text-lg font-semibold text-[#132A23]">
                {systemStatusSummary.label}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${systemStatusSummary.badgeBg}`}
          >
            {systemStatusSummary.isHealthy ? (
              <Check className="h-5 w-5" strokeWidth={2.5} aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>
      </StaggerReveal>

      {/* Quick Access Grid matching reference */}
      <StaggerReveal delay={0.08} className="space-y-3">
        <h2 className="px-1 text-base font-semibold text-[#132A23]">Quick Access</h2>

        <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
          {isOrgActor ? (
            <button
              type="button"
              onClick={() => onNavigateTab('organisation')}
              className="ws-glass-card flex flex-col items-center justify-center gap-2.5 rounded-[22px] px-4 py-5 text-center transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer"
            >
              <Building2 className="h-6 w-6 text-[#132A23]" strokeWidth={1.8} aria-hidden="true" />
              <span className="inline-flex items-center gap-1 text-sm sm:text-base font-semibold text-[#132A23]">
                <span>Incident Queue</span>
                <ChevronRight className="h-4 w-4 text-[#435C56]" aria-hidden="true" />
              </span>
            </button>
          ) : isVolunteerActor ? (
            <button
              type="button"
              onClick={() => onNavigateTab('volunteer')}
              className="ws-glass-card flex flex-col items-center justify-center gap-2.5 rounded-[22px] px-4 py-5 text-center transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer"
            >
              <HeartHandshake className="h-6 w-6 text-[#132A23]" strokeWidth={1.8} aria-hidden="true" />
              <span className="inline-flex items-center gap-1 text-sm sm:text-base font-semibold text-[#132A23]">
                <span>Assignments</span>
                <ChevronRight className="h-4 w-4 text-[#435C56]" aria-hidden="true" />
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenResidentSubview('my-requests')}
              className="ws-glass-card flex flex-col items-center justify-center gap-2.5 rounded-[22px] px-4 py-5 text-center transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer"
            >
              <ClipboardList className="h-6 w-6 text-[#132A23]" strokeWidth={1.8} aria-hidden="true" />
              <span className="inline-flex items-center gap-1 text-sm sm:text-base font-semibold text-[#132A23]">
                <span>My Requests</span>
                <ChevronRight className="h-4 w-4 text-[#435C56]" aria-hidden="true" />
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              isOrgActor || isVolunteerActor
                ? onNavigateTab('profiles')
                : onOpenResidentSubview('messages')
            }
            className="ws-glass-card flex flex-col items-center justify-center gap-2.5 rounded-[22px] px-4 py-5 text-center transition-transform duration-200 hover:-translate-y-0.5 cursor-pointer"
          >
            {isOrgActor || isVolunteerActor ? (
              <UserCog className="h-6 w-6 text-[#132A23]" strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Mail className="h-6 w-6 text-[#132A23]" strokeWidth={1.8} aria-hidden="true" />
            )}
            <span className="inline-flex items-center gap-1 text-sm sm:text-base font-semibold text-[#132A23]">
              <span>{isOrgActor || isVolunteerActor ? 'Profile & Settings' : 'Messages'}</span>
              <ChevronRight className="h-4 w-4 text-[#435C56]" aria-hidden="true" />
            </span>
          </button>
        </div>

        {/* Unauthenticated Sign-In / Role Setup shortcut strip */}
        {!isSignedIn ? (
          <div className="ws-glass-card flex flex-col gap-3 rounded-[22px] p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs sm:text-sm text-[#36554E]">
              Sign in with Google to verify your WinterShield role and unlock coordination tools.
            </p>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="ws-cta-emerald inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-55"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{authBusy ? 'Connecting…' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('role-setup')}
                className="ws-glass-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-[#132A23] cursor-pointer"
              >
                <UserCog className="h-3.5 w-3.5 text-[#0D5E4A]" aria-hidden="true" />
                <span>Who Are You?</span>
              </button>
            </div>
          </div>
        ) : null}
      </StaggerReveal>

      {/* Bottom Sky-Ice WinterShield Info Banner matching reference */}
      <StaggerReveal delay={0.12}>
        <section
          aria-label="WinterShield Emergency Notice"
          className="ws-glass-info rounded-[22px] p-4 sm:p-5"
        >
          <div className="flex items-start gap-3.5">
            <ShieldMark variant="ice" className="h-9 w-9 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <h3 className="text-base font-semibold text-[#132A23]">WinterShield</h3>
              <p className="text-xs sm:text-sm leading-relaxed text-[#36554E]">
                Ready to coordinate community winter support. {EMERGENCY_NON_DISPATCH_NOTICE}
              </p>
            </div>
          </div>
        </section>
      </StaggerReveal>
    </div>
  );
}
