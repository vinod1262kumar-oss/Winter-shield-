import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  ReadinessResponseSchema,
  type HealthData,
  type ReadinessData,
} from '../../shared/index.ts';

export interface EndpointCheckResult<T> {
  ok: boolean;
  httpStatus: number | null;
  data: T | null;
  requestId: string | null;
  errorMessage: string | null;
}

async function fetchJsonSafely(url: string, signal?: AbortSignal): Promise<{
  status: number;
  body: unknown;
}> {
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    cache: 'no-store',
    signal,
  });

  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    body = JSON.parse(text);
  }
  return { status: response.status, body };
}

export async function fetchHealthStatus(
  signal?: AbortSignal,
): Promise<EndpointCheckResult<HealthData>> {
  try {
    const { status, body } = await fetchJsonSafely('/api/v1/health', signal);
    const parsed = HealthResponseSchema.safeParse(body);

    if (parsed.success) {
      return {
        ok: status >= 200 && status < 300,
        httpStatus: status,
        data: parsed.data.data,
        requestId: parsed.data.requestId ?? null,
        errorMessage: null,
      };
    }

    const errParsed = ApiErrorResponseSchema.safeParse(body);
    return {
      ok: false,
      httpStatus: status,
      data: null,
      requestId: errParsed.success ? (errParsed.data.requestId ?? null) : null,
      errorMessage: errParsed.success
        ? errParsed.data.error.message
        : `Unexpected response from health endpoint (HTTP ${status}).`,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      httpStatus: null,
      data: null,
      requestId: null,
      errorMessage: 'Unable to reach the WinterShield API server.',
    };
  }
}

export async function fetchReadinessStatus(
  signal?: AbortSignal,
): Promise<EndpointCheckResult<ReadinessData>> {
  try {
    const { status, body } = await fetchJsonSafely('/api/v1/ready', signal);
    const parsed = ReadinessResponseSchema.safeParse(body);

    if (parsed.success) {
      return {
        ok: parsed.data.data.status === 'ready' && status === 200,
        httpStatus: status,
        data: parsed.data.data,
        requestId: parsed.data.requestId ?? null,
        errorMessage: null,
      };
    }

    const errParsed = ApiErrorResponseSchema.safeParse(body);
    return {
      ok: false,
      httpStatus: status,
      data: null,
      requestId: errParsed.success ? (errParsed.data.requestId ?? null) : null,
      errorMessage: errParsed.success
        ? errParsed.data.error.message
        : `Unexpected response from readiness endpoint (HTTP ${status}).`,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      httpStatus: null,
      data: null,
      requestId: null,
      errorMessage: 'Unable to query database readiness from the API server.',
    };
  }
}
