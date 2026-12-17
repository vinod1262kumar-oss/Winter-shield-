import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Cookie } from 'lucide-react';
import type { HealthData, ReadinessData } from '../shared/index.ts';
import { EMERGENCY_NON_DISPATCH_NOTICE, type HelpRequestView } from '../shared/schemas.ts';
import { AuthGateBanner } from './components/AuthGateBanner.tsx';
import { CookieConsentBanner } from './components/CookieConsentBanner.tsx';
import { PageTransition, WinterMotionRoot } from './components/MotionPrimitives.tsx';
import { TopNav, type ResidentSubview, type WorkspaceTab } from './components/TopNav.tsx';
import { WinterBackdrop } from './components/WinterBackdrop.tsx';
import { LoginWorkspace } from './components/workspaces/LoginWorkspace.tsx';
import { OrganisationWorkspace } from './components/workspaces/OrganisationWorkspace.tsx';
import { OverviewWorkspace } from './components/workspaces/OverviewWorkspace.tsx';
import { ProfilesWorkspace } from './components/workspaces/ProfilesWorkspace.tsx';
import { ResidentWorkspace } from './components/workspaces/ResidentWorkspace.tsx';
import { RoleOnboardingWorkspace } from './components/workspaces/RoleOnboardingWorkspace.tsx';
import { SystemStatusWorkspace } from './components/workspaces/SystemStatusWorkspace.tsx';
import { VolunteerWorkspace } from './components/workspaces/VolunteerWorkspace.tsx';
import {
  evaluateServerAccessFromMeAndList,
  selectOrganisationVisibleRequests,
  selectResidentVisibleRequests,
  selectVolunteerVisibleRequests,
  type ServerAccessEvaluation,
} from './services/accessState.ts';
import {
  clearRememberedProfileCookie,
  EMPTY_REMEMBERED_PROFILE,
  readCookieConsent,
  readRememberedProfile,
  writeCookieConsent,
  writeRememberedProfile,
  type CookieConsentPreferences,
  type RememberedPersonProfile,
} from './services/cookieConsent.ts';
import { getMe, listHelpRequests } from './services/helpRequestsApi.ts';
import {
  fetchHealthStatus,
  fetchReadinessStatus,
  type EndpointCheckResult,
} from './services/statusApi.ts';
import {
  defaultSupabaseAuthAdapter,
  isSessionExpired,
  mapSupabaseSessionToUser,
  type AuthSessionState,
} from './services/supabaseAuth.ts';

const IDLE_ACCESS: ServerAccessEvaluation = {
  status: 'idle',
  capability: 'unverified_empty',
  actor: null,
  canAccessOperationalDashboards: false,
  canSubmitHelpRequest: false,
  canAccessOrganisationDashboard: false,
  canAccessVolunteerDashboard: false,
  errorCode: null,
  message: 'Sign in with Google to verify your server-side profile access.',
};

function resolveInitialTab(): WorkspaceTab {
  if (typeof window === 'undefined') {
    return 'overview';
  }
  const pathname = window.location.pathname.toLowerCase();
  if (pathname === '/login') {
    return 'login';
  }
  if (pathname === '/profiles' || pathname === '/profile' || pathname === '/settings') {
    return 'profiles';
  }
  if (pathname === '/who-are-you' || pathname === '/role' || pathname === '/role-setup') {
    return 'role-setup';
  }
  return 'overview';
}

