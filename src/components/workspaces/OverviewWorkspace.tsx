import { AlertTriangle, ArrowRight, Building2, HeartHandshake, Home, ShieldCheck } from 'lucide-react';
import { EMERGENCY_NON_DISPATCH_NOTICE } from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import type { WorkspaceTab } from '../TopNav.tsx';

interface OverviewWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  authBusy: boolean;
  onSignIn: () => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

export function OverviewWorkspace({
  authState,
  accessState,
  authBusy,
  onSignIn,
  onNavigateTab,
}: OverviewWorkspaceProps) {
  const isSignedIn = authState.status === 'signed_in';

  return (
    <div className="space-y-6">
      <section className="ws-surface rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <p className="text-sm font-medium text-[#4E6747]">
              Community Winter Emergency Coordination
            </p>
            <h1 className="text-3xl font-semibold tracking-tight text-[#17241B] sm:text-4xl [text-wrap:balance]">
              Verified cold-weather assistance, coordinated safely across three workspaces
            </h1>
            <p className="text-base leading-relaxed text-[#4C5B50]">
              Sign in once with Google through Supabase Auth. WinterShield verifies your actual
              account status and approved role on the server before granting access to resident,
              partner organisation, or field responder workflows.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {isSignedIn ? (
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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open My Workspace</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={authBusy || authState.status === 'unconfigured'}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-55"
              >
                <span>{authBusy ? 'Connecting…' : 'Sign in with Google'}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigateTab('system')}
              className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
              <span>System Readiness</span>
            </button>
          </div>
        </div>

        <div className="mt-6 border-t border-[#17241B]/10 pt-4">
          <div className="flex items-start gap-3 text-sm text-[#4C5B50]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
            <p className="leading-relaxed">
              <strong className="font-semibold text-[#17241B]">Emergency Disclaimer: </strong>
              {EMERGENCY_NON_DISPATCH_NOTICE}
            </p>
          </div>
        </div>
      </section>

      <section
        aria-label="WinterShield coordination roles"
        className="grid grid-cols-1 gap-6 md:grid-cols-3 items-stretch"
      >
        <article className="ws-surface flex flex-col justify-between rounded-2xl p-6">
          <div className="space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
              <Home className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-[#17241B]">Resident Support</h2>
            <p className="text-sm leading-relaxed text-[#4C5B50]">
              Request heating, medical supplies, food, power support, or wellbeing checks with
              explicit approximate location consent and real-time verification history.
            </p>
          </div>
          <div className="mt-6 border-t border-[#17241B]/10 pt-4">
            <button
              type="button"
              onClick={() => onNavigateTab('resident')}
              className="ws-glass-btn inline-flex min-h-[44px] w-full items-center justify-between rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] cursor-pointer"
            >
              <span>Resident Workspace</span>
              <ArrowRight className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
            </button>
          </div>
        </article>

        <article className="ws-surface flex flex-col justify-between rounded-2xl p-6">
          <div className="space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-[#17241B]">Partner Organisations</h2>
            <p className="text-sm leading-relaxed text-[#4C5B50]">
              Authorised organisations verify assigned community requests, coordinate field
              responders, and record auditable progress updates.
            </p>
          </div>
          <div className="mt-6 border-t border-[#17241B]/10 pt-4">
            <button
              type="button"
              onClick={() => onNavigateTab('organisation')}
              className="ws-glass-btn inline-flex min-h-[44px] w-full items-center justify-between rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] cursor-pointer"
            >
              <span>Organisation Portal</span>
              <ArrowRight className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
            </button>
          </div>
        </article>

        <article className="ws-surface flex flex-col justify-between rounded-2xl p-6">
          <div className="space-y-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
              <HeartHandshake className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-[#17241B]">Volunteer Responders</h2>
            <p className="text-sm leading-relaxed text-[#4C5B50]">
              Approved field responders review authorised assignments, accept or decline dispatch,
              and log in-progress and completion updates.
            </p>
          </div>
          <div className="mt-6 border-t border-[#17241B]/10 pt-4">
            <button
              type="button"
              onClick={() => onNavigateTab('volunteer')}
              className="ws-glass-btn inline-flex min-h-[44px] w-full items-center justify-between rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] cursor-pointer"
            >
              <span>Volunteer Portal</span>
              <ArrowRight className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
            </button>
          </div>
        </article>
      </section>
    </div>
  );
}
