import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Cookie,
  HeartHandshake,
  Home,
  ShieldCheck,
} from 'lucide-react';
import { EMERGENCY_NON_DISPATCH_NOTICE } from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type {
  CookieConsentPreferences,
  RememberedPersonProfile,
  SelfSelectedRole,
} from '../../services/cookieConsent.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import { MissingContractNotice } from '../MissingContractNotice.tsx';
import type { WorkspaceTab } from '../TopNav.tsx';

interface RoleOnboardingWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  consent: CookieConsentPreferences | null;
  rememberedProfile: RememberedPersonProfile;
  onSaveProfile: (next: Partial<RememberedPersonProfile>) => void;
  onOpenCookieManager: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

const ROLE_OPTIONS: ReadonlyArray<{
  id: SelfSelectedRole;
  title: string;
  subtitle: string;
  description: string;
  targetTab: WorkspaceTab;
  icon: typeof Home;
}> = [
  {
    id: 'resident',
    title: 'Resident',
    subtitle: 'Person or household needing emergency assistance',
    description:
      'Submit cold-weather heating, food, medical, power, or wellbeing requests and track verified updates.',
    targetTab: 'resident',
    icon: Home,
  },
  {
    id: 'volunteer',
    title: 'Volunteer / Responder',
    subtitle: 'Authorised field responder helping neighbours',
    description:
      'Review assigned community requests, accept or decline dispatch, and report completion progress.',
    targetTab: 'volunteer',
    icon: HeartHandshake,
  },
  {
    id: 'organisation',
    title: 'Organisation',
    subtitle: 'Approved partner charity, council, or mutual-aid hub',
    description:
      'Verify assigned requests, dispatch organisation responders, and maintain auditable coordination logs.',
    targetTab: 'organisation',
    icon: Building2,
  },
];

export function RoleOnboardingWorkspace({
  authState,
  accessState,
  consent,
  rememberedProfile,
  onSaveProfile,
  onOpenCookieManager,
  onNavigateTab,
}: RoleOnboardingWorkspaceProps) {
  const [selectedRole, setSelectedRole] = useState<SelfSelectedRole>(
    rememberedProfile.role ?? 'resident',
  );
  const [displayName, setDisplayName] = useState(
    rememberedProfile.displayName || authState.user?.fullName || '',
  );
  const [approximateArea, setApproximateArea] = useState(rememberedProfile.approximateArea);
  const [contactHint, setContactHint] = useState(rememberedProfile.contactHint);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    if (rememberedProfile.role) {
      setSelectedRole(rememberedProfile.role);
    }
    setDisplayName((prev) => prev || rememberedProfile.displayName || authState.user?.fullName || '');
    setApproximateArea((prev) => prev || rememberedProfile.approximateArea);
    setContactHint((prev) => prev || rememberedProfile.contactHint);
  }, [rememberedProfile, authState.user?.fullName]);

  const canPersistRoleCookie = Boolean(consent?.rememberRoleSelection);
  const canPersistProfileCookie = Boolean(consent?.rememberProfile);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSaveProfile({
      role: selectedRole,
      displayName: displayName.trim(),
      approximateArea: approximateArea.trim(),
      contactHint: contactHint.trim(),
    });

    if (canPersistRoleCookie || canPersistProfileCookie) {
      setSavedMessage(
        'Your selection has been remembered according to your cookie preferences. Continuing to your workspace…',
      );
    } else {
      setSavedMessage(
        'Selection applied for this visit only (optional preference cookies are disabled).',
      );
    }

    const chosen = ROLE_OPTIONS.find((item) => item.id === selectedRole);
    onNavigateTab(chosen?.targetTab ?? 'resident');
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <section className="ws-surface rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <p className="text-sm font-medium text-[#4E6747]">Role Selection &amp; Preferences</p>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17241B] sm:text-3xl [text-wrap:balance]">
            Who are you? Choose how you use WinterShield
          </h1>
          <p className="text-sm leading-relaxed text-[#4C5B50]">
            Tell us whether you are a <strong>Resident</strong>, <strong>Volunteer</strong>, or{' '}
            <strong>Organisation</strong> so we can route you directly to the right workspace and
            remember your details across visits when cookies are permitted.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-[#17241B]">Select your role</legend>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-stretch">
              {ROLE_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = selectedRole === option.id;
                return (
                  <label
                    key={option.id}
                    className={`flex flex-col justify-between rounded-2xl border p-5 cursor-pointer transition-colors duration-150 ${
                      isSelected
                        ? 'border-[#24402E] bg-[#F1F4EE]'
                        : 'border-[#17241B]/12 bg-white hover:bg-[#F8F9F6]'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <input
                          type="radio"
                          name="wintershield-role"
                          value={option.id}
                          checked={isSelected}
                          onChange={() => setSelectedRole(option.id)}
                          className="h-4 w-4 accent-[#24402E]"
                        />
                      </div>
                      <div>
                        <p className="font-semibold text-[#17241B]">{option.title}</p>
                        <p className="text-xs font-medium text-[#4E6747]">{option.subtitle}</p>
                      </div>
                      <p className="text-xs leading-relaxed text-[#4C5B50]">{option.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-4 border-t border-[#17241B]/10 pt-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#17241B]">
                  Details to Remember (Optional)
                </h2>
                <p className="text-xs text-[#4C5B50]">
                  Saved in your browser cookie only if you accepted profile-memory cookies—never
                  shared without consent.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenCookieManager}
                className="ws-glass-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cookie className="h-3.5 w-3.5 text-[#24402E]" aria-hidden="true" />
                <span>Manage Cookies</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#17241B]">Your Name / Organisation Name</span>
                <input
                  type="text"
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Preferred display name"
                  className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#17241B]">
                  Approximate Neighborhood / Area
                </span>
                <input
                  type="text"
                  maxLength={200}
                  value={approximateArea}
                  onChange={(e) => setApproximateArea(e.target.value)}
                  placeholder="e.g., North Ward near Oak Ave"
                  className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
                />
              </label>

              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-sm font-medium text-[#17241B]">
                  Preferred Safe Contact Note (Optional)
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={contactHint}
                  onChange={(e) => setContactHint(e.target.value)}
                  placeholder="Phone number or safe contact window"
                  className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
                />
              </label>
            </div>
          </div>

          {savedMessage ? (
            <div role="status" className="ws-surface-subtle rounded-xl p-3.5 text-sm text-[#1B5E3A]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savedMessage}</span>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#17241B]/10 pt-5">
            <div className="flex items-center gap-2 text-xs text-[#4C5B50]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#4E6747]" aria-hidden="true" />
              <span>
                {authState.status === 'signed_in'
                  ? `Server access state: ${accessState.status}`
                  : 'Elevated volunteer and organisation tools still require Google Sign-In and backend approval.'}
              </span>
            </div>

            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#1B3123] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Continue to Workspace</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>

        <MissingContractNotice
          title="Server-Side Self-Service Role Onboarding Unavailable"
          missingContract="POST /api/v1/auth/register, PATCH /api/v1/me"
          description="Your role selection here personalises navigation and browser-cookie recall when permitted. Authoritative role permissions (RESIDENT, RESPONDER, ORG_ADMIN) remain enforced strictly on the backend."
        />

        <div className="border-t border-[#17241B]/10 pt-4 text-xs text-[#4C5B50]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
            <p className="leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
