import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Cookie,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
} from 'lucide-react';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type {
  CookieConsentPreferences,
  RememberedPersonProfile,
  SelfSelectedRole,
} from '../../services/cookieConsent.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import { formatTimestamp } from '../../utils/formatters.ts';
import { MissingContractNotice } from '../MissingContractNotice.tsx';
import type { WorkspaceTab } from '../TopNav.tsx';

interface ProfilesWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  checkingAccess: boolean;
  consent: CookieConsentPreferences | null;
  rememberedProfile: RememberedPersonProfile;
  onSaveProfile: (next: Partial<RememberedPersonProfile>) => void;
  onForgetProfile: () => void;
  onOpenCookieManager: () => void;
  onAcceptAllCookies: () => void;
  onRejectOptionalCookies: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onRefreshAccess: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

const ROLE_DISPLAY_NAMES: Record<SelfSelectedRole, string> = {
  resident: 'Resident',
  volunteer: 'Volunteer / Responder',
  organisation: 'Organisation',
};

export function ProfilesWorkspace({
  authState,
  accessState,
  authBusy,
  checkingAccess,
  consent,
  rememberedProfile,
  onSaveProfile,
  onForgetProfile,
  onOpenCookieManager,
  onAcceptAllCookies,
  onRejectOptionalCookies,
  onSignIn,
  onSignOut,
  onRefreshAccess,
  onNavigateTab,
}: ProfilesWorkspaceProps) {
  const [role, setRole] = useState<SelfSelectedRole>(rememberedProfile.role ?? 'resident');
  const [displayName, setDisplayName] = useState(
    rememberedProfile.displayName || authState.user?.fullName || '',
  );
  const [approximateArea, setApproximateArea] = useState(rememberedProfile.approximateArea);
  const [contactHint, setContactHint] = useState(rememberedProfile.contactHint);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (rememberedProfile.role) {
      setRole(rememberedProfile.role);
    }
    setDisplayName(rememberedProfile.displayName || authState.user?.fullName || '');
    setApproximateArea(rememberedProfile.approximateArea);
    setContactHint(rememberedProfile.contactHint);
  }, [rememberedProfile, authState.user?.fullName]);

  const isSignedIn = authState.status === 'signed_in';
  const cookieMemoryEnabled = Boolean(consent?.rememberProfile || consent?.rememberRoleSelection);

  const consentSummaryLabel = !consent
    ? 'Not Yet Chosen'
    : consent.rememberProfile && consent.rememberRoleSelection && consent.rememberWorkspaceFilters
      ? 'Accepted All Cookies'
      : !consent.rememberProfile && !consent.rememberRoleSelection && !consent.rememberWorkspaceFilters
        ? 'Essential Only (Optional Rejected)'
        : 'Custom Cookie Preferences';

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    onSaveProfile({
      role,
      displayName: displayName.trim(),
      approximateArea: approximateArea.trim(),
      contactHint: contactHint.trim(),
    });
    setFeedback(
      cookieMemoryEnabled
        ? 'Profile details saved in your browser preferences cookie.'
        : 'Updated for this active visit only. Accept preference cookies below to remember across visits.',
    );
  };

  const handleForget = () => {
    onForgetProfile();
    setDisplayName(authState.user?.fullName ?? '');
    setApproximateArea('');
    setContactHint('');
    setFeedback('Cleared saved personal cookie data.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[#17241B]">Profiles &amp; Preferences</h1>
          <p className="mt-1 text-sm text-[#4C5B50]">
            View your verified WinterShield account, selected role, remembered contact details, and
            cookie privacy settings.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('role-setup')}
          className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <UserCog className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
          <span>Change Role (&ldquo;Who are you?&rdquo;)</span>
        </button>
      </div>

      <section className="ws-surface rounded-2xl p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <UserCheck className="h-5 w-5 text-[#24402E]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#17241B]">
                Authenticated Identity &amp; Server Profile
              </h2>
              <p className="text-xs text-[#4C5B50]">
                Authoritative identity comes from Supabase Google Sign-In and PostgreSQL verification.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isSignedIn ? (
              <>
                <button
                  type="button"
                  onClick={onRefreshAccess}
                  disabled={checkingAccess}
                  className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-[#17241B] cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#24402E] ${checkingAccess ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh Access</span>
                </button>
                <button
                  type="button"
                  onClick={onSignOut}
                  disabled={authBusy}
                  className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-[#991B1B] cursor-pointer disabled:opacity-60"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-sm font-medium text-white cursor-pointer hover:bg-[#1B3123] disabled:opacity-55"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-4 border-t border-[#17241B]/10 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[#4C5B50]">Google Account Name</dt>
            <dd className="mt-1 font-medium text-[#17241B]">
              {isSignedIn ? (authState.user?.fullName ?? 'Not provided') : 'Signed out'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#4C5B50]">Email</dt>
            <dd className="mt-1 break-all font-mono text-xs text-[#17241B]">
              {isSignedIn ? (authState.user?.email ?? 'Unavailable') : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#4C5B50]">Backend Verification State</dt>
            <dd className="mt-1 font-mono text-xs font-medium text-[#17241B]">
              {isSignedIn ? accessState.status : authState.status}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#4C5B50]">Selected Role Preference</dt>
            <dd className="mt-1 font-medium text-[#24402E]">
              {rememberedProfile.role ? ROLE_DISPLAY_NAMES[rememberedProfile.role] : 'Not chosen yet'}
            </dd>
          </div>
        </dl>

        <MissingContractNotice
          title="Server-Side Profile Read & Update Not Exposed"
          missingContract="GET /api/v1/me, PATCH /api/v1/me"
          description="PostgreSQL profile records are validated on the backend per request, and a self-service profile endpoint is not yet implemented. Convenience fields below are stored only in your browser cookie when consented."
        />
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <section className="ws-surface rounded-2xl p-6 space-y-5 lg:col-span-7">
          <div>
            <h2 className="text-lg font-semibold text-[#17241B]">
              Remembered Personal Details
            </h2>
            <p className="mt-1 text-sm text-[#4C5B50]">
              {cookieMemoryEnabled
                ? 'Preference cookies are active—details saved here automatically prefill help request and volunteer forms.'
                : 'Preference cookies are currently off. Saved edits apply to this visit only until you accept profile-memory cookies.'}
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4 border-t border-[#17241B]/10 pt-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Who are you?</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as SelfSelectedRole)}
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              >
                <option value="resident">Resident (Person needing assistance)</option>
                <option value="volunteer">Volunteer / Responder</option>
                <option value="organisation">Organisation (Partner coordinator)</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Preferred Display Name</span>
              <input
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name or organisation label"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">
                Default Approximate Neighborhood / Service Area
              </span>
              <input
                type="text"
                maxLength={200}
                value={approximateArea}
                onChange={(e) => setApproximateArea(e.target.value)}
                placeholder="Neighborhood, street cross-section, or district"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">
                Preferred Safe Contact Hint
              </span>
              <input
                type="text"
                maxLength={160}
                value={contactHint}
                onChange={(e) => setContactHint(e.target.value)}
                placeholder="Callback phone or preferred contact window"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            {feedback ? (
              <div role="status" className="ws-surface-subtle rounded-xl p-3 text-xs text-[#1B5E3A]">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{feedback}</span>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-sm font-medium text-white cursor-pointer hover:bg-[#1B3123]"
              >
                <span>Save Profile Data</span>
              </button>
              <button
                type="button"
                onClick={handleForget}
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#991B1B] cursor-pointer"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Forget Saved Cookie Data</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab(role === 'resident' ? 'resident' : role === 'volunteer' ? 'volunteer' : 'organisation')}
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] cursor-pointer"
              >
                <span>Open {ROLE_DISPLAY_NAMES[role]} Workspace</span>
                <ArrowRight className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
              </button>
            </div>
          </form>
        </section>

        <section className="ws-surface rounded-2xl p-6 space-y-5 lg:col-span-5">
          <div className="flex items-start gap-3">
            <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#17241B]">Cookie Consent &amp; Data Recall</h2>
              <p className="mt-1 text-sm text-[#4C5B50]">
                Control whether WinterShield stores browser cookies to remember your profile and role
                preferences.
              </p>
            </div>
          </div>

          <dl className="space-y-3 border-t border-[#17241B]/10 pt-4 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#4C5B50]">Consent Status</dt>
              <dd className="font-semibold text-[#17241B]">{consentSummaryLabel}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#4C5B50]">Remember Profile Data</dt>
              <dd className="font-mono text-xs text-[#17241B]">
                {consent?.rememberProfile ? 'enabled' : 'disabled'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#4C5B50]">Remember Role Selection</dt>
              <dd className="font-mono text-xs text-[#17241B]">
                {consent?.rememberRoleSelection ? 'enabled' : 'disabled'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#4C5B50]">Last Updated</dt>
              <dd className="font-mono text-xs tabular-nums text-[#4C5B50]">
                {consent?.decidedAt ? formatTimestamp(consent.decidedAt) : 'Not recorded'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2.5 border-t border-[#17241B]/10 pt-4">
            <button
              type="button"
              onClick={onAcceptAllCookies}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-xs font-medium text-white cursor-pointer hover:bg-[#1B3123]"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Accept All</span>
            </button>
            <button
              type="button"
              onClick={onRejectOptionalCookies}
              className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-xs font-medium text-[#17241B] cursor-pointer"
            >
              <span>Reject Optional</span>
            </button>
            <button
              type="button"
              onClick={onOpenCookieManager}
              className="ws-glass-btn inline-flex min-h-[44px] items-center rounded-xl px-4 py-2 text-xs font-medium text-[#24402E] cursor-pointer"
            >
              <span>Manage Cookies</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
