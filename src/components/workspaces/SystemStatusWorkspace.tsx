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

const CORE_TABLES = [
  { name: 'profiles', purpose: 'Authenticated user role and account_status anchor' },
  { name: 'organisations', purpose: 'Partner organisation registry with approval_status' },
  { name: 'emergency_help_requests', purpose: 'Resident assistance requests and dual status tracks' },
  { name: 'request_assignments', purpose: 'Approved organisation and responder assignments' },
  { name: 'request_status_history', purpose: 'Chronological verification and assistance audit trail' },
  { name: 'verification_records', purpose: 'Authorised verification outcomes and notes' },
  { name: 'audit_logs', purpose: 'Immutable security and administrative event log' },
] as const;

export function SystemStatusWorkspace() {
  const [loading, setLoading] = useState<boolean>(true);
  const [healthResult, setHealthResult] = useState<EndpointCheckResult<HealthData> | null>(null);
  const [readyResult, setReadyResult] = useState<EndpointCheckResult<ReadinessData> | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const [health, ready] = await Promise.all([
        fetchHealthStatus(signal),
        fetchReadinessStatus(signal),
      ]);
      setHealthResult(health);
      setReadyResult(ready);
      setLastCheckedAt(new Date().toISOString());
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadStatus(controller.signal);
    return () => controller.abort();
  }, [loadStatus]);

  const healthData = healthResult?.data ?? null;
  const readyData = readyResult?.data ?? null;
  const dbInfo = readyData?.database ?? null;
  const isApiHealthy = Boolean(healthResult?.ok && healthData?.status === 'ok');
  const dbState = dbInfo?.state ?? null;

  return (
    <div className="space-y-6">
      <section className="ws-surface rounded-2xl p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-[#17241B]">
              API Health &amp; Database Readiness
            </h1>
            <p className="mt-1 text-sm text-[#4C5B50]">
              Live connectivity checks against <code className="font-mono">/api/v1/health</code>{' '}
              and <code className="font-mono">/api/v1/ready</code> without fabricated telemetry.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="ws-glass-btn inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-[#17241B] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 text-[#24402E] ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{loading ? 'Checking…' : 'Refresh Status'}</span>
          </button>
        </div>
      </section>

      <section
        aria-label="Live service and database checks"
        className="grid grid-cols-1 gap-6 md:grid-cols-2 items-stretch"
      >
        <article className="ws-surface flex flex-col justify-between rounded-2xl p-6">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                  <Server className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-[#17241B]">API Connectivity</h2>
                  <p className="font-mono text-xs text-[#4C5B50]">GET /api/{API_VERSION}/health</p>
                </div>
              </div>

              {loading && !healthResult ? (
                <span className="text-sm font-medium text-[#4C5B50]">Checking…</span>
              ) : isApiHealthy ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B5E3A]">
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

            <div className="mt-5 border-t border-[#17241B]/10 pt-4">
              {loading && !healthResult ? (
                <div className="space-y-2.5" aria-busy="true">
                  <div className="h-4 w-3/4 rounded bg-[#EEF1EC]" />
                  <div className="h-4 w-1/2 rounded bg-[#EEF1EC]" />
                </div>
              ) : isApiHealthy && healthData ? (
                <dl className="space-y-2.5 text-sm">
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[#4C5B50]">Reported status</dt>
                    <dd className="font-mono font-medium tabular-nums text-[#17241B]">
                      {healthData.status} (HTTP {healthResult?.httpStatus})
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[#4C5B50]">Server timestamp</dt>
                    <dd className="font-mono tabular-nums text-[#17241B]">
                      {formatTimestamp(healthData.timestamp)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <dt className="text-[#4C5B50]">Request ID</dt>
                    <dd className="max-w-[200px] truncate font-mono text-xs tabular-nums text-[#4C5B50]">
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

          <p className="mt-5 border-t border-[#17241B]/10 pt-3 text-xs text-[#4C5B50]">
            Verifies the Express HTTP process independently of database access.
          </p>
        </article>

        <article className="ws-surface flex flex-col justify-between rounded-2xl p-6">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF1EC] text-[#24402E]">
                  <Database className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-[#17241B]">Database Readiness</h2>
                  <p className="font-mono text-xs text-[#4C5B50]">GET /api/{API_VERSION}/ready</p>
                </div>
              </div>

              {loading && !readyResult ? (
                <span className="text-sm font-medium text-[#4C5B50]">Checking…</span>
              ) : dbState === 'connected' ? (
                <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B5E3A]">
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

            <div className="mt-5 border-t border-[#17241B]/10 pt-4">
              {loading && !readyResult ? (
                <div className="space-y-2.5" aria-busy="true">
                  <div className="h-4 w-4/5 rounded bg-[#EEF1EC]" />
                  <div className="h-4 w-3/5 rounded bg-[#EEF1EC]" />
                </div>
              ) : readyData && dbInfo ? (
                <div className="space-y-3">
                  <dl className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#4C5B50]">Readiness state</dt>
                      <dd className="font-mono font-medium tabular-nums text-[#17241B]">
                        {dbInfo.state} (HTTP {readyResult?.httpStatus})
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-[#4C5B50]">Configured / Reachable</dt>
                      <dd className="font-mono tabular-nums text-[#17241B]">
                        {dbInfo.configured ? 'yes' : 'no'} / {dbInfo.reachable ? 'yes' : 'no'}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-sm leading-relaxed text-[#4C5B50]">{dbInfo.message}</p>
                </div>
              ) : (
                <p className="text-sm font-medium text-[#991B1B]">
                  {readyResult?.errorMessage ?? 'Unable to evaluate PostgreSQL readiness.'}
                </p>
              )}
            </div>
          </div>

          <p className="mt-5 border-t border-[#17241B]/10 pt-3 text-xs text-[#4C5B50]">
            Evaluated server-side via PostgreSQL without exposing database URIs.
          </p>
        </article>
      </section>

      <section className="ws-surface rounded-2xl p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#17241B]">
              WinterShield Persistence Model
            </h2>
            <p className="text-sm text-[#4C5B50]">
              Server-side PostgreSQL tables enforced by Prisma and role-scoped API authorization.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-[#4C5B50]">
            Last checked: {formatTimestamp(lastCheckedAt)}
          </span>
        </div>

        <div className="mt-4 divide-y divide-[#17241B]/10 border-t border-[#17241B]/10">
          {CORE_TABLES.map((table) => (
            <div
              key={table.name}
              className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
            >
              <span className="font-mono text-sm font-medium text-[#24402E]">{table.name}</span>
              <span className="text-sm text-[#4C5B50]">{table.purpose}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
