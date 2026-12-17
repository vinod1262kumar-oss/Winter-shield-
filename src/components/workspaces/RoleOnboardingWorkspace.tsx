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
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="space-y-1 pt-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#5CF2C7]">
          Role Selection &amp; Preferences
        </p>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white drop-shadow-xs [text-wrap:balance]">
          Who are you? Choose how you use WinterShield
        </h1>
      </div>

      <section className="ws-glass-card rounded-[24px] p-6 sm:p-8 space-y-6">
        <p className="text-sm leading-relaxed text-[#435C56]">
          Tell us whether you are a <strong>Resident</strong>, <strong>Volunteer</strong>, or{' '}
          <strong>Organisation</strong> so we can route you directly to the right workspace and
          remember your details across visits when cookies are permitted.
        </p>

        <form onSubmit={handleSubmit} className="space-y-6">
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-[#132A23]">Select your role</legend>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-stretch">
              {ROLE_OPTIONS.map((option) => {
                const Icon = option.icon;
                const isSelected = selectedRole === option.id;
                return (
                  <label
                    key={option.id}
                    className={`flex flex-col justify-between rounded-[20px] p-5 cursor-pointer transition-all ${
                      isSelected
                        ? 'ws-priority-low ring-2 ring-[#0D5E4A] shadow-sm'
                        : 'ws-input-glass hover:bg-white/90'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <input
                          type="radio"
                          name="wintershield-role"
                          value={option.id}
                          checked={isSelected}
                          onChange={() => setSelectedRole(option.id)}
                          className="h-4 w-4 accent-[#0D5E4A]"
                        />
                      </div>
                      <div>
                        <p className="font-semibold text-[#132A23]">{option.title}</p>
                        <p className="text-xs font-medium text-[#0D5E4A]">{option.subtitle}</p>
                      </div>
                      <p className="text-xs leading-relaxed text-[#435C56]">{option.description}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-4 border-t border-[#132A23]/10 pt-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#132A23]">
                  Details to Remember (Optional)
                </h2>
                <p className="text-xs text-[#435C56]">
                  Saved in your browser cookie only if you accepted profile-memory cookies—never
                  shared without consent.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenCookieManager}
                className="ws-glass-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Cookie className="h-3.5 w-3.5 text-[#0D5E4A]" aria-hidden="true" />
                <span>Manage Cookies</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#132A23]">Your Name / Organisation Name</span>
                <input
                  type="text"
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Preferred display name"
                  className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#132A23]">
                  Approximate Neighborhood / Area
                </span>
                <input
                  type="text"
                  maxLength={200}
                  value={approximateArea}
                  onChange={(e) => setApproximateArea(e.target.value)}
                  placeholder="e.g., North Ward near Oak Ave"
                  className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
                />
              </label>

              <label className="block space-y-1.5 sm:col-span-2">
                <span className="text-sm font-medium text-[#132A23]">
                  Preferred Safe Contact Note (Optional)
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={contactHint}
                  onChange={(e) => setContactHint(e.target.value)}
                  placeholder="Phone number or safe contact window"
                  className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
                />
              </label>
            </div>
          </div>

          {savedMessage ? (
            <div role="status" className="ws-glass-info rounded-2xl p-3.5 text-sm text-[#0F5132]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savedMessage}</span>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#132A23]/10 pt-5">
            <div className="flex items-center gap-2 text-xs text-[#435C56]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
              <span>
                {authState.status === 'signed_in'
                  ? `Server access state: ${accessState.status}`
                  : 'Elevated volunteer and organisation tools still require Google Sign-In and backend approval.'}
              </span>
            </div>

            <button
              type="submit"
              className="ws-cta-emerald inline-flex min-h-[46px] items-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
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
