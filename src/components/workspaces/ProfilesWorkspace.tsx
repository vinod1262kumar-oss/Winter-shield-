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
    <div className="space-y-5">
      <div className="flex flex-col gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-white drop-shadow-xs">
            Settings &amp; Profile
          </h1>
          <p className="mt-1 text-sm text-white/85">
            Manage your verified WinterShield account, role preference, remembered contact details,
            and cookie privacy choices.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('role-setup')}
          className="ws-glass-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer w-fit"
        >
          <UserCog className="h-4 w-4 text-[#0D5E4A]" aria-hidden="true" />
          <span>Change Role (&ldquo;Who are you?&rdquo;)</span>
        </button>
      </div>

      <section className="ws-glass-card rounded-[24px] p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
              <UserCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">
                Authenticated Identity &amp; Server Profile
              </h2>
              <p className="text-xs text-[#435C56]">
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
                  <span>Sign out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-55"
              >
                <LogIn className="h-4 w-4" aria-hidden="true" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-1 gap-4 border-t border-[#132A23]/10 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs text-[#435C56]">Google Account Name</dt>
            <dd className="mt-1 font-medium text-[#132A23]">
              {isSignedIn ? (authState.user?.fullName ?? 'Not provided') : 'Signed out'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#435C56]">Email</dt>
            <dd className="mt-1 break-all font-mono text-xs text-[#132A23]">
              {isSignedIn ? (authState.user?.email ?? 'Unavailable') : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#435C56]">Backend Verification State</dt>
            <dd className="mt-1 font-mono text-xs font-semibold text-[#132A23]">
              {isSignedIn ? accessState.status : authState.status}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[#435C56]">Selected Role Preference</dt>
            <dd className="mt-1 font-semibold text-[#0D5E4A]">
              {rememberedProfile.role ? ROLE_DISPLAY_NAMES[rememberedProfile.role] : 'Not chosen yet'}
            </dd>
          </div>
        </dl>

        <MissingContractNotice
          title="Server-Side Profile Self-Update Not Exposed"
          missingContract="PATCH /api/v1/me"
          description="Authoritative role and account status are fetched via GET /api/v1/me; convenience form recall fields below are stored only in your browser cookie when consented."
        />
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <section className="ws-glass-card rounded-[24px] p-6 space-y-5 lg:col-span-7">
          <div>
            <h2 className="text-lg font-semibold text-[#132A23]">Remembered Personal Details</h2>
            <p className="mt-1 text-sm text-[#435C56]">
              {cookieMemoryEnabled
                ? 'Preference cookies are active—details saved here automatically prefill help request and volunteer forms.'
                : 'Preference cookies are currently off. Saved edits apply to this visit only until you accept profile-memory cookies.'}
            </p>
          </div>

          <form onSubmit={handleSave} className="space-y-4 border-t border-[#132A23]/10 pt-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Who are you?</span>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as SelfSelectedRole)}
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              >
                <option value="resident">Resident (Person needing assistance)</option>
                <option value="volunteer">Volunteer / Responder</option>
                <option value="organisation">Organisation (Partner coordinator)</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Preferred Display Name</span>
              <input
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name or organisation label"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">
                Default Approximate Neighborhood / Service Area
              </span>
              <input
                type="text"
                maxLength={200}
                value={approximateArea}
                onChange={(e) => setApproximateArea(e.target.value)}
                placeholder="Neighborhood, street cross-section, or district"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">
                Preferred Safe Contact Hint
              </span>
              <input
                type="text"
                maxLength={160}
                value={contactHint}
                onChange={(e) => setContactHint(e.target.value)}
                placeholder="Callback phone or preferred contact window"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            {feedback ? (
              <div role="status" className="ws-glass-info rounded-2xl p-3 text-xs text-[#0F5132]">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{feedback}</span>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold text-white cursor-pointer"
              >
                <span>Save Profile Data</span>
              </button>
              <button
                type="button"
                onClick={handleForget}
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[#991B1B] cursor-pointer"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>Forget Cookie Data</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  onNavigateTab(
                    role === 'resident' ? 'resident' : role === 'volunteer' ? 'volunteer' : 'organisation',
                  )
                }
                className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[#132A23] cursor-pointer"
              >
                <span>Open {ROLE_DISPLAY_NAMES[role]}</span>
                <ArrowRight className="h-4 w-4 text-[#0D5E4A]" aria-hidden="true" />
              </button>
            </div>
          </form>
        </section>

        <section className="ws-glass-card rounded-[24px] p-6 space-y-5 lg:col-span-5">
          <div className="flex items-start gap-3">
            <Cookie className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">Cookie Consent &amp; Data Recall</h2>
              <p className="mt-1 text-sm text-[#435C56]">
                Control whether WinterShield stores browser cookies to remember your profile and role
                preferences.
              </p>
            </div>
          </div>

          <dl className="space-y-3 border-t border-[#132A23]/10 pt-4 text-sm">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#435C56]">Consent Status</dt>
              <dd className="font-semibold text-[#132A23]">{consentSummaryLabel}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#435C56]">Remember Profile Data</dt>
              <dd className="font-mono text-xs text-[#132A23]">
                {consent?.rememberProfile ? 'enabled' : 'disabled'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#435C56]">Remember Role Selection</dt>
              <dd className="font-mono text-xs text-[#132A23]">
                {consent?.rememberRoleSelection ? 'enabled' : 'disabled'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-[#435C56]">Last Updated</dt>
              <dd className="font-mono text-xs tabular-nums text-[#435C56]">
                {consent?.decidedAt ? formatTimestamp(consent.decidedAt) : 'Not recorded'}
              </dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2.5 border-t border-[#132A23]/10 pt-4">
            <button
              type="button"
              onClick={onAcceptAllCookies}
              className="ws-cta-emerald inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>Accept All</span>
            </button>
            <button
              type="button"
              onClick={onRejectOptionalCookies}
              className="ws-glass-btn inline-flex min-h-[42px] items-center rounded-full px-4 py-2 text-xs font-medium text-[#132A23] cursor-pointer"
            >
              <span>Reject Optional</span>
            </button>
            <button
              type="button"
              onClick={onOpenCookieManager}
              className="ws-glass-btn inline-flex min-h-[42px] items-center rounded-full px-4 py-2 text-xs font-semibold text-[#0D5E4A] cursor-pointer"
            >
              <span>Manage Cookies</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
