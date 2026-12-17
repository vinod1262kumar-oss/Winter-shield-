import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  History,
  Lock,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AssistanceStatusSchema,
  AssignHelpRequestSchema,
  EMERGENCY_NON_DISPATCH_NOTICE,
  UpdateAssistanceProgressSchema,
  VerificationOutcomeSchema,
  VerifyHelpRequestSchema,
  type AdminOrganisationSummary,
  type AssistanceStatus,
  type HelpRequestView,
  type RequestStatusHistoryView,
  type VerificationOutcome,
} from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import {
  assignHelpRequest,
  getHelpRequestById,
  getHelpRequestHistory,
  listAdminOrganisations,
  updateAssistanceProgress,
  verifyHelpRequest,
} from '../../services/helpRequestsApi.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import {
  ASSISTANCE_LABELS,
  ASSIGNMENT_LABELS,
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  VERIFICATION_LABELS,
  formatTimestamp,
  getSemanticToneClass,
} from '../../utils/formatters.ts';
import { WinterSceneTextarea } from '../WinterSceneTextarea.tsx';
import { MissingContractNotice } from '../MissingContractNotice.tsx';

type OrganisationSection = 'dashboard' | 'verification' | 'application' | 'team' | 'history';

interface OrganisationWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  requests: HelpRequestView[];
  loadingRequests: boolean;
  onRefreshRequests: () => Promise<void>;
  onSessionExpired: () => void;
  organisationsOverride?: AdminOrganisationSummary[];
  initialSelectedRequest?: HelpRequestView | null;
}

const VERIFICATION_OUTCOME_LABELS: Record<VerificationOutcome, string> = {
  UNDER_REVIEW: 'Under Review',
  CONFIRMED: 'Confirmed',
  UNABLE_TO_VERIFY: 'Unable to Verify',
};

export function filterApprovedOrganisations(
  organisations: ReadonlyArray<AdminOrganisationSummary>,
): AdminOrganisationSummary[] {
  return organisations.filter((org) => org.approvalStatus === 'APPROVED');
}

