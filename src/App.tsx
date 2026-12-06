import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  XCircle,
} from 'lucide-react';
import {
  API_VERSION,
  APP_NAME,
  type HealthData,
  type ReadinessData,
} from '../shared/index.ts';
import { ShieldMark } from './components/ShieldMark.tsx';
import {
  fetchHealthStatus,
  fetchReadinessStatus,
  type EndpointCheckResult,
} from './services/statusApi.ts';

function formatTimestamp(isoString: string | undefined): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const FOUNDATION_TABLES = [
  {
    name: 'profiles',
    purpose: 'User identity anchor with role and account_status enums',
  },
  {
    name: 'organisations',
    purpose: 'Coordinating partner registry with approval_status tracking',
  },
  {
    name: 'audit_logs',
    purpose: 'Immutable action log linked to actor profiles via UUID',
  },
] as const;

export default function App() {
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

  const handleRefresh = () => {
    void loadStatus();
  };

  const healthData = healthResult?.data ?? null;
  const readyData = readyResult?.data ?? null;
  const dbInfo = readyData?.database ?? null;

  const isApiHealthy = Boolean(healthResult?.ok && healthData?.status === 'ok');
  const dbState = dbInfo?.state ?? null;

  const resolvedVersion = healthData?.appVersion ?? readyData?.appVersion ?? null;

  return (
    <div className="winter-backdrop min-h-screen text-[#0B192C] flex flex-col">
      <header className="sticky top-0 z-20 border-b border-sky-900/10 bg-white/75 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <ShieldMark className="h-8 w-8 shrink-0" />
            <span className="text-lg font-semibold tracking-tight text-[#0B192C]">
              {APP_NAME}
            </span>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#0B192C] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#132947] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Checking…' : 'Refresh Status'}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <section className="frosted-panel rounded-2xl p-6 sm:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-sm font-medium text-sky-900/75">
                Foundation Build 01 · System Verification Shell
              </p>
              <h1 className="text-3xl font-semibold tracking-tight text-[#0B192C] sm:text-4xl [text-wrap:balance]">
                Offline-first winter emergency coordination
              </h1>
              <p className="text-base leading-relaxed text-slate-700">
                This minimal shell reports live connectivity from the Node.js REST API and
                verifies PostgreSQL readiness through Prisma without fabricated status data.
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-x-8 gap-y-2 border-t border-sky-900/10 pt-4 md:border-t-0 md:border-l md:pl-8 md:pt-0 shrink-0">
              <div>
                <dt className="text-xs font-medium text-slate-500">Application version</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium tabular-nums text-[#0B192C]">
                  {loading && !resolvedVersion ? 'Checking…' : (resolvedVersion ?? 'Unavailable')}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-slate-500">API namespace</dt>
                <dd className="mt-0.5 font-mono text-sm font-medium tabular-nums text-[#0B192C]">
                  /api/{healthData?.apiVersion ?? API_VERSION}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section
          aria-label="Live service and database checks"
          className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 items-stretch"
        >
          <article className="frosted-panel flex flex-col justify-between rounded-2xl p-6">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100/90 text-[#0B192C]">
                    <Server className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-[#0B192C]">API Connectivity</h2>
                    <p className="font-mono text-xs text-slate-500">GET /api/v1/health</p>
                  </div>
                </div>

                {loading && !healthResult ? (
                  <span className="text-sm font-medium text-slate-600">Checking…</span>
                ) : isApiHealthy ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>Operational</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-800">
                    <XCircle className="h-4 w-4 text-rose-700" aria-hidden="true" />
                    <span>Unavailable</span>
                  </span>
                )}
              </div>

              <div className="mt-5 border-t border-sky-900/10 pt-4">
                {loading && !healthResult ? (
                  <div className="space-y-2.5" aria-busy="true">
                    <div className="h-4 w-3/4 rounded bg-sky-900/10" />
                    <div className="h-4 w-1/2 rounded bg-sky-900/10" />
                  </div>
                ) : isApiHealthy && healthData ? (
                  <dl className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-600">Reported status</dt>
                      <dd className="font-mono font-medium text-[#0B192C]">
                        {healthData.status} (HTTP {healthResult?.httpStatus})
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-600">Server timestamp</dt>
                      <dd className="font-mono tabular-nums text-[#0B192C]">
                        {formatTimestamp(healthData.timestamp)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <dt className="text-slate-600">Request ID</dt>
                      <dd className="font-mono text-xs tabular-nums text-slate-700 truncate max-w-[200px]">
                        {healthResult?.requestId ?? '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <div className="space-y-2 text-sm text-rose-900">
                    <p className="font-medium">
                      {healthResult?.errorMessage ?? 'Unable to verify API connectivity.'}
                    </p>
                    <p className="text-slate-600">
                      Confirm the Node.js server is running on port 3000 and retry.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <p className="mt-5 border-t border-sky-900/10 pt-3 text-xs text-slate-500">
              Health checks verify the Express HTTP process only and do not assume database access.
            </p>
          </article>

          <article className="frosted-panel flex flex-col justify-between rounded-2xl p-6">
            <div>
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100/90 text-[#0B192C]">
                    <Database className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-[#0B192C]">Database Readiness</h2>
                    <p className="font-mono text-xs text-slate-500">GET /api/v1/ready</p>
                  </div>
                </div>

                {loading && !readyResult ? (
                  <span className="text-sm font-medium text-slate-600">Checking…</span>
                ) : dbState === 'connected' ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-800">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                    <span>Connected</span>
                  </span>
                ) : dbState === 'unconfigured' ? (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-700" aria-hidden="true" />
                    <span>Not Configured</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-rose-800">
                    <XCircle className="h-4 w-4 text-rose-700" aria-hidden="true" />
                    <span>Unavailable</span>
                  </span>
                )}
              </div>

              <div className="mt-5 border-t border-sky-900/10 pt-4">
                {loading && !readyResult ? (
                  <div className="space-y-2.5" aria-busy="true">
                    <div className="h-4 w-4/5 rounded bg-sky-900/10" />
                    <div className="h-4 w-3/5 rounded bg-sky-900/10" />
                  </div>
                ) : readyData && dbInfo ? (
                  <div className="space-y-3">
                    <dl className="space-y-2.5 text-sm">
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-slate-600">Readiness state</dt>
                        <dd className="font-mono font-medium text-[#0B192C]">
                          {dbInfo.state} (HTTP {readyResult?.httpStatus})
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-4">
                        <dt className="text-slate-600">Configured / Reachable</dt>
                        <dd className="font-mono tabular-nums text-[#0B192C]">
                          {dbInfo.configured ? 'yes' : 'no'} / {dbInfo.reachable ? 'yes' : 'no'}
                        </dd>
                      </div>
                    </dl>

                    <p className="text-sm leading-relaxed text-slate-700">{dbInfo.message}</p>

                    {dbInfo.state === 'unconfigured' && (
                      <p className="text-xs leading-relaxed text-slate-600">
                        PostgreSQL credentials remain strictly server-side. Configure{' '}
                        <code className="font-mono text-[#0B192C]">DATABASE_URL</code> in server
                        Secrets and run Prisma migrations to activate persistence.
                      </p>
                    )}

                    {dbInfo.state === 'unreachable' && (
                      <p className="text-xs leading-relaxed text-slate-600">
                        A server-side <code className="font-mono text-[#0B192C]">DATABASE_URL</code>{' '}
                        is present, but the PostgreSQL connectivity query failed. Verify network
                        access and database availability from the server environment.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 text-sm text-rose-900">
                    <p className="font-medium">
                      {readyResult?.errorMessage ?? 'Unable to evaluate PostgreSQL readiness.'}
                    </p>
                    <p className="text-slate-600">
                      Readiness checks require a reachable backend API process.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <p className="mt-5 border-t border-sky-900/10 pt-3 text-xs text-slate-500">
              Evaluated dynamically with a server-side PostgreSQL query; connection strings are
              never sent to the browser.
            </p>
          </article>
        </section>

        <section className="frosted-panel mt-6 rounded-2xl p-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-[#0B192C]">
                Foundational PostgreSQL Schema
              </h2>
              <p className="text-sm text-slate-600">
                Initial Prisma models prepared for migration; operational workflows will be layered
                in subsequent milestones.
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              Last checked: {formatTimestamp(lastCheckedAt ?? undefined)}
            </span>
          </div>

          <div className="mt-5 divide-y divide-sky-900/10 border-t border-sky-900/10">
            {FOUNDATION_TABLES.map((table) => (
              <div
                key={table.name}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
              >
                <span className="font-mono text-sm font-medium text-[#0B192C]">{table.name}</span>
                <span className="text-sm text-slate-600">{table.purpose}</span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
