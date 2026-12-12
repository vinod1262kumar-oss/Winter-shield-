import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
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
import { MissingContractNotice } from '../MissingContractNotice.tsx';

type OrganisationSection = 'dashboard' | 'verification' | 'application' | 'team' | 'history';

interface OrganisationWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  requests: HelpRequestView[];
  loadingRequests: boolean;
  onRefreshRequests: () => Promise<void>;
  onSessionExpired: () => void;
}

const VERIFICATION_OUTCOME_LABELS: Record<VerificationOutcome, string> = {
  UNDER_REVIEW: 'Under Review',
  CONFIRMED: 'Confirmed',
  UNABLE_TO_VERIFY: 'Unable to Verify',
};

export function OrganisationWorkspace({
  authState,
  accessState,
  requests,
  loadingRequests,
  onRefreshRequests,
  onSessionExpired,
}: OrganisationWorkspaceProps) {
  const isApprovedOrganisationActor =
    authState.status === 'signed_in' && accessState.canAccessOrganisationDashboard;

  const [section, setSection] = useState<OrganisationSection>(
    isApprovedOrganisationActor ? 'dashboard' : 'verification',
  );

  // Selected request & history state
  const [selectedRequest, setSelectedRequest] = useState<HelpRequestView | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<RequestStatusHistoryView[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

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

  // Organisation Application Form preview state (submission disabled until backend contract exists)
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
      setActionError(
        parsed.error.issues[0]?.message ?? 'Enter a valid responder profile UUID.',
      );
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

    const assignmentStatusMap: Partial<Record<AssistanceStatus, 'ACCEPTED' | 'IN_PROGRESS' | 'COMPLETED' | 'DECLINED'>> = {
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
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[#17241B]">Organisation Portal</h1>
          <p className="mt-1 text-sm text-[#4C5B50]">
            Verify assigned cold-weather requests, dispatch approved responders, and maintain audit
            history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#EEF1EC] p-1">
          {(
            [
              { id: 'dashboard', label: 'Dashboard' },
              { id: 'verification', label: 'Verification Gate' },
              { id: 'application', label: 'Application' },
              { id: 'team', label: 'Team' },
              { id: 'history', label: 'Activity History' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`min-h-[40px] rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${
                section === item.id
                  ? 'bg-white text-[#17241B] shadow-xs'
                  : 'text-[#4C5B50] hover:text-[#17241B]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="ws-surface-subtle rounded-xl p-4 text-sm text-[#2F3F34]">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#92400E]" aria-hidden="true" />
          <p className="leading-relaxed">{EMERGENCY_NON_DISPATCH_NOTICE}</p>
        </div>
      </div>

      {section === 'verification' ? (
        <section className="ws-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            {isApprovedOrganisationActor ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#1B5E3A]" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
            )}
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#17241B]">
                Organisation Approval &amp; Access Gate
              </h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above. The backend enforces active ORG_ADMIN role membership and APPROVED organisation status before unlocking organisation workflows.'
                  : isApprovedOrganisationActor
                    ? 'Your session is authorised for organisation coordination on assigned requests.'
                    : accessState.message}
              </p>
            </div>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-t border-[#17241B]/10 pt-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-[#4C5B50]">Session Status</dt>
              <dd className="mt-1 font-medium text-[#17241B]">{authState.status}</dd>
            </div>
            <div>
              <dt className="text-[#4C5B50]">Backend Access State</dt>
              <dd className="mt-1 font-mono text-xs text-[#17241B]">{accessState.status}</dd>
            </div>
            <div>
              <dt className="text-[#4C5B50]">Verified Capability Scope</dt>
              <dd className="mt-1 font-mono text-xs text-[#17241B]">{accessState.capability}</dd>
            </div>
          </dl>

          <MissingContractNotice
            title="Organisation Profile & Approval Detail Endpoint Unavailable"
            missingContract="GET /api/v1/organisations/me, GET /api/v1/me"
            description="No backend endpoint exposes organisation metadata (name, approval timestamp, or rejection reason) when zero assigned requests are listed. Organisation approval is managed server-side via platform administration."
          />
        </section>
      ) : null}

      {section === 'application' ? (
        <section className="ws-surface rounded-2xl p-6 space-y-6">
          <div className="flex items-start gap-3">
            <Building2 className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#17241B]">
                Partner Organisation Onboarding Application
              </h2>
              <p className="mt-1 text-sm text-[#4C5B50]">
                Required details for partner emergency coordination approval. Submission remains safely
                disabled until an onboarding API contract is implemented on the backend.
              </p>
            </div>
          </div>

          <MissingContractNotice
            title="Organisation Self-Service Application & Document Upload Disabled"
            missingContract="POST /api/v1/organisations/apply, POST /api/v1/organisations/documents"
            description="The read-only backend does not expose a self-service organisation registration or supporting-document upload endpoint. Form fields below reflect the full onboarding schema for future integration; contact a WinterShield platform administrator for out-of-band approval."
          />

          <form
            onSubmit={(e) => e.preventDefault()}
            className="grid grid-cols-1 gap-4 border-t border-[#17241B]/10 pt-5 sm:grid-cols-2"
          >
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Organisation Legal Name</span>
              <input
                type="text"
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="e.g., North Ward Community Warmth Network"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Organisation Type</span>
              <input
                type="text"
                value={orgType}
                onChange={(e) => setOrgType(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Authorised Contact Person</span>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Full name of designated coordinator"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#17241B]">Official Contact Email / Phone</span>
              <input
                type="text"
                value={contactDetail}
                onChange={(e) => setContactDetail(e.target.value)}
                placeholder="coordinator@organisation.org"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#17241B]">Location &amp; Service Area</span>
              <input
                type="text"
                value={serviceArea}
                onChange={(e) => setServiceArea(e.target.value)}
                placeholder="Municipal districts, warming hub locations, and operating hours"
                className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#17241B]">
                Services &amp; Available Resources
              </span>
              <textarea
                rows={3}
                value={servicesOffered}
                onChange={(e) => setServicesOffered(e.target.value)}
                placeholder="Warm shelter capacity, hot meal delivery, wellness checks, battery backup transport..."
                className="w-full rounded-xl border border-[#17241B]/15 bg-white p-3.5 text-sm text-[#17241B]"
              />
            </label>

            <div className="sm:col-span-2 rounded-xl border border-[#17241B]/10 bg-[#F8F9F6] p-4">
              <div className="flex items-start gap-3">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#4E6747]" aria-hidden="true" />
                <div className="text-sm text-[#4C5B50]">
                  <p className="font-medium text-[#17241B]">Supporting Verification Documentation</p>
                  <p className="mt-1">
                    Charity registration, municipal partnership letter, and safeguarding policy
                    uploads require a dedicated authenticated upload endpoint before files can be
                    submitted safely.
                  </p>
                </div>
              </div>
            </div>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white opacity-50 cursor-not-allowed"
              >
                <span>Submit Application (Backend Contract Required)</span>
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {section !== 'verification' && section !== 'application' && !isApprovedOrganisationActor ? (
        <section className="ws-surface rounded-2xl p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#17241B]">
                Organisation Dashboard Locked
              </h2>
              <p className="text-sm leading-relaxed text-[#4C5B50]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above using an approved organisation administrator account to manage assigned incident requests.'
                  : accessState.message}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {section === 'dashboard' && isApprovedOrganisationActor ? (
        <div className="space-y-6">
          <section className="grid grid-cols-2 gap-4 md:grid-cols-5">
            <div className="ws-surface rounded-2xl p-4">
              <p className="text-xs font-medium text-[#4C5B50]">Assigned Requests</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#17241B]">
                {metrics.total}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-4">
              <p className="text-xs font-medium text-[#4C5B50]">Needs Verification</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {metrics.needsVerification}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-4">
              <p className="text-xs font-medium text-[#4C5B50]">Confirmed</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#1B5E3A]">
                {metrics.confirmed}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-4">
              <p className="text-xs font-medium text-[#4C5B50]">In Progress</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#24402E]">
                {metrics.inProgress}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-4 col-span-2 md:col-span-1">
              <p className="text-xs font-medium text-[#4C5B50]">Resolved</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#1B5E3A]">
                {metrics.resolved}
              </p>
            </div>
          </section>

          {actionSuccess ? (
            <div role="status" className="ws-surface rounded-xl p-4 text-sm text-[#1B5E3A]">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p>{actionSuccess}</p>
              </div>
            </div>
          ) : null}

          {actionError ? (
            <div role="alert" className="ws-surface rounded-xl p-4 text-sm text-[#991B1B]">
              <p className="font-medium">{actionError}</p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <section className="ws-surface rounded-2xl p-6 lg:col-span-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[#17241B]">Assigned Community Requests</h2>
                <button
                  type="button"
                  onClick={() => void onRefreshRequests()}
                  disabled={loadingRequests}
                  className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 text-[#24402E] ${loadingRequests ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="mt-4 divide-y divide-[#17241B]/10 border-t border-[#17241B]/10">
                {requests.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#4C5B50]">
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
                          active ? 'bg-[#F1F4EE]/80 px-3 -mx-3 rounded-xl' : 'hover:bg-[#F8F9F6]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-[#17241B]">
                            {CATEGORY_LABELS[req.category]}
                          </span>
                          <span className={`text-xs font-semibold ${getSemanticToneClass(req.priority)}`}>
                            {PRIORITY_LABELS[req.priority]} Priority
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-sm text-[#4C5B50]">{req.description}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#4C5B50]">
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

            <section className="ws-surface rounded-2xl p-6 lg:col-span-6">
              {!selectedRequest ? (
                <div className="py-10 text-center">
                  <Clock className="mx-auto h-6 w-6 text-[#4E6747]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-[#17241B]">
                    Select a Request to Coordinate
                  </p>
                  <p className="mt-1 text-sm text-[#4C5B50]">
                    Choose an assigned request on the left to record verification outcomes, assign a
                    responder, or update assistance progress.
                  </p>
                </div>
              ) : (
                <div className="space-y-6">
                  <div>
                    <h3 className="text-lg font-semibold text-[#17241B]">
                      {CATEGORY_LABELS[selectedRequest.category]}
                    </h3>
                    <p className="mt-1 font-mono text-xs text-[#4C5B50]">
                      ID: {selectedRequest.id}
                    </p>
                    <p className="mt-2 text-sm leading-relaxed text-[#17241B]">
                      {selectedRequest.description}
                    </p>
                    <dl className="mt-3 grid grid-cols-1 gap-2 border-t border-[#17241B]/10 pt-3 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-[#4C5B50]">Approximate Area</dt>
                        <dd className="mt-0.5 font-medium text-[#17241B]">
                          {selectedRequest.approximateLocation}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[#4C5B50]">Resident Contact</dt>
                        <dd className="mt-0.5 font-mono text-[#17241B]">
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
                    className="space-y-3 border-t border-[#17241B]/10 pt-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#17241B]">
                      <ClipboardCheck className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                      <span>Record Verification Decision</span>
                    </div>

                    <select
                      aria-label="Verification outcome"
                      value={verifyOutcome}
                      onChange={(e) => setVerifyOutcome(e.target.value as VerificationOutcome)}
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
                    >
                      {VerificationOutcomeSchema.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {VERIFICATION_OUTCOME_LABELS[opt]}
                        </option>
                      ))}
                    </select>

                    <textarea
                      rows={2}
                      required
                      minLength={3}
                      maxLength={2000}
                      value={verifyNotes}
                      onChange={(e) => setVerifyNotes(e.target.value)}
                      placeholder="Verification assessment notes (3+ characters)…"
                      className="w-full rounded-xl border border-[#17241B]/15 bg-white p-3 text-sm text-[#17241B]"
                    />

                    <input
                      type="text"
                      maxLength={500}
                      value={verifyReason}
                      onChange={(e) => setVerifyReason(e.target.value)}
                      placeholder="Audit reason (optional)"
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-xs font-medium text-white cursor-pointer hover:bg-[#1B3123] disabled:opacity-60"
                    >
                      <span>Save Verification Outcome</span>
                    </button>
                  </form>

                  <form
                    onSubmit={(e) => void handleAssignResponder(e)}
                    className="space-y-3 border-t border-[#17241B]/10 pt-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#17241B]">
                      <UserPlus className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                      <span>Assign Approved Responder by Profile UUID</span>
                    </div>

                    <input
                      type="text"
                      required
                      value={responderIdInput}
                      onChange={(e) => setResponderIdInput(e.target.value)}
                      placeholder="Responder Profile UUID (within your organisation)"
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 font-mono text-xs text-[#17241B]"
                    />

                    <input
                      type="text"
                      maxLength={500}
                      value={assignmentNotes}
                      onChange={(e) => setAssignmentNotes(e.target.value)}
                      placeholder="Dispatch guidance notes (optional)"
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-[#17241B] cursor-pointer disabled:opacity-60"
                    >
                      <span>Assign Responder</span>
                    </button>
                  </form>

                  <form
                    onSubmit={(e) => void handleUpdateAssistance(e)}
                    className="space-y-3 border-t border-[#17241B]/10 pt-4"
                  >
                    <div className="text-sm font-semibold text-[#17241B]">
                      Update Assistance Progress
                    </div>

                    <select
                      aria-label="Assistance progress status"
                      value={assistanceStatusInput}
                      onChange={(e) => setAssistanceStatusInput(e.target.value as AssistanceStatus)}
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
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
                      placeholder="Reason for assistance transition (3+ characters)…"
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
                    />

                    <input
                      type="text"
                      maxLength={500}
                      value={assistanceNotes}
                      onChange={(e) => setAssistanceNotes(e.target.value)}
                      placeholder="Additional coordination notes (optional)"
                      className="w-full min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
                    />

                    <button
                      type="submit"
                      disabled={actionBusy}
                      className="ws-glass-btn inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium text-[#17241B] cursor-pointer disabled:opacity-60"
                    >
                      <span>Update Assistance State</span>
                    </button>
                  </form>

                  <div className="border-t border-[#17241B]/10 pt-4">
                    <p className="text-xs font-medium text-[#4C5B50]">Current Assignments</p>
                    {(selectedRequest.assignments ?? []).length === 0 ? (
                      <p className="mt-1.5 text-xs text-[#4C5B50]">No assignments yet.</p>
                    ) : (
                      <ul className="mt-2 space-y-2 text-xs">
                        {(selectedRequest.assignments ?? []).map((a) => (
                          <li
                            key={a.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F8F9F6] px-3 py-2"
                          >
                            <span className="font-mono text-[#17241B]">
                              {a.responderId ? `Responder ${a.responderId.slice(0, 8)}…` : 'Org Pool'}
                            </span>
                            <span className={`font-medium ${getSemanticToneClass(a.assignmentStatus)}`}>
                              {ASSIGNMENT_LABELS[a.assignmentStatus]}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="border-t border-[#17241B]/10 pt-4">
                    <p className="text-xs font-medium text-[#4C5B50]">Status History</p>
                    {loadingDetail ? (
                      <p className="mt-1.5 text-xs text-[#4C5B50]">Loading timeline…</p>
                    ) : selectedHistory.length === 0 ? (
                      <p className="mt-1.5 text-xs text-[#4C5B50]">No history entries returned.</p>
                    ) : (
                      <ol className="mt-2 space-y-2 text-xs">
                        {selectedHistory.map((h) => (
                          <li key={h.id} className="border-b border-[#17241B]/10 pb-2 last:border-b-0">
                            <div className="flex items-center justify-between gap-2 font-medium text-[#17241B]">
                              <span>
                                {h.track}: {h.previousStatus} → {h.newStatus}
                              </span>
                              <span className="font-mono text-[#4C5B50]">
                                {formatTimestamp(h.createdAt)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[#4C5B50]">{h.reason}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {section === 'team' && isApprovedOrganisationActor ? (
        <section className="ws-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <Users className="h-5 w-5 text-[#24402E]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#17241B]">
                Organisation Team &amp; Volunteer Roster
              </h2>
              <p className="text-sm text-[#4C5B50]">
                Responders referenced on currently assigned incidents appear below; full team roster
                management requires a dedicated organisation-members endpoint.
              </p>
            </div>
          </div>

          <MissingContractNotice
            title="Organisation Member Roster & Role Invitation Endpoints Unavailable"
            missingContract="GET /api/v1/organisations/:id/members, POST /api/v1/organisations/:id/members"
            description="The existing backend allows assigning a known responder UUID to an incident via POST /api/v1/help-requests/:id/assignments, but does not expose a directory lookup or member onboarding route."
          />

          <div className="border-t border-[#17241B]/10 pt-4">
            <h3 className="text-sm font-semibold text-[#17241B]">
              Responder IDs Observed on Assigned Requests
            </h3>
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
                  <p className="mt-2 text-sm text-[#4C5B50]">
                    No individual responder UUIDs are currently assigned on listed requests.
                  </p>
                );
              }

              return (
                <ul className="mt-3 space-y-2 text-sm">
                  {responderIds.map((id) => (
                    <li
                      key={id}
                      className="flex items-center justify-between rounded-xl bg-[#F8F9F6] px-4 py-2.5 font-mono text-xs text-[#17241B]"
                    >
                      <span>{id}</span>
                      <span className="text-[#4C5B50]">Active Responder UUID</span>
                    </li>
                  ))}
                </ul>
              );
            })()}
          </div>
        </section>
      ) : null}

      {section === 'history' && isApprovedOrganisationActor ? (
        <section className="ws-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <History className="h-5 w-5 text-[#24402E]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#17241B]">
                Verification &amp; Coordination Activity History
              </h2>
              <p className="text-sm text-[#4C5B50]">
                Verification records captured from server-projected assigned incidents.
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
                <p className="border-t border-[#17241B]/10 pt-4 text-sm text-[#4C5B50]">
                  No verification records have been logged on assigned requests yet.
                </p>
              );
            }

            return (
              <div className="divide-y divide-[#17241B]/10 border-t border-[#17241B]/10">
                {records.map((rec) => (
                  <div key={rec.id} className="py-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#17241B]">
                        {CATEGORY_LABELS[rec.category]} · {rec.location}
                      </span>
                      <span className="font-mono text-xs text-[#4C5B50]">
                        {formatTimestamp(rec.createdAt)}
                      </span>
                    </div>
                    <p className={`mt-1 text-xs font-semibold ${getSemanticToneClass(rec.outcome)}`}>
                      {VERIFICATION_OUTCOME_LABELS[rec.outcome]}
                    </p>
                    <p className="mt-1 text-sm text-[#4C5B50]">{rec.notes}</p>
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