function buildSessionState(
  session: Session | null,
  publicConfig: AuthSessionState['publicConfig'],
  errorMessage: string | null = null,
): AuthSessionState {
  if (!publicConfig.configured) {
    return {
      status: 'unconfigured',
      accessToken: null,
      expiresAt: null,
      user: null,
      errorMessage: publicConfig.configError,
      publicConfig,
    };
  }

  if (!session) {
    return {
      status: 'signed_out',
      accessToken: null,
      expiresAt: null,
      user: null,
      errorMessage,
      publicConfig,
    };
  }

  if (isSessionExpired(session)) {
    return {
      status: 'expired',
      accessToken: null,
      expiresAt: session.expires_at ?? null,
      user: mapSupabaseSessionToUser(session),
      errorMessage: errorMessage ?? 'Your session has expired. Please sign in with Google again.',
      publicConfig,
    };
  }

  return {
    status: 'signed_in',
    accessToken: session.access_token,
    expiresAt: session.expires_at ?? null,
    user: mapSupabaseSessionToUser(session),
    errorMessage,
    publicConfig,
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(resolveInitialTab);
  const [residentSubview, setResidentSubview] = useState<ResidentSubview>('new-request');
  const [authBusy, setAuthBusy] = useState(false);

  const [cookieConsent, setCookieConsent] = useState<CookieConsentPreferences | null>(() =>
    readCookieConsent(),
  );
  const [rememberedProfile, setRememberedProfile] = useState<RememberedPersonProfile>(
    () => readRememberedProfile() ?? EMPTY_REMEMBERED_PROFILE,
  );
  const [cookieManagerOpen, setCookieManagerOpen] = useState(false);

  const initialConfig = useMemo(() => defaultSupabaseAuthAdapter.getConfig(), []);
  const [authState, setAuthState] = useState<AuthSessionState>(() => ({
    status: initialConfig.configured ? 'loading' : 'unconfigured',
    accessToken: null,
    expiresAt: null,
    user: null,
    errorMessage: initialConfig.configError,
    publicConfig: initialConfig,
  }));

  const [accessState, setAccessState] = useState<ServerAccessEvaluation>(IDLE_ACCESS);
  const [requests, setRequests] = useState<HelpRequestView[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  // Live backend health & database readiness state shared honestly across Home and System Status
  const [loadingSystemStatus, setLoadingSystemStatus] = useState(true);
  const [healthResult, setHealthResult] = useState<EndpointCheckResult<HealthData> | null>(null);
  const [readyResult, setReadyResult] = useState<EndpointCheckResult<ReadinessData> | null>(null);
  const [lastStatusCheckAt, setLastStatusCheckAt] = useState<string | null>(null);

  const refreshSystemStatus = useCallback(async (signal?: AbortSignal) => {
    setLoadingSystemStatus(true);
    try {
      const [health, ready] = await Promise.all([
        fetchHealthStatus(signal),
        fetchReadinessStatus(signal),
      ]);
      if (signal?.aborted) {
        return;
      }
      setHealthResult(health);
      setReadyResult(ready);
      setLastStatusCheckAt(new Date().toISOString());
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    } finally {
      if (!signal?.aborted) {
        setLoadingSystemStatus(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshSystemStatus(controller.signal);
    return () => controller.abort();
  }, [refreshSystemStatus]);

  const handleAcceptAllCookies = useCallback(() => {
    const nextConsent = writeCookieConsent({
      rememberProfile: true,
      rememberRoleSelection: true,
      rememberWorkspaceFilters: true,
    });
    setCookieConsent(nextConsent);
    setRememberedProfile((prev) => writeRememberedProfile(prev, nextConsent) ?? prev);
  }, []);

  const handleRejectOptionalCookies = useCallback(() => {
    const nextConsent = writeCookieConsent({
      rememberProfile: false,
      rememberRoleSelection: false,
      rememberWorkspaceFilters: false,
    });
    setCookieConsent(nextConsent);
    clearRememberedProfileCookie();
    setRememberedProfile(EMPTY_REMEMBERED_PROFILE);
  }, []);

  const handleSaveCustomCookies = useCallback(
    (prefs: {
      rememberProfile: boolean;
      rememberRoleSelection: boolean;
      rememberWorkspaceFilters: boolean;
    }) => {
      const nextConsent = writeCookieConsent(prefs);
      setCookieConsent(nextConsent);
      if (!nextConsent.rememberProfile && !nextConsent.rememberRoleSelection) {
        setRememberedProfile(EMPTY_REMEMBERED_PROFILE);
      } else {
        setRememberedProfile(
          (prev) => writeRememberedProfile(prev, nextConsent) ?? EMPTY_REMEMBERED_PROFILE,
        );
      }
    },
    [],
  );

  const handleSaveProfile = useCallback(
    (next: Partial<RememberedPersonProfile>) => {
      setRememberedProfile((prev) => {
        const merged: RememberedPersonProfile = {
          role: next.role !== undefined ? next.role : prev.role,
          displayName: next.displayName !== undefined ? next.displayName : prev.displayName,
          approximateArea:
            next.approximateArea !== undefined ? next.approximateArea : prev.approximateArea,
          contactHint: next.contactHint !== undefined ? next.contactHint : prev.contactHint,
          updatedAt: new Date().toISOString(),
        };
        if (cookieConsent && (cookieConsent.rememberProfile || cookieConsent.rememberRoleSelection)) {
          return writeRememberedProfile(merged, cookieConsent) ?? merged;
        }
        return merged;
      });
    },
    [cookieConsent],
  );

  const handleForgetProfile = useCallback(() => {
    clearRememberedProfileCookie();
    setRememberedProfile(EMPTY_REMEMBERED_PROFILE);
  }, []);

  const refreshServerAccessAndRequests = useCallback(
    async (accessToken: string, signal?: AbortSignal) => {
      setLoadingRequests(true);
      setAccessState((prev) => ({ ...prev, status: 'checking' }));
      try {
        const meResult = await getMe(accessToken, { signal });
        if (signal?.aborted) {
          return;
        }
        if (!meResult.ok) {
          setAccessState(evaluateServerAccessFromMeAndList(meResult));
          setRequests([]);
          return;
        }

        const actor = meResult.data;
        const blockedOrgActor =
          (actor.role === 'ORG_ADMIN' &&
            (!actor.organisationId || actor.organisationApprovalStatus !== 'APPROVED')) ||
          (actor.role === 'RESPONDER' &&
            Boolean(actor.organisationId) &&
            actor.organisationApprovalStatus !== 'APPROVED');

        if (blockedOrgActor) {
          setAccessState(evaluateServerAccessFromMeAndList(meResult));
          setRequests([]);
          return;
        }

        const listResult = await listHelpRequests(accessToken, undefined, { signal });
        if (signal?.aborted) {
          return;
        }
        setAccessState(evaluateServerAccessFromMeAndList(meResult, listResult));
        setRequests(listResult.ok ? listResult.data : []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setAccessState({
          ...IDLE_ACCESS,
          status: 'error',
          errorCode: 'NETWORK_ERROR',
          message: 'Unable to verify server permissions right now.',
        });
        setRequests([]);
      } finally {
        if (!signal?.aborted) {
          setLoadingRequests(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const publicConfig = defaultSupabaseAuthAdapter.getConfig();
    if (!publicConfig.configured) {
      setAuthState(buildSessionState(null, publicConfig));
      setAccessState({
        ...IDLE_ACCESS,
        status: 'auth_provider_unconfigured',
        message: publicConfig.configError ?? 'Frontend Supabase configuration missing.',
      });
      return;
    }

    let mounted = true;

    void defaultSupabaseAuthAdapter.getSession().then(({ session, errorMessage }) => {
      if (!mounted) {
        return;
      }
      setAuthState(buildSessionState(session, publicConfig, errorMessage));
    });

    const unsubscribe = defaultSupabaseAuthAdapter.onAuthStateChange((event, session) => {
      if (!mounted) {
        return;
      }
      if (event === 'SIGNED_OUT') {
        setRequests([]);
        setAccessState(IDLE_ACCESS);
      }
      setAuthState(buildSessionState(session, publicConfig));
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (authState.status !== 'signed_in' || !authState.accessToken) {
      setRequests([]);
      if (authState.status !== 'unconfigured') {
        setAccessState(IDLE_ACCESS);
      }
      return;
    }

    const controller = new AbortController();
    void refreshServerAccessAndRequests(authState.accessToken, controller.signal);
    return () => controller.abort();
  }, [authState.status, authState.accessToken, refreshServerAccessAndRequests]);

  const handleSignIn = useCallback(async () => {
    setAuthBusy(true);
    try {
      const redirectTo = typeof window !== 'undefined' ? window.location.origin : '';
      const { errorMessage } = await defaultSupabaseAuthAdapter.signInWithGoogle(redirectTo);
      if (errorMessage) {
        setAuthState((prev) => ({ ...prev, errorMessage }));
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      const { errorMessage } = await defaultSupabaseAuthAdapter.signOut();
      setRequests([]);
      setAccessState(IDLE_ACCESS);
      setAuthState((prev) => buildSessionState(null, prev.publicConfig, errorMessage));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSessionExpired = useCallback(() => {
    setRequests([]);
    setAuthState((prev) => ({
      ...prev,
      status: 'expired',
      accessToken: null,
      errorMessage: 'Your backend authentication token expired or was rejected. Sign in again.',
    }));
  }, []);

  const handleManualRefresh = useCallback(async () => {
    if (authState.status === 'signed_in' && authState.accessToken) {
      await refreshServerAccessAndRequests(authState.accessToken);
    }
  }, [authState.status, authState.accessToken, refreshServerAccessAndRequests]);

  const handleOpenResidentSubview = useCallback((subview: ResidentSubview) => {
    setResidentSubview(subview);
    setActiveTab('resident');
  }, []);

  const residentRequests = useMemo(
    () => selectResidentVisibleRequests(requests, accessState),
    [requests, accessState],
  );

  const organisationRequests = useMemo(
    () => selectOrganisationVisibleRequests(requests, accessState),
    [requests, accessState],
  );

  const volunteerRequests = useMemo(
    () => selectVolunteerVisibleRequests(requests, accessState),
    [requests, accessState],
  );

  const activeRequestsCount = useMemo(
    () => requests.filter((r) => r.assistanceStatus !== 'RESOLVED').length,
    [requests],
  );

  const showAuthBanner =
    activeTab !== 'login' &&
    activeTab !== 'role-setup' &&
    activeTab !== 'profiles' &&
    activeTab !== 'overview' &&
    ((activeTab === 'resident' && residentSubview !== 'messages') ||
      activeTab === 'organisation' ||
      activeTab === 'volunteer' ||
      Boolean(authState.errorMessage));

  const transitionKey = activeTab === 'resident' ? `resident:${residentSubview}` : activeTab;

  return (
    <WinterMotionRoot>
      <div className="relative min-h-screen flex flex-col text-[#132A23]">
        <WinterBackdrop />

        <div className="relative z-10 flex min-h-screen flex-col">
          <TopNav
            activeTab={activeTab}
            residentSubview={residentSubview}
            onSelectTab={setActiveTab}
            onOpenResidentSubview={handleOpenResidentSubview}
            authState={authState}
            accessState={accessState}
            authBusy={authBusy}
            activeRequestsCount={activeRequestsCount}
            onSignIn={() => void handleSignIn()}
            onSignOut={() => void handleSignOut()}
          />

          <main className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 pt-5 pb-24 sm:px-6 sm:pt-7 lg:pb-10">
            {showAuthBanner ? (
              <AuthGateBanner
                authState={authState}
                accessState={accessState}
                authBusy={authBusy}
                checkingAccess={loadingRequests}
                onSignIn={() => void handleSignIn()}
                onRefreshAccess={() => void handleManualRefresh()}
              />
            ) : null}

            <PageTransition routeKey={transitionKey} className="space-y-5">
              {activeTab === 'overview' ? (
                <OverviewWorkspace
                  authState={authState}
                  accessState={accessState}
                  rememberedProfile={rememberedProfile}
                  authBusy={authBusy}
                  healthResult={healthResult}
                  readyResult={readyResult}
                  loadingStatus={loadingSystemStatus}
                  onSignIn={() => void handleSignIn()}
                  onRefreshAccess={() => void handleManualRefresh()}
                  onNavigateTab={setActiveTab}
                  onOpenResidentSubview={handleOpenResidentSubview}
                />
              ) : null}

              {activeTab === 'role-setup' ? (
                <RoleOnboardingWorkspace
                  authState={authState}
                  accessState={accessState}
                  consent={cookieConsent}
                  rememberedProfile={rememberedProfile}
                  onSaveProfile={handleSaveProfile}
                  onOpenCookieManager={() => setCookieManagerOpen(true)}
                  onNavigateTab={setActiveTab}
                />
              ) : null}

              {activeTab === 'profiles' ? (
                <ProfilesWorkspace
                  authState={authState}
                  accessState={accessState}
                  authBusy={authBusy}
                  checkingAccess={loadingRequests}
                  consent={cookieConsent}
                  rememberedProfile={rememberedProfile}
                  onSaveProfile={handleSaveProfile}
                  onForgetProfile={handleForgetProfile}
                  onOpenCookieManager={() => setCookieManagerOpen(true)}
                  onAcceptAllCookies={handleAcceptAllCookies}
                  onRejectOptionalCookies={handleRejectOptionalCookies}
                  onSignIn={() => void handleSignIn()}
                  onSignOut={() => void handleSignOut()}
                  onRefreshAccess={() => void handleManualRefresh()}
                  onNavigateTab={setActiveTab}
                />
              ) : null}

              {activeTab === 'login' ? (
                <LoginWorkspace
                  authState={authState}
                  accessState={accessState}
                  authBusy={authBusy}
                  checkingAccess={loadingRequests}
                  onSignIn={() => void handleSignIn()}
                  onSignOut={() => void handleSignOut()}
                  onRefreshAccess={() => void handleManualRefresh()}
                  onNavigateTab={setActiveTab}
                />
              ) : null}

              {activeTab === 'resident' ? (
                <ResidentWorkspace
                  authState={authState}
                  accessState={accessState}
                  rememberedProfile={rememberedProfile}
                  requests={residentRequests}
                  loadingRequests={loadingRequests}
                  activeSubview={residentSubview}
                  onChangeSubview={setResidentSubview}
                  onBackHome={() => setActiveTab('overview')}
                  onSignIn={() => void handleSignIn()}
                  onRefreshRequests={handleManualRefresh}
                  onSessionExpired={handleSessionExpired}
                />
              ) : null}

              {activeTab === 'organisation' ? (
                <OrganisationWorkspace
                  authState={authState}
                  accessState={accessState}
                  requests={organisationRequests}
                  loadingRequests={loadingRequests}
                  onRefreshRequests={handleManualRefresh}
                  onSessionExpired={handleSessionExpired}
                />
              ) : null}

              {activeTab === 'volunteer' ? (
                <VolunteerWorkspace
                  authState={authState}
                  accessState={accessState}
                  requests={volunteerRequests}
                  loadingRequests={loadingRequests}
                  onRefreshRequests={handleManualRefresh}
                  onSessionExpired={handleSessionExpired}
                />
              ) : null}

              {activeTab === 'system' ? (
                <SystemStatusWorkspace
                  healthResult={healthResult}
                  readyResult={readyResult}
                  loading={loadingSystemStatus}
                  lastCheckedAt={lastStatusCheckAt}
                  onRefresh={() => void refreshSystemStatus()}
                />
              ) : null}
            </PageTransition>
          </main>

          <footer className="border-t border-white/55 bg-[#E6F0F5]/75 backdrop-blur-md px-4 pt-5 pb-24 text-xs text-[#435C56] sm:px-6 lg:pb-6">
            <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <p className="font-semibold text-[#132A23]">WinterShield Emergency Coordination</p>
                <button
                  type="button"
                  onClick={() => setCookieManagerOpen(true)}
                  className="ws-glass-btn inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-[#0D5E4A] cursor-pointer"
                >
                  <Cookie className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cookie Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('login')}
                  className="text-xs font-semibold text-[#0D5E4A] underline-offset-4 hover:underline cursor-pointer"
                >
                  Sign-In Page
                </button>
              </div>
              <p className="max-w-2xl leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
            </div>
          </footer>
        </div>

        <CookieConsentBanner
          consent={cookieConsent}
          manageOpen={cookieManagerOpen}
          onOpenManage={() => setCookieManagerOpen(true)}
          onCloseManage={() => setCookieManagerOpen(false)}
          onAcceptAll={handleAcceptAllCookies}
          onRejectNonEssential={handleRejectOptionalCookies}
          onSaveCustom={handleSaveCustomCookies}
        />
      </div>
    </WinterMotionRoot>
  );
}
