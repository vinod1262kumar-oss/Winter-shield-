import { z } from 'zod';
import {
  ActorProfileSchema,
  AdminOrganisationSummarySchema,
  ApiErrorResponseSchema,
  AssignHelpRequestSchema,
  CreateHelpRequestSchema,
  HelpRequestViewSchema,
  RequestStatusHistoryViewSchema,
  UpdateAssistanceProgressSchema,
  VerifyHelpRequestSchema,
  createApiSuccessSchema,
  type ActorProfileView,
  type AdminOrganisationSummary,
  type AssignHelpRequestInput,
  type CreateHelpRequestInput,
  type HelpRequestView,
  type ListHelpRequestsQuery,
  type RequestStatusHistoryView,
  type UpdateAssistanceProgressInput,
  type VerifyHelpRequestInput,
} from '../../shared/schemas.ts';

export interface ApiSuccessResult<T> {
  ok: true;
  httpStatus: number;
  data: T;
  requestId: string | null;
}

export interface ApiFailureResult {
  ok: false;
  httpStatus: number | null;
  code: string;
  message: string;
  details?: unknown;
  requestId: string | null;
}

export type ApiResult<T> = ApiSuccessResult<T> | ApiFailureResult;

export type FetchImpl = typeof fetch;

const ActorProfileSuccessSchema = createApiSuccessSchema(ActorProfileSchema);
const AdminOrganisationsSuccessSchema = createApiSuccessSchema(
  z.array(AdminOrganisationSummarySchema),
);
const HelpRequestSuccessSchema = createApiSuccessSchema(HelpRequestViewSchema);
const HelpRequestListSuccessSchema = createApiSuccessSchema(z.array(HelpRequestViewSchema));
const HelpRequestHistorySuccessSchema = createApiSuccessSchema(
  z.array(RequestStatusHistoryViewSchema),
);

async function requestProtectedJson<T>(
  url: string,
  accessToken: string,
  schema: z.ZodType<{ success: true; data: T; requestId?: string }>,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: unknown;
    signal?: AbortSignal;
    fetchImpl?: FetchImpl;
  },
): Promise<ApiResult<T>> {
  const token = accessToken.trim();
  if (!token) {
    return {
      ok: false,
      httpStatus: 401,
      code: 'UNAUTHENTICATED',
      message: 'Authentication is required to access this WinterShield resource.',
      requestId: null,
    };
  }

  const doFetch = options?.fetchImpl ?? fetch;

  try {
    const response = await doFetch(url, {
      method: options?.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      cache: 'no-store',
      signal: options?.signal,
    });

    const rawText = await response.text();
    let parsedJson: unknown = null;
    if (rawText.trim().length > 0) {
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        parsedJson = null;
      }
    }

    if (response.ok) {
      const validated = schema.safeParse(parsedJson);
      if (validated.success) {
        return {
          ok: true,
          httpStatus: response.status,
          data: validated.data.data,
          requestId: validated.data.requestId ?? null,
        };
      }
      return {
        ok: false,
        httpStatus: response.status,
        code: 'INVALID_SERVER_RESPONSE',
        message: 'The WinterShield API returned an unexpected payload structure.',
        requestId: null,
      };
    }

    const errParsed = ApiErrorResponseSchema.safeParse(parsedJson);
    if (errParsed.success) {
      return {
        ok: false,
        httpStatus: response.status,
        code: errParsed.data.error.code,
        message: errParsed.data.error.message,
        details: errParsed.data.error.details,
        requestId: errParsed.data.requestId ?? null,
      };
    }

    return {
      ok: false,
      httpStatus: response.status,
      code: response.status === 401 ? 'UNAUTHENTICATED' : 'API_ERROR',
      message: `WinterShield API request failed (HTTP ${response.status}).`,
      requestId: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      httpStatus: null,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the WinterShield API server.',
      requestId: null,
    };
  }
}

export async function getMe(
  accessToken: string,
  options?: { signal?: AbortSignal; fetchImpl?: FetchImpl },
): Promise<ApiResult<ActorProfileView>> {
  return requestProtectedJson('/api/v1/me', accessToken, ActorProfileSuccessSchema, {
    method: 'GET',
    signal: options?.signal,
    fetchImpl: options?.fetchImpl,
  });
}

