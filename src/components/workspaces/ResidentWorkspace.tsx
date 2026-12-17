import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bluetooth,
  CheckCircle2,
  ChevronRight,
  Clock,
  Info,
  LocateFixed,
  Lock,
  LogIn,
  MapPin,
  MessageCircle,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  Signal,
  SquarePen,
  XCircle,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  AssistanceStatusSchema,
  CreateHelpRequestSchema,
  EMERGENCY_NON_DISPATCH_NOTICE,
  HelpRequestCategorySchema,
  VerificationStatusSchema,
  type AssistanceStatus,
  type HelpRequestCategory,
  type HelpRequestPriority,
  type HelpRequestView,
  type RequestStatusHistoryView,
  type VerificationStatus,
} from '../../../shared/schemas.ts';
import type { ServerAccessEvaluation } from '../../services/accessState.ts';
import type { RememberedPersonProfile } from '../../services/cookieConsent.ts';
import {
  createHelpRequest,
  getHelpRequestById,
  getHelpRequestHistory,
} from '../../services/helpRequestsApi.ts';
import type { AuthSessionState } from '../../services/supabaseAuth.ts';
import { WinterSceneTextarea } from '../WinterSceneTextarea.tsx';
import {
  ASSISTANCE_LABELS,
  CATEGORY_LABELS,
  PRIORITY_LABELS,
  VERIFICATION_LABELS,
  formatTimestamp,
  getSemanticToneClass,
} from '../../utils/formatters.ts';
import { MissingContractNotice } from '../MissingContractNotice.tsx';
import { ShieldMark } from '../ShieldMark.tsx';
import type { ResidentSubview } from '../TopNav.tsx';

interface ResidentWorkspaceProps {
  authState: AuthSessionState;
  accessState: ServerAccessEvaluation;
  rememberedProfile?: RememberedPersonProfile;
  requests: HelpRequestView[];
  loadingRequests: boolean;
  activeSubview?: ResidentSubview;
  onChangeSubview?: (subview: ResidentSubview) => void;
  onBackHome?: () => void;
  onSignIn?: () => void;
  onRefreshRequests: () => Promise<void>;
  onSessionExpired: () => void;
}

const REFERENCE_PRIORITY_OPTIONS: ReadonlyArray<{
  id: 'HIGH' | 'MEDIUM' | 'LOW';
  label: string;
  tileClass: string;
  iconColor: string;
  textColor: string;
}> = [
  {
    id: 'HIGH',
    label: 'High',
    tileClass: 'ws-priority-high',
    iconColor: 'text-[#C92A2A]',
    textColor: 'text-[#991B1B]',
  },
  {
    id: 'MEDIUM',
    label: 'Medium',
    tileClass: 'ws-priority-medium',
    iconColor: 'text-[#B45309]',
    textColor: 'text-[#92400E]',
  },
  {
    id: 'LOW',
    label: 'Low',
    tileClass: 'ws-priority-low',
    iconColor: 'text-[#15803D]',
    textColor: 'text-[#0F5132]',
  },
];

