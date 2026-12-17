import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HeartHandshake,
  History,
  Lock,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  EMERGENCY_NON_DISPATCH_NOTICE,
  type AssistanceStatus,
  type AssignmentStatus,
  type HelpRequestView,
  type RequestStatusHistoryView,
} from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import {
  getHelpRequestById,
  getHelpRequestHistory,
  updateAssistanceProgress,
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
import { WinterSceneTextarea } from '../WinterSceneTextarea.tsx';

type VolunteerSection = 'dashboard' | 'verification' | 'application' | 'history';

interface VolunteerWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  requests: HelpRequestView[];
  loadingRequests: boolean;
  onRefreshRequests: () => Promise<void>;
  onSessionExpired: () => void;
}

export function VolunteerWorkspace({
  authState,
  accessState,
  requests,
  loadingRequests,
  onRefreshRequests,
  onSessionExpired,
}: VolunteerWorkspaceProps) {
  const isAuthorisedResponder =
    authState.status === 'signed_in' && accessState.canAccessVolunteerDashboard;

  const [section, setSection] = useState<VolunteerSection>(
    isAuthorisedResponder ? 'dashboard' : 'verification',
  );

  // Selected assignment detail & timeline
  const [selectedRequest, setSelectedRequest] = useState<HelpRequestView | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<RequestStatusHistoryView[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Progress & status update fields
  const [reasonInput, setReasonInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Responder application preview fields
  const [fullName, setFullName] = useState(authState.user?.fullName ?? '');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [serviceArea, setServiceArea] = useState('');
  const [skills, setSkills] = useState('');
  const [availability, setAvailability] = useState('');
  const [trainingQualifications, setTrainingQualifications] = useState('');

  const metrics = useMemo(() => {
    const pending = requests.filter((r) =>
      (r.assignments ?? []).some((a) => a.assignmentStatus === 'PENDING'),
    ).length;
    const inProgress = requests.filter((r) => r.assistanceStatus === 'IN_PROGRESS').length;
    const completed = requests.filter((r) => r.assistanceStatus === 'RESOLVED').length;
    return {
      total: requests.length,
      pending,
      inProgress,
      completed,
    };
  }, [requests]);

  const activeAssignments = useMemo(
    () => requests.filter((r) => r.assistanceStatus !== 'RESOLVED'),
    [requests],
  );

  const completedAssignments = useMemo(
    () => requests.filter((r) => r.assistanceStatus === 'RESOLVED'),
    [requests],
  );

  const handleInspectAssignment = async (req: HelpRequestView) => {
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

  const handleTransition = async (
    nextAssistanceStatus: AssistanceStatus,
    nextAssignmentStatus: AssignmentStatus,
    defaultReason: string,
  ) => {
    if (!authState.accessToken || !selectedRequest) {
      return;
    }
    setActionError(null);
    setActionSuccess(null);

    const effectiveReason = reasonInput.trim().length >= 3 ? reasonInput.trim() : defaultReason;

    setActionBusy(true);
    try {
      const res = await updateAssistanceProgress(authState.accessToken, selectedRequest.id, {
        assistanceStatus: nextAssistanceStatus,
        assignmentStatus: nextAssignmentStatus,
        reason: effectiveReason,
        ...(notesInput.trim().length > 0 ? { notes: notesInput.trim() } : {}),
      });

      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED' || res.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setActionError(res.message);
        return;
      }

      setReasonInput('');
      setNotesInput('');
      setActionSuccess(
        `Updated to ${ASSISTANCE_LABELS[res.data.assistanceStatus]} (${ASSIGNMENT_LABELS[nextAssignmentStatus]}).`,
      );
      await onRefreshRequests();
      await handleInspectAssignment(res.data);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-white drop-shadow-xs">
            Volunteer / Responder Portal
          </h1>
          <p className="mt-1 text-sm text-white/85">
            Review authorised field assignments, accept or decline dispatch, and log completion
            progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-full border border-white/55 bg-white/45 p-1 backdrop-blur-md w-fit">
          {(
            [
              { id: 'dashboard', label: 'Assignments' },
              { id: 'verification', label: 'Approval Gate' },
              { id: 'application', label: 'Application' },
              { id: 'history', label: 'History' },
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
            {isAuthorisedResponder ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[#0F5132]" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            )}
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-[#132A23]">
                Responder Verification &amp; Approval Gate
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above. The backend validates active RESPONDER role provisioning and organisation approval before granting incident access.'
                  : isAuthorisedResponder
                    ? 'Your session is verified by the backend for assigned responder operations.'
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
            <HeartHandshake className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">
                Volunteer / Responder Application
              </h2>
              <p className="mt-1 text-sm text-[#435C56]">
                Prospective volunteers require verified onboarding and administration approval.
              </p>
            </div>
          </div>

          <MissingContractNotice
            title="Volunteer Self-Service Application Unavailable"
            missingContract="POST /api/v1/responders/apply"
            description="Responder role assignment is managed server-side via administrative provisioning."
          />

          <form
            onSubmit={(e) => e.preventDefault()}
            className="grid grid-cols-1 gap-4 border-t border-[#132A23]/10 pt-5 sm:grid-cols-2"
          >
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Full Name</span>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Applicant legal name"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Contact Phone / Email</span>
              <input
                type="text"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="Safe contact channel"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Service Area</span>
              <input
                type="text"
                value={serviceArea}
                onChange={(e) => setServiceArea(e.target.value)}
                placeholder="Neighborhoods or transport radius"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-[#132A23]">Availability Window</span>
              <input
                type="text"
                value={availability}
                onChange={(e) => setAvailability(e.target.value)}
                placeholder="e.g., Weeknights 18:00–23:00"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#132A23]">Skills &amp; Experience</span>
              <WinterSceneTextarea
                initialScene="pond"
                compactScene
                rows={2}
                value={skills}
                onChange={(e) => setSkills(e.target.value)}
                placeholder="Winter driving, welfare checks, shelter logistics…"
                className="ws-input-glass w-full rounded-2xl p-3.5 text-sm text-[#132A23]"
              />
            </label>

            <label className="block space-y-1.5 sm:col-span-2">
              <span className="text-sm font-medium text-[#132A23]">
                Relevant Training &amp; Qualifications
              </span>
              <WinterSceneTextarea
                initialScene="hockey"
                compactScene
                rows={2}
                value={trainingQualifications}
                onChange={(e) => setTrainingQualifications(e.target.value)}
                placeholder="First aid certification, safeguarding clearance…"
                className="ws-input-glass w-full rounded-2xl p-3.5 text-sm text-[#132A23]"
              />
            </label>

            <div className="sm:col-span-2 pt-2">
              <button
                type="submit"
                disabled
                className="ws-cta-emerald inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-white opacity-50 cursor-not-allowed"
              >
                <span>Submit Volunteer Application (Backend Contract Required)</span>
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {section !== 'verification' && section !== 'application' && !isAuthorisedResponder ? (
        <section className="ws-glass-card rounded-[24px] p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#0D5E4A]" aria-hidden="true" />
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#132A23]">
                Responder Assignments Locked
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google above using an approved volunteer responder account to view assigned incidents.'
                  : accessState.message}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {section === 'dashboard' && isAuthorisedResponder ? (
        <div className="space-y-5">
          <section className="grid grid-cols-2 gap-3.5 md:grid-cols-4">
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Total Assignments</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#132A23]">
                {metrics.total}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Pending Response</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {metrics.pending}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">In Progress</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#0D5E4A]">
                {metrics.inProgress}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Completed</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#0F5132]">
                {metrics.completed}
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
                <h2 className="text-lg font-semibold text-[#132A23]">Active Assignments</h2>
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
                {activeAssignments.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#435C56]">
                    No active incidents are currently assigned to you.
                  </p>
                ) : (
                  activeAssignments.map((req) => {
                    const active = selectedRequest?.id === req.id;
                    return (
                      <button
                        key={req.id}
                        type="button"
                        onClick={() => void handleInspectAssignment(req)}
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
                  <p className="mt-3 text-sm font-semibold text-[#132A23]">Select an Assignment</p>
                  <p className="mt-1 text-sm text-[#435C56]">
                    Choose an assignment to review details, accept or decline, and log progress.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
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
                  </div>

                  {detailError ? (
                    <p role="alert" className="text-xs font-medium text-[#991B1B]">
                      {detailError}
                    </p>
                  ) : null}

                  <dl className="grid grid-cols-1 gap-2 border-t border-[#132A23]/10 pt-3 text-xs sm:grid-cols-2">
                    <div>
                      <dt className="text-[#435C56]">Verification</dt>
                      <dd
                        className={`mt-0.5 font-semibold ${getSemanticToneClass(selectedRequest.verificationStatus)}`}
                      >
                        {VERIFICATION_LABELS[selectedRequest.verificationStatus]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#435C56]">Assistance State</dt>
                      <dd
                        className={`mt-0.5 font-semibold ${getSemanticToneClass(selectedRequest.assistanceStatus)}`}
                      >
                        {ASSISTANCE_LABELS[selectedRequest.assistanceStatus]}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#435C56]">Approximate Area</dt>
                      <dd className="mt-0.5 text-[#132A23]">
                        {selectedRequest.approximateLocation}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[#435C56]">Contact Detail</dt>
                      <dd className="mt-0.5 font-mono text-[#132A23]">
                        {selectedRequest.contactInfo ?? 'Not provided'}
                      </dd>
                    </div>
                  </dl>

                  <div className="space-y-3 border-t border-[#132A23]/10 pt-4">
                    <p className="text-sm font-semibold text-[#132A23]">
                      Field Response &amp; Progress Update
                    </p>
                    <input
                      type="text"
                      maxLength={500}
                      value={reasonInput}
                      onChange={(e) => setReasonInput(e.target.value)}
                      placeholder="Update reason (optional)"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-4 py-2 text-sm text-[#132A23]"
                    />
                    <input
                      type="text"
                      maxLength={500}
                      value={notesInput}
                      onChange={(e) => setNotesInput(e.target.value)}
                      placeholder="Field notes (optional)"
                      className="ws-input-glass w-full min-h-[40px] rounded-full px-4 py-2 text-sm text-[#132A23]"
                    />

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleTransition(
                            'ASSIGNED',
                            'ACCEPTED',
                            'Responder accepted incident assignment',
                          )
                        }
                        className="ws-glass-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#132A23] cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4 text-[#0F5132]" aria-hidden="true" />
                        <span>Accept Assignment</span>
                      </button>

                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleTransition(
                            'UNABLE_TO_PROVIDE',
                            'DECLINED',
                            'Responder declined assignment',
                          )
                        }
                        className="ws-glass-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-[#991B1B] cursor-pointer disabled:opacity-60"
                      >
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Decline Assignment</span>
                      </button>

                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleTransition(
                            'IN_PROGRESS',
                            'IN_PROGRESS',
                            'Responder began assistance',
                          )
                        }
                        className="ws-cta-emerald inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        <PlayCircle className="h-4 w-4" aria-hidden="true" />
                        <span>Start In-Progress</span>
                      </button>

                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() =>
                          void handleTransition(
                            'RESOLVED',
                            'COMPLETED',
                            'Responder completed assistance delivery',
                          )
                        }
                        className="ws-cta-emerald inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Mark Completed</span>
                      </button>
                    </div>
                  </div>

                  <div className="border-t border-[#132A23]/10 pt-4">
                    <p className="text-xs font-medium text-[#435C56]">Public Status Timeline</p>
                    {loadingDetail ? (
                      <p className="mt-1.5 text-xs text-[#435C56]">Loading history…</p>
                    ) : selectedHistory.length === 0 ? (
                      <p className="mt-1.5 text-xs text-[#435C56]">No timeline entries yet.</p>
                    ) : (
                      <ol className="mt-2 space-y-2 text-xs">
                        {selectedHistory.map((entry) => (
                          <li
                            key={entry.id}
                            className="border-b border-[#132A23]/10 pb-2 last:border-b-0"
                          >
                            <div className="flex items-center justify-between gap-2 font-medium text-[#132A23]">
                              <span>
                                {entry.track}: {entry.previousStatus} → {entry.newStatus}
                              </span>
                              <span className="font-mono text-[#435C56]">
                                {formatTimestamp(entry.createdAt)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[#435C56]">{entry.reason}</p>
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

      {section === 'history' && isAuthorisedResponder ? (
        <section className="ws-glass-card rounded-[24px] p-6 space-y-4">
          <div className="flex items-center gap-3">
            <History className="h-5 w-5 text-[#0D5E4A]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">Completed Assignment History</h2>
              <p className="text-sm text-[#435C56]">
                Incidents resolved by your responder session.
              </p>
            </div>
          </div>

          {completedAssignments.length === 0 ? (
            <p className="border-t border-[#132A23]/10 pt-4 text-sm text-[#435C56]">
              No completed assignments recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-[#132A23]/10 border-t border-[#132A23]/10">
              {completedAssignments.map((req) => (
                <div key={req.id} className="py-4 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#132A23]">
                      {CATEGORY_LABELS[req.category]} · {req.approximateLocation}
                    </span>
                    <span className="font-mono text-xs text-[#435C56]">
                      {formatTimestamp(req.updatedAt)}
                    </span>
                  </div>
                  <p className="mt-1 text-[#435C56]">{req.description}</p>
                  <p className="mt-1 text-xs font-semibold text-[#0F5132]">
                    {ASSISTANCE_LABELS[req.assistanceStatus]}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