export async function listAdminOrganisations(
  accessToken: string,
  options?: { signal?: AbortSignal; fetchImpl?: FetchImpl },
): Promise<ApiResult<AdminOrganisationSummary[]>> {
  return requestProtectedJson(
    '/api/v1/admin/organisations',
    accessToken,
    AdminOrganisationsSuccessSchema,
    {
      method: 'GET',
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    },
  );
}

export async function listHelpRequests(
  accessToken: string,
  query?: Partial<ListHelpRequestsQuery>,
  options?: { signal?: AbortSignal; fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView[]>> {
  const params = new URLSearchParams();
  if (query?.verificationStatus) {
    params.set('verificationStatus', query.verificationStatus);
  }
  if (query?.assistanceStatus) {
    params.set('assistanceStatus', query.assistanceStatus);
  }
  if (query?.priority) {
    params.set('priority', query.priority);
  }
  if (typeof query?.limit === 'number') {
    params.set('limit', String(query.limit));
  }
  if (typeof query?.offset === 'number') {
    params.set('offset', String(query.offset));
  }

  const queryString = params.toString();
  const url = queryString ? `/api/v1/help-requests?${queryString}` : '/api/v1/help-requests';

  return requestProtectedJson(url, accessToken, HelpRequestListSuccessSchema, {
    method: 'GET',
    signal: options?.signal,
    fetchImpl: options?.fetchImpl,
  });
}

export async function createHelpRequest(
  accessToken: string,
  input: CreateHelpRequestInput,
  options?: { fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView>> {
  const parsed = CreateHelpRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Please check the help request fields.',
      details: parsed.error.issues,
      requestId: null,
    };
  }

  return requestProtectedJson('/api/v1/help-requests', accessToken, HelpRequestSuccessSchema, {
    method: 'POST',
    body: parsed.data,
    fetchImpl: options?.fetchImpl,
  });
}

export async function getHelpRequestById(
  accessToken: string,
  requestId: string,
  options?: { signal?: AbortSignal; fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView>> {
  return requestProtectedJson(
    `/api/v1/help-requests/${encodeURIComponent(requestId)}`,
    accessToken,
    HelpRequestSuccessSchema,
    {
      method: 'GET',
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    },
  );
}

export async function getHelpRequestHistory(
  accessToken: string,
  requestId: string,
  options?: { signal?: AbortSignal; fetchImpl?: FetchImpl },
): Promise<ApiResult<RequestStatusHistoryView[]>> {
  return requestProtectedJson(
    `/api/v1/help-requests/${encodeURIComponent(requestId)}/history`,
    accessToken,
    HelpRequestHistorySuccessSchema,
    {
      method: 'GET',
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    },
  );
}

export async function verifyHelpRequest(
  accessToken: string,
  requestId: string,
  input: VerifyHelpRequestInput,
  options?: { fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView>> {
  const parsed = VerifyHelpRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Please enter valid verification notes.',
      details: parsed.error.issues,
      requestId: null,
    };
  }

  return requestProtectedJson(
    `/api/v1/help-requests/${encodeURIComponent(requestId)}/verification`,
    accessToken,
    HelpRequestSuccessSchema,
    {
      method: 'POST',
      body: parsed.data,
      fetchImpl: options?.fetchImpl,
    },
  );
}

export async function assignHelpRequest(
  accessToken: string,
  requestId: string,
  input: AssignHelpRequestInput,
  options?: { fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView>> {
  const parsed = AssignHelpRequestSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Please enter a valid responder or organisation ID.',
      details: parsed.error.issues,
      requestId: null,
    };
  }

  return requestProtectedJson(
    `/api/v1/help-requests/${encodeURIComponent(requestId)}/assignments`,
    accessToken,
    HelpRequestSuccessSchema,
    {
      method: 'POST',
      body: parsed.data,
      fetchImpl: options?.fetchImpl,
    },
  );
}

export async function updateAssistanceProgress(
  accessToken: string,
  requestId: string,
  input: UpdateAssistanceProgressInput,
  options?: { fetchImpl?: FetchImpl },
): Promise<ApiResult<HelpRequestView>> {
  const parsed = UpdateAssistanceProgressSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Please provide a progress update reason.',
      details: parsed.error.issues,
      requestId: null,
    };
  }

  return requestProtectedJson(
    `/api/v1/help-requests/${encodeURIComponent(requestId)}/assistance`,
    accessToken,
    HelpRequestSuccessSchema,
    {
      method: 'PATCH',
      body: parsed.data,
      fetchImpl: options?.fetchImpl,
    },
  );
}