export function ResidentWorkspace({
  authState,
  accessState,
  rememberedProfile,
  requests,
  loadingRequests,
  activeSubview,
  onChangeSubview,
  onBackHome,
  onSignIn,
  onRefreshRequests,
  onSessionExpired,
}: ResidentWorkspaceProps) {
  const [internalSubview, setInternalSubview] = useState<ResidentSubview>('new-request');
  const currentSubview = activeSubview ?? internalSubview;
  const setSubview = (next: ResidentSubview) => {
    setInternalSubview(next);
    onChangeSubview?.(next);
  };

  const [verificationFilter, setVerificationFilter] = useState<VerificationStatus | 'ALL'>('ALL');
  const [assistanceFilter, setAssistanceFilter] = useState<AssistanceStatus | 'ALL'>('ALL');

  // New emergency help request form state
  const [category, setCategory] = useState<HelpRequestCategory>('HEATING_SHELTER');
  const [priority, setPriority] = useState<HelpRequestPriority>('MEDIUM');
  const [description, setDescription] = useState('');
  const [approximateLocation, setApproximateLocation] = useState(
    rememberedProfile?.approximateArea ?? '',
  );
  const [locationConsent, setLocationConsent] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [contactInfo, setContactInfo] = useState(rememberedProfile?.contactHint ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccessNotice, setSubmitSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!rememberedProfile) {
      return;
    }
    if (rememberedProfile.approximateArea) {
      setApproximateLocation((prev) => prev || rememberedProfile.approximateArea);
    }
    if (rememberedProfile.contactHint) {
      setContactInfo((prev) => prev || rememberedProfile.contactHint);
    }
  }, [rememberedProfile]);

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
      setGeoStatus('Check the location-sharing consent box below before reading device coordinates.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoStatus(
        'Browser geolocation is unavailable here. Please type your neighborhood or street area.',
      );
      return;
    }
    setGeoStatus('Requesting approximate coordinates…');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const roundedLat = position.coords.latitude.toFixed(2);
        const roundedLon = position.coords.longitude.toFixed(2);
        setApproximateLocation(`Approx. area (${roundedLat}, ${roundedLon})`);
        setGeoStatus('Approximate area (~1 km grid) inserted. You may refine or edit this text.');
      },
      () => {
        setGeoStatus(
          'Location permission was declined or unavailable. Type your neighborhood or cross-street instead.',
        );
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
      setSubview('my-requests');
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
  const headerTitle =
    currentSubview === 'new-request'
      ? 'Submit Emergency Support Request'
      : currentSubview === 'messages'
        ? 'Messages'
        : 'My Requests';

  return (
    <div className="mx-auto max-w-2xl lg:max-w-4xl space-y-5">
      {/* Sub-screen alpine header matching center & right reference phones */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-3 min-w-0">
          {onBackHome ? (
            <button
              type="button"
              onClick={onBackHome}
              aria-label="Back to Home"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/30 bg-white/15 text-white backdrop-blur-md transition-colors hover:bg-white/25 cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
          <h1 className="text-lg sm:text-2xl font-semibold tracking-tight text-white drop-shadow-xs leading-snug">
            {headerTitle}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentSubview === 'messages' ? (
            <button
              type="button"
              disabled
              title="Messaging endpoint is not enabled in this web client"
              aria-label="New message unavailable"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white/55 cursor-not-allowed"
            >
              <SquarePen className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          ) : (
            <ShieldMark variant="white" className="h-8 w-8 shrink-0 drop-shadow-xs" />
          )}
        </div>
      </div>

      {/* Desktop / Tablet frosted view switcher */}
      <div className="hidden sm:flex items-center gap-1.5 rounded-full border border-white/55 bg-white/45 p-1 backdrop-blur-md w-fit">
        {(
          [
            { id: 'new-request', label: 'Request Help' },
            { id: 'my-requests', label: 'My Requests' },
            { id: 'messages', label: 'Messages' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubview(item.id)}
            className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer ${
              currentSubview === item.id
                ? 'bg-[#0D5E4A] text-white shadow-xs'
                : 'text-[#132A23] hover:bg-white/60'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {submitSuccessNotice ? (
        <div role="status" className="ws-glass-card rounded-[20px] p-4 text-sm text-[#0F5132]">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="font-medium">{submitSuccessNotice}</p>
          </div>
        </div>
      ) : null}

      {/* MESSAGES SCREEN (Right Reference Phone — 100% Honest Unconnected/Web State) */}
      {currentSubview === 'messages' ? (
        <div className="space-y-4">
          <section className="ws-glass-card rounded-[22px] p-4 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/12 text-[#2563EB]">
                <Bluetooth className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-semibold text-[#132A23]">
                  Offline Bluetooth
                </p>
                <p className="mt-0.5 flex items-center gap-2 text-xs text-[#435C56]">
                  <span
                    aria-hidden="true"
                    className="inline-block h-2 w-2 shrink-0 rounded-full bg-[#D97706]"
                  />
                  <span>Not Available on Web · Native mobile runtime required</span>
                </p>
              </div>
            </div>
            <Signal className="h-5 w-5 shrink-0 text-[#435C56]/45" aria-hidden="true" />
          </section>

          <section className="ws-glass-card rounded-[24px] p-6 sm:p-8 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
              <MessageCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="mx-auto max-w-md space-y-2">
              <h2 className="text-lg font-semibold text-[#132A23]">
                Direct Messaging Not Yet Active
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                Real-time chat and authenticated offline Bluetooth peer messaging are not enabled on
                this web interface. Check your live request updates and responder assignments in My
                Requests.
              </p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setSubview('my-requests')}
                className="ws-glass-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-5 py-2 text-sm font-semibold text-[#0D5E4A] cursor-pointer"
              >
                <span>Open My Requests</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </section>

          {/* Reference bottom input bar (honestly disabled until messaging contract exists) */}
          <div className="ws-input-glass flex items-center gap-2.5 rounded-full px-4 py-2 opacity-75">
            <Paperclip className="h-4 w-4 shrink-0 text-[#435C56]" aria-hidden="true" />
            <input
              type="text"
              disabled
              value=""
              readOnly
              aria-label="Messaging unavailable"
              placeholder="Messaging unavailable in web client…"
              className="w-full bg-transparent text-sm text-[#435C56] placeholder:text-[#435C56]/80 focus:outline-none cursor-not-allowed"
            />
            <button
              type="button"
              disabled
              aria-label="Send message unavailable"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0D5E4A]/45 text-white cursor-not-allowed"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* LOCKED AUTH GATE FOR REQUEST SUBMISSION / REQUEST LIST */}
      {currentSubview !== 'messages' && isLocked ? (
        <section className="ws-glass-card rounded-[24px] p-6 sm:p-7 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h2 className="text-lg font-semibold text-[#132A23]">
                {authState.status !== 'signed_in'
                  ? 'Sign in with Google to Request or View Help'
                  : 'Resident Verification Required'}
              </h2>
              <p className="text-sm leading-relaxed text-[#435C56]">
                {authState.status !== 'signed_in'
                  ? 'WinterShield protects emergency coordination by authenticating every resident request through Google Sign-In.'
                  : accessState.message}
              </p>
            </div>
          </div>

          {authState.status !== 'signed_in' && onSignIn ? (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authState.status === 'unconfigured'}
              className="ws-cta-emerald inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-6 py-2.5 text-sm font-semibold text-white cursor-pointer disabled:opacity-55"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              <span>Sign in with Google</span>
            </button>
          ) : null}

          <div className="ws-glass-info rounded-2xl p-3.5 text-xs leading-relaxed text-[#36554E]">
            {EMERGENCY_NON_DISPATCH_NOTICE}
          </div>
        </section>
      ) : null}

      {/* NEW REQUEST SCREEN (Center Reference Phone — Immediate interactivity, zero entrance delay) */}
      {currentSubview === 'new-request' && !isLocked ? (
        !accessState.canSubmitHelpRequest ? (
          <section className="ws-glass-card rounded-[24px] p-6 text-sm text-[#92400E]">
            Your account holds staff coordination privileges; resident request submission is
            restricted to active resident accounts.
          </section>
        ) : (
          <form onSubmit={(e) => void handleSubmitRequest(e)} className="space-y-5">
            {/* Tell us what help you need + category */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <label
                  htmlFor="ws-request-description"
                  className="text-base font-semibold text-[#132A23] sm:text-white sm:drop-shadow-xs"
                >
                  Tell us what help you need
                </label>
                <span className="text-xs font-medium text-[#435C56] sm:text-white/80">
                  {description.trim().length}/2000
                </span>
              </div>

              <div className="ws-input-glass rounded-[22px] p-4 space-y-3">
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626]"
                    aria-hidden="true"
                  />
                  <WinterSceneTextarea
                    id="ws-request-description"
                    initialScene="hockey"
                    rows={4}
                    required
                    minLength={10}
                    maxLength={2000}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe your emergency... (minimum 10 characters)"
                    className="w-full resize-none bg-transparent text-sm sm:text-base text-[#132A23] placeholder:text-[#556E68] focus:outline-none"
                  />
                </div>

                <div className="border-t border-[#132A23]/10 pt-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                  <label
                    htmlFor="ws-request-category"
                    className="text-xs font-semibold text-[#435C56]"
                  >
                    Support Category
                  </label>
                  <select
                    id="ws-request-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as HelpRequestCategory)}
                    className="min-h-[38px] rounded-xl border border-[#132A23]/12 bg-white/85 px-3 py-1.5 text-sm font-medium text-[#132A23] focus:border-[#0D5E4A] focus:outline-none"
                  >
                    {HelpRequestCategorySchema.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {CATEGORY_LABELS[opt]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Select Priority Level (Reference 3 tinted cards + preserved CRITICAL option) */}
            <fieldset className="space-y-2.5">
              <legend className="px-1 text-base font-semibold text-[#132A23]">
                Select Priority Level
              </legend>

              <div className="grid grid-cols-3 gap-3">
                {REFERENCE_PRIORITY_OPTIONS.map((item) => {
                  const selected = priority === item.id;
                  return (
                    <motion.button
                      key={item.id}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      onClick={() => setPriority(item.id)}
                      aria-pressed={selected}
                      className={`${item.tileClass} flex flex-col items-center justify-center gap-2 rounded-[20px] px-3 py-4 cursor-pointer transition-all ${
                        selected
                          ? 'ring-2 ring-[#0D5E4A] shadow-md scale-[1.01]'
                          : 'opacity-88 hover:opacity-100'
                      }`}
                    >
                      <span className={`inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/65 ${item.iconColor}`}>
                        {item.id === 'LOW' ? (
                          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="h-5 w-5" aria-hidden="true" />
                        )}
                      </span>
                      <span className={`text-sm font-semibold ${item.textColor}`}>
                        {item.label}
                      </span>
                    </motion.button>
                  );
                })}
              </div>

              {/* Preserved 4th Enum Option: CRITICAL */}
              <motion.button
                type="button"
                whileTap={{ scale: 0.985 }}
                onClick={() => setPriority('CRITICAL')}
                aria-pressed={priority === 'CRITICAL'}
                className={`ws-priority-critical flex w-full items-center justify-between gap-3 rounded-[18px] px-4 py-3 cursor-pointer transition-all ${
                  priority === 'CRITICAL'
                    ? 'ring-2 ring-[#991B1B] shadow-md'
                    : 'opacity-88 hover:opacity-100'
                }`}
              >
                <span className="flex items-center gap-2.5 text-sm font-semibold text-[#881337]">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-[#991B1B]" aria-hidden="true" />
                  <span>Critical Priority — Immediate Severe Winter Risk</span>
                </span>
                <span className="text-xs font-semibold text-[#991B1B]">
                  {priority === 'CRITICAL' ? 'Selected' : 'Select'}
                </span>
              </motion.button>
            </fieldset>

            {/* Your Location (matching blue pin + "Share current location" + crosshair circle + required consent) */}
            <div className="space-y-2.5">
              <label
                htmlFor="ws-approx-location"
                className="block px-1 text-base font-semibold text-[#132A23]"
              >
                Your Location
              </label>

              <div className="ws-input-glass flex items-center gap-2.5 rounded-full px-3.5 py-2">
                <MapPin className="h-5 w-5 shrink-0 text-[#2563EB]" aria-hidden="true" />
                <input
                  id="ws-approx-location"
                  type="text"
                  required
                  minLength={2}
                  maxLength={200}
                  value={approximateLocation}
                  onChange={(e) => setApproximateLocation(e.target.value)}
                  placeholder="Share current location or neighborhood…"
                  className="w-full min-h-[36px] bg-transparent text-sm text-[#132A23] placeholder:text-[#2563EB] placeholder:underline focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleUseApproximateLocation}
                  aria-label="Use approximate device location"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#DCEAF4] text-[#2F4F67] transition-colors hover:bg-[#CBE0F0] cursor-pointer"
                >
                  <LocateFixed className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="ws-glass-card rounded-[18px] p-3.5 space-y-2">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={locationConsent}
                    onChange={(e) => setLocationConsent(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#0D5E4A]"
                  />
                  <span className="text-xs sm:text-sm leading-relaxed text-[#132A23]">
                    <strong>Location-sharing consent:</strong> I consent to sharing an approximate
                    location with verified WinterShield coordinators and assigned responders.
                  </span>
                </label>
                {geoStatus ? <p className="text-xs text-[#36554E] pl-7">{geoStatus}</p> : null}
              </div>

              <input
                type="text"
                maxLength={160}
                value={contactInfo}
                onChange={(e) => setContactInfo(e.target.value)}
                aria-label="Optional contact detail"
                placeholder="Optional callback phone or safe contact window"
                className="ws-input-glass w-full min-h-[44px] rounded-full px-4 py-2 text-sm text-[#132A23] placeholder:text-[#556E68] focus:outline-none"
              />
            </div>

            {/* Info Banner */}
            <div className="ws-glass-info flex items-start gap-3 rounded-[20px] p-4">
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2563EB]/15 text-[#2563EB]">
                <Info className="h-4 w-4" aria-hidden="true" />
              </span>
              <p className="text-xs sm:text-sm leading-relaxed text-[#132A23]">
                Help requests are shared with verified coordinators and assigned partner
                organisations. {EMERGENCY_NON_DISPATCH_NOTICE}
              </p>
            </div>

            {submitError ? (
              <div
                role="alert"
                className="rounded-2xl border border-[#991B1B]/25 bg-[#FEF2F2]/90 px-4 py-3 text-sm font-medium text-[#991B1B]"
              >
                {submitError}
              </div>
            ) : null}

            {/* Send Request Pill CTA */}
            <motion.button
              type="submit"
              disabled={submitting}
              whileHover={submitting ? undefined : { y: -1.5, scale: 1.005 }}
              whileTap={submitting ? undefined : { scale: 0.985 }}
              transition={{ type: 'spring', stiffness: 460, damping: 28 }}
              className="ws-cta-emerald flex w-full min-h-[58px] items-center justify-between rounded-full px-6 py-3.5 text-white cursor-pointer disabled:opacity-60"
            >
              <span className="w-5" aria-hidden="true" />
              <span className="flex items-center gap-2.5 text-base sm:text-lg font-semibold">
                <Send className="h-5 w-5" aria-hidden="true" />
                <span>{submitting ? 'Sending Request…' : 'Send Request'}</span>
              </span>
              <ChevronRight className="h-5 w-5 opacity-90" aria-hidden="true" />
            </motion.button>
          </form>
        )
      ) : null}

      {/* MY REQUESTS SCREEN */}
      {currentSubview === 'my-requests' && !isLocked ? (
        <div className="space-y-5">
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Total</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#132A23]">
                {counts.total}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Open / Active</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#92400E]">
                {counts.active}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">In Progress</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0D5E4A]">
                {counts.inProgress}
              </p>
            </div>
            <div className="ws-glass-card rounded-[20px] p-4">
              <p className="text-xs font-medium text-[#435C56]">Resolved</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#0F5132]">
                {counts.resolved}
              </p>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
            <section className="ws-glass-card rounded-[24px] p-5 sm:p-6 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-[#132A23]">Your Requests</h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onRefreshRequests()}
                    disabled={loadingRequests}
                    className="ws-glass-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#132A23] cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 text-[#0D5E4A] ${loadingRequests ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Refresh</span>
                  </button>
                  {accessState.canSubmitHelpRequest ? (
                    <button
                      type="button"
                      onClick={() => setSubview('new-request')}
                      className="ws-cta-emerald inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      <span>New Request</span>
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <select
                  aria-label="Filter by verification status"
                  value={verificationFilter}
                  onChange={(e) => setVerificationFilter(e.target.value as VerificationStatus | 'ALL')}
                  className="ws-input-glass min-h-[40px] rounded-full px-3.5 py-1.5 text-xs sm:text-sm text-[#132A23]"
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
                  className="ws-input-glass min-h-[40px] rounded-full px-3.5 py-1.5 text-xs sm:text-sm text-[#132A23]"
                >
                  <option value="ALL">All Assistance States</option>
                  {AssistanceStatusSchema.options.map((opt) => (
                    <option key={opt} value={opt}>
                      {ASSISTANCE_LABELS[opt]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mt-5 divide-y divide-[#132A23]/10 border-t border-[#132A23]/10">
                {loadingRequests ? (
                  <div className="space-y-3 py-6" aria-busy="true">
                    <div className="h-5 w-2/3 rounded-lg bg-[#D8E7EF]" />
                    <div className="h-4 w-1/2 rounded-lg bg-[#E4EFF4]" />
                  </div>
                ) : filteredRequests.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm font-medium text-[#132A23]">
                      No matching help requests found
                    </p>
                    <p className="mt-1 text-sm text-[#435C56]">
                      Submit a new request whenever you need cold-weather support.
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
                          <span className="font-mono tabular-nums">
                            {formatTimestamp(req.createdAt)}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            <section className="ws-glass-card rounded-[24px] p-5 sm:p-6 lg:col-span-5">
              {!selectedRequest ? (
                <div className="py-8 text-center">
                  <Clock className="mx-auto h-6 w-6 text-[#0D5E4A]" aria-hidden="true" />
                  <p className="mt-3 text-sm font-semibold text-[#132A23]">Select a Request</p>
                  <p className="mt-1 text-sm text-[#435C56]">
                    Choose a request to inspect status and coordination history.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-lg font-semibold text-[#132A23]">
                      {CATEGORY_LABELS[selectedRequest.category]}
                    </h3>
                    <p className="mt-1 break-all font-mono text-xs tabular-nums text-[#435C56]">
                      ID: {selectedRequest.id}
                    </p>
                  </div>

                  {detailError ? (
                    <p role="alert" className="text-sm font-medium text-[#991B1B]">
                      {detailError}
                    </p>
                  ) : null}

                  <dl className="space-y-2 border-t border-[#132A23]/10 pt-3 text-sm">
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#435C56]">Verification</dt>
                      <dd
                        className={`font-semibold ${getSemanticToneClass(selectedRequest.verificationStatus)}`}
                      >
                        {VERIFICATION_LABELS[selectedRequest.verificationStatus]}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#435C56]">Assistance</dt>
                      <dd
                        className={`font-semibold ${getSemanticToneClass(selectedRequest.assistanceStatus)}`}
                      >
                        {ASSISTANCE_LABELS[selectedRequest.assistanceStatus]}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#435C56]">Approximate Area</dt>
                      <dd className="text-right text-[#132A23]">
                        {selectedRequest.approximateLocation}
                      </dd>
                    </div>
                  </dl>

                  <div className="border-t border-[#132A23]/10 pt-3">
                    <p className="text-xs font-medium text-[#435C56]">Description</p>
                    <p className="mt-1 text-sm leading-relaxed text-[#132A23]">
                      {selectedRequest.description}
                    </p>
                  </div>

                  <div className="border-t border-[#132A23]/10 pt-3">
                    <p className="text-xs font-medium text-[#435C56]">Status History</p>
                    {loadingDetail ? (
                      <p className="mt-2 text-xs text-[#435C56]">Loading history…</p>
                    ) : selectedHistory.length === 0 ? (
                      <p className="mt-2 text-xs text-[#435C56]">No history entries recorded yet.</p>
                    ) : (
                      <ol className="mt-2 space-y-2.5">
                        {selectedHistory.map((entry) => (
                          <li
                            key={entry.id}
                            className="border-b border-[#132A23]/10 pb-2 text-xs last:border-b-0"
                          >
                            <div className="flex items-center justify-between gap-2 font-medium text-[#132A23]">
                              <span>
                                {entry.track === 'VERIFICATION' ? 'Verification' : 'Assistance'}:{' '}
                                {entry.previousStatus} → {entry.newStatus}
                              </span>
                              <span className="font-mono tabular-nums text-[#435C56]">
                                {formatTimestamp(entry.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-[#435C56]">{entry.reason}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="space-y-3 border-t border-[#132A23]/10 pt-3">
                    <button
                      type="button"
                      disabled
                      className="ws-glass-btn inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-medium text-[#435C56] opacity-70 cursor-not-allowed"
                    >
                      <XCircle className="h-4 w-4" aria-hidden="true" />
                      <span>Cancel Request (Backend Contract Required)</span>
                    </button>
                    <MissingContractNotice
                      title="Resident Request Cancellation Unavailable"
                      missingContract="POST /api/v1/help-requests/:id/cancel"
                      description="The existing backend forbids residents from modifying request status directly."
                    />
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </div>
  );
}
