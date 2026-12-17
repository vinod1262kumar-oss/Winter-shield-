import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Database, RefreshCw, Server, XCircle } from 'lucide-react';
import {
  API_VERSION,
  type HealthData,
  type ReadinessData,
} from '../../../shared/index.ts';
import {
  fetchHealthStatus,
  fetchReadinessStatus,
  type EndpointCheckResult,
} from '../../services/statusApi.ts';
import { formatTimestamp } from '../../utils/formatters.ts';
import { StaggerReveal } from '../MotionPrimitives.tsx';

const CORE_TABLES = [
  { name: 'profiles', purpose: 'Authenticated user role and account_status anchor' },
  { name: 'organisations', purpose: 'Partner organisation registry with approval_status' },
  { name: 'emergency_help_requests', purpose: 'Resident assistance requests and dual status tracks' },
  { name: 'request_assignments', purpose: 'Approved organisation and responder assignments' },
  { name: 'request_status_history', purpose: 'Chronological verification and assistance audit trail' },
  { name: 'verification_records', purpose: 'Authorised verification outcomes and notes' },
  { name: 'audit_logs', purpose: 'Immutable security and administrative event log' },
] as const;

interface SystemStatusWorkspaceProps {
  healthResult?: EndpointCheckResult<HealthData> | null;
  readyResult?: EndpointCheckResult<ReadinessData> | null;
  loading?: boolean;
  lastCheckedAt?: string | null;
  onRefresh?: () => void;
}

