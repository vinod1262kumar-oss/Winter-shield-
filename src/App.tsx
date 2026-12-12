import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { EMERGENCY_NON_DISPATCH_NOTICE, type HelpRequestView } from '../shared/schemas.ts';
import { AuthGateBanner } from './components/AuthGateBanner.tsx';
import { TopNav, type WorkspaceTab } from './components/TopNav.tsx';
import { LoginWorkspace } from './components/workspaces/LoginWorkspace.tsx';
import { OrganisationWorkspace } from './components/workspaces/OrganisationWorkspace.tsx';
import { OverviewWorkspace } from './components/workspaces/OverviewWorkspace.tsx';
import { ResidentWorkspace } from './components/workspaces/ResidentWorkspace.tsx';
import { SystemStatusWorkspace } from './components/workspaces/SystemStatusWorkspace.tsx';
import { VolunteerWorkspace } from './components/workspaces/VolunteerWorkspace.tsx';
import {
  evaluateServerAccessFromListResult,
  selectOrganisationVisibleRequests,
  selectResidentVisibleRequests,
  selectVolunteerVisibleRequests,
  type ServerAccessEvaluation,
} from './services/accessState.ts';
import { listHelpRequests } from './services/helpRequestsApi.ts';
import {
  defaultSupabaseAuthAdapter,
  isSessionExpired,
  mapSupabaseSessionToUser,
  type AuthSessionState,
} from './services/supabaseAuth.ts';

const IDLE_ACCESS: ServerAccessEvaluation = {
  status: 'idle',
  capability: 'unverified_empty',
  canAccessOperationalDashboards: false,
  canSubmitHelpRequest: false,
  canAccessOrganisationDashboard: false,
  canAccessVolunteerDashboard: false,
  errorCode: null,
  message: 'Sign in with Google to verify your server-side profile access.',
};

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
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/login' ? 'login' : 'overview',
  );
  const [authBusy, setAuthBusy] = useState(false);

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

  const refreshServerAccessAndRequests = useCallback(
    async (accessToken: string, signal?: AbortSignal) => {
      setLoadingRequests(true);
      setAccessState((prev) => ({ ...prev, status: 'checking' }));
      try {
        const result = await listHelpRequests(accessToken, undefined, { signal });
        if (signal?.aborted) {
          return;
        }
        const evaluation = evaluateServerAccessFromListResult(result);
        setAccessState(evaluation);
        setRequests(result.ok ? result.data : []);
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
      const redirectTo =
        typeof window !== 'undefined' ? window.location.origin + window.location.pathname : '';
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

  const showAuthBanner =
    activeTab !== 'login' &&
    (activeTab === 'resident' ||
      activeTab === 'organisation' ||
      activeTab === 'volunteer' ||
      Boolean(authState.errorMessage));

  return (
    <div className="ws-canvas min-h-screen flex flex-col text-[#17241B]">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        authState={authState}
        authBusy={authBusy}
        onSignIn={() => void handleSignIn()}
        onSignOut={() => void handleSignOut()}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-6 sm:py-8">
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

        {activeTab === 'overview' ? (
          <OverviewWorkspace
            authState={authState}
            accessState={accessState}
            authBusy={authBusy}
            onSignIn={() => void handleSignIn()}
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
            requests={residentRequests}
            loadingRequests={loadingRequests}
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

        {activeTab === 'system' ? <SystemStatusWorkspace /> : null}
      </main>

      <footer className="border-t border-[#17241B]/10 bg-[#F8F9F6]/80 px-4 py-5 text-xs text-[#4C5B50] sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-medium text-[#17241B]">WinterShield Emergency Coordination</p>
          <p className="max-w-2xl leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
        </div>
      </footer>
    </div>
  );
}
