import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ClipboardList,
  Clock,
  LocateFixed,
  Lock,
  PlusCircle,
  RefreshCw,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  AssistanceStatusSchema,
  CreateHelpRequestSchema,
  EMERGENCY_NON_DISPATCH_NOTICE,
  HelpRequestCategorySchema,
  HelpRequestPrioritySchema,
  VerificationStatusSchema,
  type AssistanceStatus,
  type HelpRequestCategory,
  type HelpRequestPriority,
  type HelpRequestView,
  type RequestStatusHistoryView,
  type VerificationStatus,
} from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import {
  createHelpRequest,
  getHelpRequestById,
  getHelpRequestHistory,
} from '../../services/helpRequestsApi.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import {
  ASSISTANCE_LABELS,
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  VERIFICATION_LABELS,
  formatTimestamp,
  getSemanticToneClass,
} from '../../utils/formatters.ts';
import { MissingContractNotice } from '../MissingContractNotice.tsx';

type ResidentSection = 'dashboard' | 'new-request' | 'my-requests' | 'profile' | 'settings';

interface ResidentWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  requests: HelpRequestView[];
  loadingRequests: boolean;
  onRefreshRequests: () => Promise<void>;
  onSessionExpired: () => void;
}

export function ResidentWorkspace({
  authState,
  accessState,
  requests,
  loadingRequests,
  onRefreshRequests,
  onSessionExpired,
}: ResidentWorkspaceProps) {
  const [section, setSection] = useState<ResidentSection>('dashboard');
  const [verificationFilter, setVerificationFilter] = useState<VerificationStatus | 'ALL'>('ALL');
  const [assistanceFilter, setAssistanceFilter] = useState<AssistanceStatus | 'ALL'>('ALL');

  // New emergency help request form state
  const [category, setCategory] = useState<HelpRequestCategory>('HEATING_SHELTER');
  const [priority, setPriority] = useState<HelpRequestPriority>('MEDIUM');
  const [description, setDescription] = useState('');
  const [approximateLocation, setApproximateLocation] = useState('');
  const [locationConsent, setLocationConsent] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [contactInfo, setContactInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccessNotice, setSubmitSuccessNotice] = useState<string | null>(null);

  // Selected request details + history
  const [selectedRequest, setSelectedRequest] = useState<HelpRequestView | null>(null);
  const [selectedHistory, setSelectedHistory] = useState<RequestStatusHistoryView[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
      if (verificationFilter !== 'ALL' && req.verificationStatus !== verificationFilter) {
        return false;
      }
      if (assistanceFilter !== 'ALL' && req.assistanceStatus !== assistanceFilter) {
        return false;
      }
      return true;
    });
  }, [requests, verificationFilter, assistanceFilter]);

  const counts = useMemo(() => {
    const active = requests.filter((r) => r.assistanceStatus !== 'RESOLVED').length;
    const inProgress = requests.filter((r) => r.assistanceStatus === 'IN_PROGRESS').length;
    const resolved = requests.filter((r) => r.assistanceStatus === 'RESOLVED').length;
    return { total: requests.length, active, inProgress, resolved };
  }, [requests]);

  const handleUseApproximateLocation = () => {
    setGeoStatus(null);
    if (!locationConsent) {
      setGeoStatus('Please check the location-sharing consent box before accessing device location.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus('Browser geolocation is unavailable here. Please enter your neighborhood or street area manually.');
      return;
    }
    setGeoStatus('Requesting approximate coordinates…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        // Round to ~1km precision so exact street coordinates are not shared automatically
        const roundedLat = position.coords.latitude.toFixed(2);
        const roundedLon = position.coords.longitude.toFixed(2);
        setApproximateLocation(`Approx. area (${roundedLat}, ${roundedLon})`);
        setGeoStatus('Approximate area (~1 km grid) inserted. You may refine or edit this text.');
      },
      () => {
        setGeoStatus('Location permission was declined or unavailable. Enter your neighborhood or cross-street manually.');
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  };

  const handleSubmitRequest = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError(null);
    setSubmitSuccessNotice(null);

    if (!authState.accessToken) {
      setSubmitError('Please sign in with Google before submitting a help request.');
      return;
    }

    if (!locationConsent) {
      setSubmitError('Location-sharing consent is required before submitting an approximate area.');
      return;
    }

    const payload = {
      category,
      priority,
      description: description.trim(),
      approximateLocation: approximateLocation.trim(),
      ...(contactInfo.trim().length > 0 ? { contactInfo: contactInfo.trim() } : {}),
    };

    const validated = CreateHelpRequestSchema.safeParse(payload);
    if (!validated.success) {
      setSubmitError(validated.error.issues[0]?.message ?? 'Please check the form fields.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await createHelpRequest(authState.accessToken, validated.data);
      if (!result.ok) {
        if (result.code === 'UNAUTHENTICATED' || result.code === 'INVALID_TOKEN') {
          onSessionExpired();
        }
        setSubmitError(result.message);
        return;
      }

      setDescription('');
      setApproximateLocation('');
      setContactInfo('');
      setLocationConsent(false);
      setGeoStatus(null);
      setSubmitSuccessNotice(
        `Request recorded (${result.data.id.slice(0, 8)}…). ${result.data.dispatchNotice}`,
      );
      setSelectedRequest(result.data);
      await onRefreshRequests();
      setSection('my-requests');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInspectRequest = async (request: HelpRequestView) => {
    if (!authState.accessToken) {
      return;
    }
    setSelectedRequest(request);
    setLoadingDetail(true);
    setDetailError(null);
    setSelectedHistory([]);
    try {
      const [detailRes, historyRes] = await Promise.all([
        getHelpRequestById(authState.accessToken, request.id),
        getHelpRequestHistory(authState.accessToken, request.id),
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
      } else if (!detailError) {
        setDetailError(historyRes.message);
      }
    } finally {
      setLoadingDetail(false);
    }
  };

  const isLocked = authState.status !== 'signed_in' || !accessState.canAccessOperationalDashboards;

  if (isLocked) {
    return (
      <section className="ws-surface rounded-2xl p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#24402E]" aria-hidden="true" />
          <div className="space-y-2">
            <h1 className="text-xl font-semibold text-[#17241B]">
              Resident Workspace Requires Active Verification
            </h1>
            <p className="text-sm leading-relaxed text-[#4C5B50]">
              {authState.status !== 'signed_in'
                ? 'Sign in with Google above to submit help requests and view your request history.'
                : accessState.message}
            </p>
            <div className="mt-4 border-t border-[#17241B]/10 pt-4 text-xs text-[#4C5B50]">
              {EMERGENCY_NON_DISPATCH_NOTICE}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[#17241B]">Resident Workspace</h1>
          <p className="mt-1 text-sm text-[#4C5B50]">
            Submit cold-weather support requests and track verified coordination progress.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#EEF1EC] p-1">
          {(
            [
              { id: 'dashboard', label: 'Dashboard' },
              { id: 'new-request', label: 'New Request' },
              { id: 'my-requests', label: 'My Requests' },
              { id: 'profile', label: 'Profile' },
              { id: 'settings', label: 'Settings' },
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

      {submitSuccessNotice ? (
        <div role="status" className="ws-surface rounded-xl p-4 text-sm text-[#1B5E3A]">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{submitSuccessNotice}</p>
          </div>
        </div>
      ) : null}

      {section === 'dashboard' ? (
        <div className="space-y-6">
          <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div className="ws-surface rounded-2xl p-5">
              <p className="text-xs font-medium text-[#4C5B50]">Total Requests</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#17241B]">
                {counts.total}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-5">
              <p className="text-xs font-medium text-[#4C5B50]">Open / Active</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {counts.active}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-5">
              <p className="text-xs font-medium text-[#4C5B50]">In Progress</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#24402E]">
                {counts.inProgress}
              </p>
            </div>
            <div className="ws-surface rounded-2xl p-5">
              <p className="text-xs font-medium text-[#4C5B50]">Resolved</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#1B5E3A]">
                {counts.resolved}
              </p>
            </div>
          </section>

          <section className="ws-surface rounded-2xl p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-[#17241B]">Quick Actions</h2>
                <p className="mt-1 text-sm text-[#4C5B50]">
                  Only residents may submit new help requests. Your location and contact details stay
                  scoped to authorised responders.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setSection('new-request')}
                  disabled={!accessState.canSubmitHelpRequest}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 cursor-pointer hover:bg-[#1B3123] disabled:opacity-55"
                >
                  <PlusCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Request Help</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSection('my-requests')}
                  className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ClipboardList className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                  <span>View My Requests</span>
                </button>
              </div>
            </div>
          </section>

          {accessState.capability === 'unverified_empty' ? (
            <MissingContractNotice
              title="Server Profile Discovery Unavailable"
              missingContract="GET /api/v1/me"
              description="Your session is active on the backend, and 0 requests are currently listed. Because GET /api/v1/me is not implemented on the read-only backend, exact profile role and account fields are verified on each action by the server."
            />
          ) : null}
        </div>
      ) : null}

      {section === 'new-request' ? (
        <section className="ws-surface rounded-2xl p-6">
          <h2 className="text-lg font-semibold text-[#17241B]">Submit Emergency Help Request</h2>
          <p className="mt-1 text-sm text-[#4C5B50]">
            Fields are validated locally and stored via <code className="font-mono">POST /api/v1/help-requests</code>.
          </p>

          {!accessState.canSubmitHelpRequest ? (
            <div className="mt-4 ws-surface-subtle rounded-xl p-4 text-sm text-[#92400E]">
              Your account appears to hold staff or organisation coordination privileges; only resident
              accounts can submit resident help requests.
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitRequest(e)} className="mt-6 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-[#17241B]">Support Category</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as HelpRequestCategory)}
                    className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B] focus:border-[#24402E] focus:outline-none"
                  >
                    {HelpRequestCategorySchema.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {CATEGORY_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-[#17241B]">Urgency Priority</span>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as HelpRequestPriority)}
                    className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B] focus:border-[#24402E] focus:outline-none"
                  >
                    {HelpRequestPrioritySchema.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {PRIORITY_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#17241B]">
                  Situation Description (10–2000 characters)
                </span>
                <textarea
                  rows={4}
                  required
                  minLength={10}
                  maxLength={2000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe what assistance is needed, household context, and any mobility considerations."
                  className="w-full rounded-xl border border-[#17241B]/15 bg-white p-3.5 text-sm text-[#17241B] focus:border-[#24402E] focus:outline-none"
                />
              </label>

              <div className="space-y-3 rounded-xl border border-[#17241B]/10 bg-[#F8F9F6] p-4">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={locationConsent}
                    onChange={(e) => setLocationConsent(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#24402E]"
                  />
                  <span className="text-sm leading-relaxed text-[#17241B]">
                    <strong>Location-sharing consent:</strong> I consent to sharing an approximate
                    location with verified WinterShield coordinators and assigned responders to
                    assess this request. Do not share exact apartment numbers publicly.
                  </span>
                </label>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="block flex-1 space-y-1.5">
                    <span className="text-sm font-medium text-[#17241B]">
                      Approximate Location (Neighborhood, Street Area, or Postcode)
                    </span>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={200}
                      value={approximateLocation}
                      onChange={(e) => setApproximateLocation(e.target.value)}
                      placeholder="e.g., North Ward near Oak Ave & 4th St"
                      className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B] focus:border-[#24402E] focus:outline-none"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={handleUseApproximateLocation}
                    className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <LocateFixed className="h-4 w-4 text-[#24402E]" aria-hidden="true" />
                    <span>Use Approximate Area</span>
                  </button>
                </div>

                {geoStatus ? <p className="text-xs text-[#4C5B50]">{geoStatus}</p> : null}
              </div>

              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-[#17241B]">
                  Optional Contact Detail (Private to Verified Coordination)
                </span>
                <input
                  type="text"
                  maxLength={160}
                  value={contactInfo}
                  onChange={(e) => setContactInfo(e.target.value)}
                  placeholder="Phone number or preferred safe callback window (optional)"
                  className="w-full min-h-[44px] rounded-xl border border-[#17241B]/15 bg-white px-3.5 py-2 text-sm text-[#17241B] focus:border-[#24402E] focus:outline-none"
                />
              </label>

              {submitError ? (
                <p role="alert" className="text-sm font-medium text-[#991B1B]">
                  {submitError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#24402E] px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-colors duration-150 hover:bg-[#1B3123] cursor-pointer disabled:opacity-60"
                >
                  <span>{submitting ? 'Submitting…' : 'Submit Help Request'}</span>
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      {section === 'my-requests' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <section className="ws-surface rounded-2xl p-6 lg:col-span-7">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-lg font-semibold text-[#17241B]">My Requests</h2>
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

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <select
                aria-label="Filter by verification status"
                value={verificationFilter}
                onChange={(e) => setVerificationFilter(e.target.value as VerificationStatus | 'ALL')}
                className="min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
              >
                <option value="ALL">All Verification States</option>
                {VerificationStatusSchema.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {VERIFICATION_LABELS[opt]}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by assistance status"
                value={assistanceFilter}
                onChange={(e) => setAssistanceFilter(e.target.value as AssistanceStatus | 'ALL')}
                className="min-h-[40px] rounded-xl border border-[#17241B]/15 bg-white px-3 py-2 text-sm text-[#17241B]"
              >
                <option value="ALL">All Assistance States</option>
                {AssistanceStatusSchema.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {ASSISTANCE_LABELS[opt]}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-5 divide-y divide-[#17241B]/10 border-t border-[#17241B]/10">
              {loadingRequests ? (
                <div className="space-y-3 py-6" aria-busy="true">
                  <div className="h-5 w-2/3 rounded bg-[#EEF1EC]" />
                  <div className="h-4 w-1/2 rounded bg-[#EEF1EC]" />
                </div>
              ) : filteredRequests.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-sm font-medium text-[#17241B]">No matching help requests found</p>
                  <p className="mt-1 text-sm text-[#4C5B50]">
                    Submit a new request when you need winter support, or clear active filters.
                  </p>
                </div>
              ) : (
                filteredRequests.map((req) => {
                  const active = selectedRequest?.id === req.id;
                  return (
                    <button
                      key={req.id}
                      type="button"
                      onClick={() => void handleInspectRequest(req)}
                      className={`w-full py-4 text-left transition-colors cursor-pointer ${
                        active ? 'bg-[#F1F4EE]/70 px-3 -mx-3 rounded-xl' : 'hover:bg-[#F8F9F6]'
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
                        <span className="font-mono tabular-nums">{formatTimestamp(req.createdAt)}</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="ws-surface rounded-2xl p-6 lg:col-span-5">
            {!selectedRequest ? (
              <div className="py-8 text-center">
                <Clock className="mx-auto h-6 w-6 text-[#4E6747]" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-[#17241B]">Select a Request</p>
                <p className="mt-1 text-sm text-[#4C5B50]">
                  Choose a request from the list to view full details and its status timeline.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <h3 className="text-lg font-semibold text-[#17241B]">
                    {CATEGORY_LABELS[selectedRequest.category]}
                  </h3>
                  <p className="mt-1 font-mono text-xs tabular-nums text-[#4C5B50]">
                    ID: {selectedRequest.id}
                  </p>
                </div>

                {detailError ? (
                  <p role="alert" className="text-sm font-medium text-[#991B1B]">
                    {detailError}
                  </p>
                ) : null}

                <dl className="space-y-2 border-t border-[#17241B]/10 pt-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#4C5B50]">Verification</dt>
                    <dd className={`font-medium ${getSemanticToneClass(selectedRequest.verificationStatus)}`}>
                      {VERIFICATION_LABELS[selectedRequest.verificationStatus]}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#4C5B50]">Assistance</dt>
                    <dd className={`font-medium ${getSemanticToneClass(selectedRequest.assistanceStatus)}`}>
                      {ASSISTANCE_LABELS[selectedRequest.assistanceStatus]}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#4C5B50]">Approximate Area</dt>
                    <dd className="text-right text-[#17241B]">{selectedRequest.approximateLocation}</dd>
                  </div>
                </dl>

                <div className="border-t border-[#17241B]/10 pt-3">
                  <p className="text-xs font-medium text-[#4C5B50]">Description</p>
                  <p className="mt-1 text-sm leading-relaxed text-[#17241B]">
                    {selectedRequest.description}
                  </p>
                </div>

                <div className="border-t border-[#17241B]/10 pt-3">
                  <p className="text-xs font-medium text-[#4C5B50]">Status History</p>
                  {loadingDetail ? (
                    <p className="mt-2 text-xs text-[#4C5B50]">Loading history…</p>
                  ) : selectedHistory.length === 0 ? (
                    <p className="mt-2 text-xs text-[#4C5B50]">No history entries recorded yet.</p>
                  ) : (
                    <ol className="mt-2 space-y-2.5">
                      {selectedHistory.map((entry) => (
                        <li
                          key={entry.id}
                          className="border-b border-[#17241B]/10 pb-2 text-xs last:border-b-0"
                        >
                          <div className="flex items-center justify-between gap-2 font-medium text-[#17241B]">
                            <span>
                              {entry.track === 'VERIFICATION' ? 'Verification' : 'Assistance'}:{' '}
                              {entry.previousStatus} → {entry.newStatus}
                            </span>
                            <span className="font-mono tabular-nums text-[#4C5B50]">
                              {formatTimestamp(entry.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 text-[#4C5B50]">{entry.reason}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                <div className="space-y-3 border-t border-[#17241B]/10 pt-3">
                  <button
                    type="button"
                    disabled
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[#17241B]/15 bg-[#F1F4EE] px-4 py-2 text-sm font-medium text-[#4C5B50] opacity-70 cursor-not-allowed"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Cancel Request (Backend Contract Required)</span>
                  </button>
                  <MissingContractNotice
                    title="Resident Request Cancellation Unavailable"
                    missingContract="POST /api/v1/help-requests/:id/cancel"
                    description="The existing backend forbids residents from modifying request status directly (PATCH /api/v1/help-requests/:id/status returns 403 for RESIDENT)."
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {section === 'profile' ? (
        <section className="ws-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <UserCheck className="h-5 w-5 text-[#24402E]" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-[#17241B]">Profile &amp; Contact Details</h2>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-t border-[#17241B]/10 pt-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[#4C5B50]">Google Display Name</dt>
              <dd className="mt-1 font-medium text-[#17241B]">
                {authState.user?.fullName ?? 'Not provided by Google'}
              </dd>
            </div>
            <div>
              <dt className="text-[#4C5B50]">Authenticated Email</dt>
              <dd className="mt-1 font-mono text-[#17241B]">
                {authState.user?.email ?? 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-[#4C5B50]">Supabase User ID</dt>
              <dd className="mt-1 font-mono text-xs text-[#4C5B50]">
                {authState.user?.id ?? 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="text-[#4C5B50]">Backend Verification State</dt>
              <dd className="mt-1 font-medium text-[#1B5E3A]">{accessState.status}</dd>
            </div>
          </dl>

          <MissingContractNotice
            title="Profile Editing & Default Contact Persistence Unavailable"
            missingContract="GET /api/v1/me, PATCH /api/v1/me"
            description="Display name and saved contact preferences are stored server-side in PostgreSQL profiles, which do not yet expose a self-service read/update endpoint."
          />
        </section>
      ) : null}

      {section === 'settings' ? (
        <section className="ws-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <Bell className="h-5 w-5 text-[#24402E]" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-[#17241B]">
              Notifications &amp; Account Settings
            </h2>
          </div>

          <div className="border-t border-[#17241B]/10 pt-4 text-sm text-[#4C5B50]">
            <p>
              Authentication is managed via Google OAuth through Supabase Auth. Session expiry:{' '}
              <span className="font-mono text-[#17241B]">
                {authState.expiresAt
                  ? formatTimestamp(new Date(authState.expiresAt * 1000).toISOString())
                  : '—'}
              </span>
            </p>
          </div>

          <MissingContractNotice
            title="Push/Email Notifications & Account Settings Endpoints Not Implemented"
            missingContract="GET /api/v1/notifications, PATCH /api/v1/account/settings"
            description="No backend notifications feed or account-settings API exists yet. Request updates can currently be tracked directly inside My Requests."
          />
        </section>
      ) : null}
    </div>
  );
}