export function OrganisationWorkspace({
  authState,
  accessState,
  requests,
  loadingRequests,
  onRefreshRequests,
  onSessionExpired,
  organisationsOverride,
  initialSelectedRequest = null,
}: OrganisationWorkspaceProps) {
  const isApprovedOrganisationActor =
    authState.status === 'signed_in' && accessState.canAccessOrganisationDashboard;
  const isPlatformAdmin =
    authState.status === 'signed_in' && accessState.actor?.role === 'PLATFORM_ADMIN';

  const [section, setSection] = useState<OrganisationSection>(
    isApprovedOrganisationActor ? 'dashboard' : 'verification',
  );

  // Selected request & history state
  const [selectedRequest, setSelectedRequest] = useState<HelpRequestView | null>(
    initialSelectedRequest,
  );
  const [selectedHistory, setSelectedHistory] = useState<RequestStatusHistoryView[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Platform Admin organisation assignment state
  const [organisations, setOrganisations] = useState<AdminOrganisationSummary[]>(
    organisationsOverride ?? [],
  );
  const [loadingOrganisations, setLoadingOrganisations] = useState(false);
  const [organisationsError, setOrganisationsError] = useState<string | null>(null);
  const [selectedOrganisationId, setSelectedOrganisationId] = useState('');
  const [orgAssignmentNotes, setOrgAssignmentNotes] = useState('');

  // Verification action state
  const [verifyOutcome, setVerifyOutcome] = useState<VerificationOutcome>('UNDER_REVIEW');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [verifyReason, setVerifyReason] = useState('');

  // Responder assignment state
  const [responderIdInput, setResponderIdInput] = useState('');
  const [assignmentNotes, setAssignmentNotes] = useState('');

  // Assistance update state
  const [assistanceStatusInput, setAssistanceStatusInput] = useState<AssistanceStatus>('IN_PROGRESS');
  const [assistanceReason, setAssistanceReason] = useState('');
  const [assistanceNotes, setAssistanceNotes] = useState('');

  // Action feedback
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const approvedOrganisations = useMemo(
    () => filterApprovedOrganisations(organisations),
    [organisations],
  );

  useEffect(() => {
    if (organisationsOverride !== undefined) {
      setOrganisations(organisationsOverride);
      setOrganisationsError(null);
      return;
    }

    if (!isPlatformAdmin || !authState.accessToken) {
      setOrganisations([]);
      setOrganisationsError(null);
      return;
    }

    const controller = new AbortController();
    setLoadingOrganisations(true);
    setOrganisationsError(null);

    void listAdminOrganisations(authState.accessToken, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) {
          return;
        }
        if (!res.ok) {
          if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
            onSessionExpired();
          }
          setOrganisationsError(res.message);
          setOrganisations([]);
          return;
        }
        setOrganisations(res.data);
        setOrganisationsError(null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (!controller.signal.aborted) {
          setOrganisationsError('Unable to load partner organisations right now.');
          setOrganisations([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingOrganisations(false);
        }
      });

    return () => controller.abort();
  }, [organisationsOverride, isPlatformAdmin, authState.accessToken, onSessionExpired]);

  // Organisation Application Form preview state
  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState('Community Mutual Aid / Warm Shelter');
  const [contactPerson, setContactPerson] = useState('');
  const [contactDetail, setContactDetail] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [servicesOffered, setServicesOffered] = useState('');

  const metrics = useMemo(() => {
    const needsVerification = requests.filter(
      (r) => r.verificationStatus === 'SUBMITTED' || r.verificationStatus === 'UNDER_REVIEW',
    ).length;
    const confirmed = requests.filter((r) => r.verificationStatus === 'CONFIRMED').length;
    const inProgress = requests.filter((r) => r.assistanceStatus === 'IN_PROGRESS').length;
    const resolved = requests.filter((r) => r.assistanceStatus === 'RESOLVED').length;
    return {
      total: requests.length,
      needsVerification,
      confirmed,
      inProgress,
      resolved,
    };
  }, [requests]);

  const handleInspectRequest = async (req: HelpRequestView) => {
    if (!authState.accessToken) {
      return;
    }
    setSelectedRequest(req);
    setActionError(null);
    setActionSuccess(null);
    setDetailError(null);
    setLoadingDetail(true);
    setSelectedHistory([]);

    try {
      const [detailRes, historyRes] = await Promise.all([
        getHelpRequestById(authState.accessToken, req.id),
        getHelpRequestHistory(authState.accessToken, req.id),
      ]);

      if (!detailRes.ok) {
        if (detailRes.code === 'UNAUTHENTICATED' || detailRes.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setDetailError(detailRes.message);
      } else {
        setSelectedRequest(detailRes.data);
      }

      if (historyRes.ok) {
        setSelectedHistory(historyRes.data);
      } else if (detailRes.ok) {
        setDetailError(historyRes.message);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleVerifySubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!authState.accessToken || !selectedRequest) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);

    const payload = {
      outcome: verifyOutcome,
      notes: verifyNotes.trim(),
      ...(verifyReason.trim().length > 0 ? { reason: verifyReason.trim() } : {}),
    };

    const parsed = VerifyHelpRequestSchema.safeParse(payload);
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Please enter valid verification details.');
      return;
    }

    setActionBusy(true);
    try {
      const res = await verifyHelpRequest(authState.accessToken, selectedRequest.id, parsed.data);
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setActionError(res.message);
        return;
      }

      setVerifyNotes('');
      setVerifyReason('');
      setActionSuccess(
        `Verification recorded as ${VERIFICATION_OUTCOME_LABELS[res.data.verificationStatus === 'SUBMITTED' ? verifyOutcome : (res.data.verificationStatus as VerificationOutcome)]}.`,
      );
      await onRefreshRequests();
      await handleInspectRequest(res.data);
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignOrganisation = async (event: FormEvent) => {
    event.preventDefault();
    if (!authState.accessToken || !selectedRequest || !isPlatformAdmin) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);

    const payload = {
      organisationId: selectedOrganisationId.trim(),
      ...(orgAssignmentNotes.trim().length > 0 ? { notes: orgAssignmentNotes.trim() } : {}),
    };

    const parsed = AssignHelpRequestSchema.safeParse(payload);
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Select an approved organisation.');
      return;
    }

    setActionBusy(true);
    try {
      const res = await assignHelpRequest(authState.accessToken, selectedRequest.id, parsed.data);
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setActionError(res.message);
        return;
      }

      setSelectedOrganisationId('');
      setOrgAssignmentNotes('');
      setActionSuccess('Organisation assignment recorded on the backend.');
      await onRefreshRequests();
      await handleInspectRequest(res.data);
    } finally {
      setActionBusy(false);
    }
  };

  const handleAssignResponder = async (event: FormEvent) => {
    event.preventDefault();
    if (!authState.accessToken || !selectedRequest) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);

    const payload = {
      responderId: responderIdInput.trim(),
      ...(assignmentNotes.trim().length > 0 ? { notes: assignmentNotes.trim() } : {}),
    };

    const parsed = AssignHelpRequestSchema.safeParse(payload);
    if (!parsed.success) {
      setActionError(parsed.error.issues[0]?.message ?? 'Enter a valid responder profile UUID.');
      return;
    }

    setActionBusy(true);
    try {
      const res = await assignHelpRequest(authState.accessToken, selectedRequest.id, parsed.data);
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setActionError(res.message);
        return;
      }

      setResponderIdInput('');
      setAssignmentNotes('');
      setActionSuccess('Responder assignment recorded on the backend.');
      await onRefreshRequests();
      await handleInspectRequest(res.data);
    } finally {
      setActionBusy(false);
    }
  };

  const handleUpdateAssistance = async (event: FormEvent) => {
    event.preventDefault();
    if (!authState.accessToken || !selectedRequest) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);

    const assignmentStatusMap: Partial<
      Record<AssistanceStatus, 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED'>
    > = {
      ASSIGNED: 'ACCEPTED',
      IN_PROGRESS: 'IN_PROGRESS',
      RESOLVED: 'COMPLETED',
      UNABLE_TO_PROVIDE: 'DECLINED',
    };

    const mappedAssignmentStatus = assignmentStatusMap[assistanceStatusInput];

    const payload = {
      assistanceStatus: assistanceStatusInput,
      ...(mappedAssignmentStatus ? { assignmentStatus: mappedAssignmentStatus } : {}),
      reason: assistanceReason.trim(),
      ...(assistanceNotes.trim().length > 0 ? { notes: assistanceNotes.trim() } : {}),
    };

    const parsed = UpdateAssistanceProgressSchema.safeParse(payload);
    if (!parsed.success) {
      setActionError(
        parsed.error.issues[0]?.message ?? 'Please enter a progress update reason (3+ characters).',
      );
      return;
    }

    setActionBusy(true);
    try {
      const res = await updateAssistanceProgress(
        authState.accessToken,
        selectedRequest.id,
        parsed.data,
      );
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setActionError(res.message);
        return;
      }

      setAssistanceReason('');
      setAssistanceNotes('');
      setActionSuccess(`Assistance status updated to ${ASSISTANCE_LABELS[res.data.assistanceStatus]}.`);
      await onRefreshRequests();
      await handleInspectRequest(res.data);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-white drop-shadow-xs">
            {isPlatformAdmin
              ? 'Platform Admin & Organisation Portal'
              : 'Partner Organisation Portal'}
          </h1>
          <p className="mt-1 text-sm text-white/85">
            Verify assigned cold-weather requests, dispatch approved responders, and maintain audit
            logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-full border border-white/55 bg-white/45 p-1 backdrop-blur-md w-fit">
          {(
            [
              { id: 'dashboard', label: 'Assigned Incidents' },
              { id: 'verification', label: 'Approval Gate' },
              { id: 'application', label: 'Application' },
              { id: 'team', label: 'Team Roster' },
              { id: 'history', label: 'Audit History' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`min-h-[38px] rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                section === item.id
                  ? 'bg-[#0D5E4A] text-white shadow-xs'
                  : 'text-[#132A23] hover:bg-white/60'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ws-glass-info rounded-[20px] p-4 text-sm text-[#132A23]">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
          <p className="leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
        </div>
      </div>

      {section === 'verification' ? (
        <section className="ws-glass-card rounded-[24px] p-6 space-y-5">
          <div className="flex items-start gap-3">
            {isApprovedOrganisationActor ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0F5132]" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            )}
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#132A23]">
                Organisation Approval &amp; Access Gate
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above. The backend enforces active ORG_ADMIN role membership and APPROVED organisation status before unlocking organisation workflows.'
                  : isApprovedOrganisationActor
                    ? 'Your session is authorised for organisation coordination on assigned requests.'
                    : accessState.message}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-t border-[#132A23]/10 pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[#435C56]">Session Status</dt>
              <dd className="mt-1 font-medium text-[#132A23]">{authState.status}</dd>
            </div>
            <div>
              <dt className="text-[#435C56]">Backend Access State</dt>
              <dd className="mt-1 font-mono text-xs text-[#132A23]">{accessState.status}</dd>
            </div>
            <div>
              <dt className="text-[#435C56]">Verified Capability Scope</dt>
              <dd className="mt-1 font-mono text-xs text-[#132A23]">{accessState.capability}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {section === 'application' ? (
        <section className="ws-glass-card rounded-[24px] p-6 space-y-6">
          <div className="flex items-start gap-3">
            <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">
                Partner Organisation Onboarding Application
              </h2>
              <p className="mt-1 text-sm text-[#435C56]">
                Required details for partner emergency coordination approval.
              </p>
            </div>
          </div>

          <MissingContractNotice
            title="Organisation Self-Service Application Unavailable"
            missingContract="POST /api/v1/organisations/apply"
            description="Organisation registration and approval are managed server-side via platform administration."
          />

          <form
            onSubmit={(e) => e.preventDefault()}
            className="grid grid-cols-1 gap-4 border-t border-[#132A23]/10 pt-5 sm:grid-cols-2"
          >
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Organisation Legal Name</span>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g., North Ward Community Warmth Network"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Organisation Type</span>
              <input
                type="text"
                value={orgType}
                onChange={(e) => setOrgType(e.target.value)}
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Authorised Contact Person</span>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Full name of designated coordinator"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">
                Official Contact Email / Phone
              </span>
              <input
                type="text"
                value={contactDetail}
                onChange={(e) => setContactDetail(e.target.value)}
                placeholder="coordinator@organisation.org"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#132A23]">Location &amp; Service Area</span>
              <input
                type="text"
                value={serviceArea}
                onChange={(e) => setServiceArea(e.target.value)}
                placeholder="Municipal districts and operating hours"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#132A23]">
                Services &amp; Available Resources
              </span>
              <WinterSceneTextarea
                initialScene="pond"
                rows={3}
                value={servicesOffered}
                onChange={(e) => setServicesOffered(e.target.value)}
                placeholder="Warm shelter capacity, hot meal delivery, welfare checks..."
                className="ws-input-glass w-full rounded-2xl p-3.5 text-sm text-[#132A23]"
              />
            </label>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled
                className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white opacity-50 cursor-not-allowed"
              >
                <span>Submit Application (Backend Contract Required)</span>
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {section !== 'verification' && section !== 'application' && !isApprovedOrganisationActor ? (
        <section className="ws-glass-card rounded-[24px] p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#132A23]">Organisation Portal Locked</h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above using an approved organisation administrator account to manage assigned incident requests.'
                  : accessState.message}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {section === 'dashboard' && isApprovedOrganisationActor ? (
        <div className="space-y-5">
          <section className="grid grid-cols-2 gap-3.5 md:grid-cols-5">
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Assigned Incidents</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#132A23]">
                {metrics.total}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Needs Verification</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {metrics.needsVerification}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Confirmed</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#0F5132]">
                {metrics.confirmed}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">In Progress</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#0D5E4A]">
                {metrics.inProgress}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4 col-span-2 md:col-span-1">
              <p className="text-xs font-medium text-[#435C56]">Resolved</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#0F5132]">
                {metrics.resolved}
              </p>
            </div>
          </section>

          {actionSuccess ? (
            <div role="status" className="ws-glass-card rounded-[20px] p-4 text-sm text-[#0F5132]">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="font-medium">{actionSuccess}</p>
              </div>
            </div>
          ) : null}

          {actionError ? (
            <div
              role="alert"
              className="rounded-2xl border border-[#991B1B]/25 bg-[#FEF2F2]/90 p-4 text-sm text-[#991B1B]"
            >
              <p className="font-medium">{actionError}</p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
            <section className="ws-glass-card rounded-[24px] p-6 lg:col-span-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[#132A23]">
                  Assigned Community Incidents
                </h2>
                <button
                  type="button"
                  onClick={() => void onRefreshRequests()}
                  disabled={loadingRequests}
                  className="ws-glass-btn inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#0D5E4A] ${loadingRequests ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="mt-4 divide-y divide-[#132A23]/10 border-t border-[#132A23]/10">
                {requests.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#435C56]">
                    No requests are currently assigned to your organisation.
                  </p>
                ) : (
                  requests.map((req) => {
                    const active = selectedRequest?.id === req.id;
                    return (
                      <button
                        key={req.id}
                        type="button"
                        onClick={() => void handleInspectRequest(req)}
                        className={`w-full py-4 text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-white/65 px-3.5 -mx-3.5 rounded-2xl'
                            : 'hover:bg-white/40 px-2 -mx-2 rounded-2xl'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#132A23]">
                            {CATEGORY_LABELS[req.category]}
                          </span>
                          <span className={`text-xs font-semibold ${getSemanticToneClass(req.priority)}`}>
                            {PRIORITY_LABELS[req.priority]} Priority
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-sm text-[#435C56]">{req.description}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#435C56]">
                          <span className={getSemanticToneClass(req.verificationStatus)}>
                            {VERIFICATION_LABELS[req.verificationStatus]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={getSemanticToneClass(req.assistanceStatus)}>
                            {ASSISTANCE_LABELS[req.assistanceStatus]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{req.approximateLocation}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            <section className="ws-glass-card rounded-[24px] p-6 lg:col-span-6">
              {!selectedRequest ? (
                <div className="py-10 text-center">
                  <Clock className="mx-auto h-6 w-6 text-[#0D5E4A]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-semibold text-[#132A23]">
                    Select an Incident to Coordinate
                  </p>
                  <p className="mt-1 text-sm text-[#435C56]">
                    Choose an assigned request to record verification outcomes or assign responders.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-lg font-semibold text-[#132A23]">
                      {CATEGORY_LABELS[selectedRequest.category]}
                    </h3>
                    <p className="mt-1 break-all font-mono text-xs text-[#435C56]">
                      ID: {selectedRequest.id}
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-[#132A23]">
                      {selectedRequest.description}
                    </p>
                    <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-[#132A23]/10 pt-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-[#435C56]">Verification</dt>
                        <dd
                          className={`mt-0.5 font-semibold ${getSemanticToneClass(selectedRequest.verificationStatus)}`}
                        >
                          {VERIFICATION_LABELS[selectedRequest.verificationStatus]}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#435C56]">Assistance</dt>
                        <dd
                          className={`mt-0.5 font-semibold ${getSemanticToneClass(selectedRequest.assistanceStatus)}`}
                        >
                          {ASSISTANCE_LABELS[selectedRequest.assistanceStatus]}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#435C56]">Approximate Area</dt>
                        <dd className="mt-0.5 font-medium text-[#132A23]">
                          {selectedRequest.approximateLocation}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#435C56]">Resident Contact</dt>
                        <dd className="mt-0.5 font-mono text-[#132A23]">
                          {selectedRequest.contactInfo ?? 'Not provided'}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {detailError ? (
                    <p role="alert" className="text-xs font-medium text-[#991B1B]">
                      {detailError}
                    </p>
                  ) : null}

                  <form
                    onSubmit={(e) => void handleVerifySubmit(e)}
                    className="space-y-3 border-t border-[#132A23]/10 pt-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#132A23]">
                      <ClipboardCheck className="h-4 w-4 text-[#0D5E4A]" aria-hidden="true" />
                      <span>Record Verification Decision</span>
                    </div>

                    <select
                      aria-label="Verification outcome"
                      value={verifyOutcome}
                      onChange={(e) => setVerifyOutcome(e.target.value as VerificationOutcome)}
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                    >
                      {VerificationOutcomeSchema.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {VERIFICATION_OUTCOME_LABELS[opt]}
                        </option>
                      ))}
                    </select>

                    <WinterSceneTextarea
                      initialScene="random"
                      compactScene
                      rows={2}
                      required
                      minLength={3}
                      maxLength={2000}
                      value={verifyNotes}
                      onChange={(e) => setVerifyNotes(e.target.value)}
                      placeholder="Assessment notes (3+ characters)…"
                      className="ws-input-glass w-full rounded-2xl p-3 text-sm text-[#132A23]"
                    />

                    <input
                      type="text"
                      maxLength={500}
                      value={verifyReason}
                      onChange={(e) => setVerifyReason(e.target.value)}
                      placeholder="Audit reason (optional)"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="ws-cta-emerald inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                    >
                      <span>Save Verification Outcome</span>
                    </button>
                  </form>

                  {isPlatformAdmin ? (
                    <form
                      onSubmit={(e) => void handleAssignOrganisation(e)}
                      className="space-y-3 border-t border-[#132A23]/10 pt-4"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#132A23]">
                        <Building2 className="h-4 w-4 text-[#0D5E4A]" aria-hidden="true" />
                        <span>Assign to Approved Organisation</span>
                      </div>

                      {organisationsError ? (
                        <p role="alert" className="text-xs font-medium text-[#991B1B]">
                          {organisationsError}
                        </p>
                      ) : null}

                      <select
                        aria-label="Approved partner organisation"
                        required
                        value={selectedOrganisationId}
                        onChange={(e) => setSelectedOrganisationId(e.target.value)}
                        disabled={
                          actionBusy || loadingOrganisations || approvedOrganisations.length === 0
                        }
                        className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23] disabled:opacity-60"
                      >
                        <option value="">
                          {loadingOrganisations
                            ? 'Loading approved organisations…'
                            : approvedOrganisations.length === 0
                              ? 'No approved organisations available'
                              : 'Select an approved organisation…'}
                        </option>
                        {approvedOrganisations.map((org) => (
                          <option key={org.id} value={org.id}>
                            {org.name}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        maxLength={500}
                        value={orgAssignmentNotes}
                        onChange={(e) => setOrgAssignmentNotes(e.target.value)}
                        placeholder="Assignment notes (optional)"
                        className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                      />

                      <button
                        type="submit"
                        disabled={actionBusy || loadingOrganisations || !selectedOrganisationId}
                        className="ws-cta-emerald inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        <span>Assign Organisation</span>
                      </button>
                    </form>
                  ) : null}

                  <form
                    onSubmit={(e) => void handleAssignResponder(e)}
                    className="space-y-3 border-t border-[#132A23]/10 pt-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#132A23]">
                      <UserPlus className="h-4 w-4 text-[#0D5E4A]" aria-hidden="true" />
                      <span>Assign Responder by Profile UUID</span>
                    </div>

                    <input
                      type="text"
                      required
                      value={responderIdInput}
                      onChange={(e) => setResponderIdInput(e.target.value)}
                      placeholder="Responder Profile UUID"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 font-mono text-xs text-[#132A23]"
                    />

                    <input
                      type="text"
                      maxLength={500}
                      value={assignmentNotes}
                      onChange={(e) => setAssignmentNotes(e.target.value)}
                      placeholder="Dispatch notes (optional)"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#132A23] cursor-pointer disabled:opacity-60"
                    >
                      <span>Assign Responder</span>
                    </button>
                  </form>

                  <form
                    onSubmit={(e) => void handleUpdateAssistance(e)}
                    className="space-y-3 border-t border-[#132A23]/10 pt-4"
                  >
                    <div className="text-sm font-semibold text-[#132A23]">
                      Update Assistance Progress
                    </div>

                    <select
                      aria-label="Assistance progress status"
                      value={assistanceStatusInput}
                      onChange={(e) => setAssistanceStatusInput(e.target.value as AssistanceStatus)}
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                    >
                      {AssistanceStatusSchema.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {ASSISTANCE_LABELS[opt]}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={500}
                      value={assistanceReason}
                      onChange={(e) => setAssistanceReason(e.target.value)}
                      placeholder="Reason for status transition (3+ chars)…"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-3.5 py-2 text-sm text-[#132A23]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#132A23] cursor-pointer disabled:opacity-60"
                    >
                      <span>Update Assistance State</span>
                    </button>
                  </form>

                  <div className="border-t border-[#132A23]/10 pt-4">
                    <p className="text-xs font-medium text-[#435C56]">Current Assignments</p>
                    {(selectedRequest.assignments ?? []).length === 0 ? (
                      <p className="mt-1.5 text-xs text-[#435C56]">No assignments yet.</p>
                    ) : (
                      <ul className="mt-2 space-y-2 text-xs">
                        {(selectedRequest.assignments ?? []).map((a) => {
                          const orgMatch = a.organisationId
                            ? organisations.find((org) => org.id === a.organisationId)
                            : undefined;
                          const label = a.responderId
                            ? `Responder ${a.responderId.slice(0, 8)}…`
                            : orgMatch
                              ? orgMatch.name
                              : a.organisationId
                                ? `Organisation ${a.organisationId.slice(0, 8)}…`
                                : 'Org Pool';
                          return (
                            <li
                              key={a.id}
                              className="ws-input-glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2"
                            >
                              <span className="font-mono text-[#132A23]">{label}</span>
                              <span className={`font-semibold ${getSemanticToneClass(a.assignmentStatus)}`}>
                                {ASSIGNMENT_LABELS[a.assignmentStatus]}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {section === 'team' && isApprovedOrganisationActor ? (
        <section className="ws-glass-card rounded-[24px] p-6 space-y-5">
          <div className="flex items-center gap-3">
            <Users className="h-5 w-5 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">Responder Roster</h2>
              <p className="text-sm text-[#435C56]">
                Active responders referenced on assigned incidents.
              </p>
            </div>
          </div>

          <div className="border-t border-[#132A23]/10 pt-4">
            {(() => {
              const responderIds = Array.from(
                new Set(
                  requests.flatMap((r) =>
                    (r.assignments ?? [])
                      .map((a) => a.responderId)
                      .filter((id): id is string => Boolean(id)),
                  ),
                ),
              );

              if (responderIds.length === 0) {
                return (
                  <p className="text-sm text-[#435C56]">
                    No individual responder UUIDs are currently assigned on listed requests.
                  </p>
                );
              }

              return (
                <ul className="space-y-2 text-sm">
                  {responderIds.map((id) => (
                    <li
                      key={id}
                      className="ws-input-glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 font-mono text-xs text-[#132A23]"
                    >
                      <span className="break-all">{id}</span>
                      <span className="text-[#435C56]">Active Responder UUID</span>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </div>
        </section>
      ) : null}

      {section === 'history' && isApprovedOrganisationActor ? (
        <section className="ws-glass-card rounded-[24px] p-6 space-y-5">
          <div className="flex items-center gap-3">
            <History className="h-5 w-5 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">
                Audit &amp; Verification History
              </h2>
              <p className="text-sm text-[#435C56]">
                Verification records captured from assigned incidents.
              </p>
            </div>
          </div>

          {(() => {
            const records = requests.flatMap((req) =>
              (req.verificationRecords ?? []).map((rec) => ({
                ...rec,
                category: req.category,
                location: req.approximateLocation,
              })),
            );

            if (records.length === 0) {
              return (
                <p className="border-t border-[#132A23]/10 pt-4 text-sm text-[#435C56]">
                  No verification records have been logged on assigned requests yet.
                </p>
              );
            }

            return (
              <div className="divide-y divide-[#132A23]/10 border-t border-[#132A23]/10">
                {records.map((rec) => (
                  <div key={rec.id} className="py-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#132A23]">
                        {CATEGORY_LABELS[rec.category]} · {rec.location}
                      </span>
                      <span className="font-mono text-xs text-[#435C56]">
                        {formatTimestamp(rec.createdAt)}
                      </span>
                    </div>
                    <p className={`mt-1 text-xs font-semibold ${getSemanticToneClass(rec.outcome)}`}>
                      {VERIFICATION_OUTCOME_LABELS[rec.outcome]}
                    </p>
                    <p className="mt-1 text-sm text-[#435C56]">{rec.notes}</p>
                  </div>
                ))}
              </div>
            );
          })()}
        </section>
      ) : null}
    </div>
  );
}