export function SystemStatusWorkspace({
  healthResult: externalHealth,
  readyResult: externalReady,
  loading: externalLoading,
  lastCheckedAt: externalCheckedAt,
  onRefresh,
}: SystemStatusWorkspaceProps = {}) {
  const isControlled = externalHealth !== undefined || externalReady !== undefined || onRefresh !== undefined;

  const [internalLoading, setInternalLoading] = useState<boolean>(!isControlled);
  const [internalHealth, setInternalHealth] = useState<EndpointCheckResult<HealthData> | null>(null);
  const [internalReady, setInternalReady] = useState<EndpointCheckResult<ReadinessData> | null>(null);
  const [internalCheckedAt, setInternalCheckedAt] = useState<string | null>(null);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setInternalLoading(true);
    try {
      const [health, ready] = await Promise.all([
        fetchHealthStatus(signal),
        fetchReadinessStatus(signal),
      ]);
      setInternalHealth(health);
      setInternalReady(ready);
      setInternalCheckedAt(new Date().toISOString());
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    } finally {
      if (!signal?.aborted) {
        setInternalLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (isControlled) {
      return;
    }
    const controller = new AbortController();
    void loadStatus(controller.signal);
    return () => controller.abort();
  }, [isControlled, loadStatus]);

  const loading = isControlled ? Boolean(externalLoading) : internalLoading;
  const healthResult = isControlled ? (externalHealth ?? null) : internalHealth;
  const readyResult = isControlled ? (externalReady ?? null) : internalReady;
  const lastCheckedAt = isControlled ? (externalCheckedAt ?? null) : internalCheckedAt;

  const handleRefresh = () => {
    if (onRefresh) {
      onRefresh();
    } else {
      void loadStatus();
    }
  };

  const healthData = healthResult?.data ?? null;
  const readyData = readyResult?.data ?? null;
  const dbInfo = readyData?.database ?? null;
  const isApiHealthy = Boolean(healthResult?.ok && healthData?.status === 'ok');
  const dbState = dbInfo?.state ?? null;

  return (
    <div className="space-y-5">
      <section className="flex flex-col gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold text-white drop-shadow-xs">
            API Health &amp; Database Readiness
          </h1>
          <p className="mt-1 text-sm text-white/85">
            Live connectivity checks against <code className="font-mono">/api/v1/health</code>{' '}
            and <code className="font-mono">/api/v1/ready</code> without fabricated telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={loading}
          className="ws-glass-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 py-2 text-xs sm:text-sm font-semibold text-[#132A23] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 w-fit"
        >
          <RefreshCw
            className={`h-4 w-4 text-[#0D5E4A] ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{loading ? 'Checking…' : 'Refresh Status'}</span>
        </button>
      </section>

      <section
        aria-label="Live service and database checks"
        className="grid grid-cols-1 gap-5 md:grid-cols-2 items-stretch"
      >
        <StaggerReveal delay={0.03} className="flex">
          <article className="ws-glass-card flex w-full flex-col justify-between rounded-[24px] p-6">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
                    <Server className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-[#132A23]">API Connectivity</h2>
                    <p className="font-mono text-xs text-[#435C56]">GET /api/{API_VERSION}/health</p>
                  </div>
                </div>

                {loading && !healthResult ? (
                  <span className="text-sm font-medium text-[#435C56]">Checking…</span>
                ) : isApiHealthy ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F5132]">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Operational</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#991B1B]">
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Unavailable</span>
                  </span>
                )}
              </div>

              <div className="mt-5 border-t border-[#132A23]/10 pt-4">
                {loading && !healthResult ? (
                  <div className="space-y-2.5" aria-busy="true">
                    <div className="h-4 w-3/4 rounded-lg bg-[#D8E7EF]" />
                    <div className="h-4 w-1/2 rounded-lg bg-[#E4EFF4]" />
                  </div>
                ) : isApiHealthy && healthData ? (
                  <dl className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#435C56]">Reported status</dt>
                      <dd className="font-mono font-medium tabular-nums text-[#132A23]">
                        {healthData.status} (HTTP {healthResult?.httpStatus})
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#435C56]">Server timestamp</dt>
                      <dd className="font-mono tabular-nums text-[#132A23]">
                        {formatTimestamp(healthData.timestamp)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#435C56]">Request ID</dt>
                      <dd className="max-w-[200px] truncate font-mono text-xs tabular-nums text-[#435C56]">
                        {healthResult?.requestId ?? '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm font-medium text-[#991B1B]">
                    {healthResult?.errorMessage ?? 'Unable to verify API connectivity.'}
                  </p>
                )}
              </div>
            </div>

            <p className="mt-5 border-t border-[#132A23]/10 pt-3 text-xs text-[#435C56]">
              Verifies the Express HTTP process independently of database access.
            </p>
          </article>
        </StaggerReveal>

        <StaggerReveal delay={0.07} className="flex">
          <article className="ws-glass-card flex w-full flex-col justify-between rounded-[24px] p-6">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#D9ECF8] text-[#0D5E4A]">
                    <Database className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-[#132A23]">Database Readiness</h2>
                    <p className="font-mono text-xs text-[#435C56]">GET /api/{API_VERSION}/ready</p>
                  </div>
                </div>

                {loading && !readyResult ? (
                  <span className="text-sm font-medium text-[#435C56]">Checking…</span>
                ) : dbState === 'connected' ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F5132]">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Connected</span>
                  </span>
                ) : dbState === 'unconfigured' ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#92400E]">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <span>Not Configured</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#991B1B]">
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>Unavailable</span>
                  </span>
                )}
              </div>

              <div className="mt-5 border-t border-[#132A23]/10 pt-4">
                {loading && !readyResult ? (
                  <div className="space-y-2.5" aria-busy="true">
                    <div className="h-4 w-4/5 rounded-lg bg-[#D8E7EF]" />
                    <div className="h-4 w-3/5 rounded-lg bg-[#E4EFF4]" />
                  </div>
                ) : readyData && dbInfo ? (
                  <div className="space-y-3">
                    <dl className="space-y-2.5 text-sm">
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-[#435C56]">Readiness state</dt>
                        <dd className="font-mono font-medium tabular-nums text-[#132A23]">
                          {dbInfo.state} (HTTP {readyResult?.httpStatus})
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-[#435C56]">Configured / Reachable</dt>
                        <dd className="font-mono tabular-nums text-[#132A23]">
                          {dbInfo.configured ? 'yes' : 'no'} / {dbInfo.reachable ? 'yes' : 'no'}
                        </dd>
                      </div>
                    </dl>
                    <p className="text-sm leading-relaxed text-[#435C56]">{dbInfo.message}</p>
                  </div>
                ) : (
                  <p className="text-sm font-medium text-[#991B1B]">
                    {readyResult?.errorMessage ?? 'Unable to evaluate PostgreSQL readiness.'}
                  </p>
                )}
              </div>
            </div>

            <p className="mt-5 border-t border-[#132A23]/10 pt-3 text-xs text-[#435C56]">
              Evaluated server-side via PostgreSQL without exposing database URIs.
            </p>
          </article>
        </StaggerReveal>
      </section>

      <StaggerReveal delay={0.1}>
        <section className="ws-glass-card rounded-[24px] p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-[#132A23]">
                WinterShield Persistence Model
              </h2>
              <p className="text-sm text-[#435C56]">
                Server-side PostgreSQL tables enforced by Prisma and role-scoped API authorization.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[#435C56]">
              Last checked: {formatTimestamp(lastCheckedAt)}
            </span>
          </div>

          <div className="mt-4 divide-y divide-[#132A23]/10 border-t border-[#132A23]/10">
            {CORE_TABLES.map((table) => (
              <div
                key={table.name}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
              >
                <span className="font-mono text-sm font-semibold text-[#0D5E4A]">{table.name}</span>
                <span className="text-sm text-[#435C56]">{table.purpose}</span>
              </div>
            ))}
          </div>
        </section>
      </StaggerReveal>
    </div>
  );
}
