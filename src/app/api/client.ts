/**
 * [F3] Fetch wrapper for /api (SPEC §5, §6): bearer token from localStorage,
 * JSON helpers zod-validated at the boundary, SSE helper for /api/ai/ask.
 * A 401 dispatches AUTH_REQUIRED_EVENT on window — the shell listens and
 * routes to onboarding.
 */
import type { ZodType } from 'zod';
import { AUTH_KDF_ITERATIONS, AUTH_KDF_SALT } from '../../shared/constants';
import {
  authSessionResponseSchema,
  authStatusResponseSchema,
  bootstrapResponseSchema,
  conceptSuggestionsResponseSchema,
  recallGradeSchema,
  structureProposalSchema,
  syncResponseSchema,
} from '../../shared/schemas';
import type {
  AskRequest,
  AuthChangePasswordRequest,
  AuthLockedResponse,
  AuthLoginRequest,
  AuthSetupRequest,
  AuthStatusResponse,
  BootstrapResponse,
  ConceptsRequest,
  ConceptSuggestionsResponse,
  RecallGrade,
  RecallGradeRequest,
  StructureProposal,
  StructureRequest,
  SyncRequest,
  SyncResponse,
} from '../../shared/types';

// ─── Session storage ─────────────────────────────────────────────────────────

export const TOKEN_STORAGE_KEY = 'matmind.session';
/** Pre-password-auth storage key — cleared on sight, never read. */
const LEGACY_TOKEN_STORAGE_KEY = 'matmind.auth_token';

/**
 * Dispatched on window when any request returns 401 — its detail the token
 * that request was sent with (null for none) — and by "Log out on this
 * device", its detail `{reason: 'logout'}` (SPEC §5 "401").
 */
export const AUTH_REQUIRED_EVENT = 'matmind:auth-required';

export interface AuthRequiredDetail {
  /** The token the refused request carried (null: none). */
  token?: string | null;
  reason?: 'logout';
}

/**
 * What a sign-in event means for this page, given the token stored now:
 * - `quiet`: a logout on this device, or no token stored any more (signed out
 *   here or in another tab: a request still in flight across that logout, or
 *   a second 401 after the first cleared the store) — sign out, say nothing;
 * - `stale`: a 401 for a token another tab has since replaced — nothing to do
 *   (clearing the store would sign that tab out again);
 * - `rejected`: the stored token itself was refused (revoked on the other
 *   device) — sign out and say so.
 */
export function authRequiredOutcome(
  detail: AuthRequiredDetail | null | undefined,
  stored: string | null,
): 'quiet' | 'stale' | 'rejected' {
  if (detail?.reason === 'logout') return 'quiet';
  if (stored === null) return 'quiet';
  if (detail !== null && detail !== undefined && 'token' in detail && detail.token !== stored) {
    return 'stale';
  }
  return 'rejected';
}

/**
 * A request refused for its session (401): the api client has already
 * dispatched the sign-in event, so the shell shows the unlock screen and says
 * why — a caller's own "check your connection" toast would blame the wrong
 * thing. (For a token another tab has since replaced, the page stays signed
 * in, and the next try goes out with the new token.)
 */
export function isSignInRejection(error: unknown): boolean {
  return isApiError(error) && error.status === 401;
}

export function getStoredToken(): string | null {
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // storage unavailable — nothing to clean
  }
}

export function clearStoredToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // storage unavailable — nothing to clear
  }
}

// ─── Errors (factory + guard — no classes) ──────────────────────────────────

export interface ApiError extends Error {
  name: 'ApiError';
  status: number;
  body?: string;
}

export function makeApiError(status: number, message: string, body?: string): ApiError {
  const error = new Error(message) as ApiError;
  error.name = 'ApiError';
  error.status = status;
  if (body !== undefined) error.body = body;
  return error;
}

/**
 * Which AI failure the server named — the model declined (a refusal) or its
 * answer was cut off — or null for any other failure (each screen says its
 * own words for all three).
 */
export function aiFailureKind(error: unknown): 'refusal' | 'cut-off' | null {
  if (!isApiError(error)) return null;
  try {
    const body: unknown = JSON.parse(error.body ?? '');
    const code =
      typeof body === 'object' && body !== null && 'code' in body
        ? (body as { code: unknown }).code
        : null;
    return code === 'refusal' || code === 'cut-off' ? code : null;
  } catch {
    return null;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return (
    value instanceof Error &&
    value.name === 'ApiError' &&
    typeof (value as Partial<ApiError>).status === 'number'
  );
}

/** True for fetch-level network failures (offline, DNS, aborted socket). */
export function isNetworkError(value: unknown): boolean {
  return value instanceof TypeError;
}

// ─── Core request ────────────────────────────────────────────────────────────

interface RequestOptions {
  method?: string;
  body?: unknown;
  accept?: string;
  signal?: AbortSignal;
}

async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {
    accept: options.accept ?? 'application/json',
  };
  const token = getStoredToken();
  if (token !== null && token !== '') headers.authorization = `Bearer ${token}`;

  const init: RequestInit = { method: options.method ?? 'GET', headers };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  if (options.signal) init.signal = options.signal;

  const response = await fetch(path, init);
  if (response.status === 401) {
    if (typeof window !== 'undefined') {
      const detail: AuthRequiredDetail = { token: token !== '' ? token : null };
      window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT, { detail }));
    }
    throw makeApiError(401, 'Authentication required');
  }
  return response;
}

/** JSON request helper: fetch → status check → zod parse. */
export async function apiJson<T>(
  path: string,
  schema: ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const response = await request(path, options);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw makeApiError(
      response.status,
      `${options.method ?? 'GET'} ${path} → ${response.status}`,
      text,
    );
  }
  const json: unknown = await response.json();
  return schema.parse(json);
}

// ─── Auth (§5: in-app password) ──────────────────────────────────────────────
// login/setup/status use RAW fetch, not request(): a 401 there means "wrong
// password / bad recovery token", not "session expired" — dispatching
// AUTH_REQUIRED_EVENT from the login screen would loop the onboarding gate.

/**
 * Client-side PBKDF2-SHA256 of the password (§5): the expensive derivation
 * runs in the browser so the Worker stays within free-tier CPU; the raw
 * password never leaves the device.
 */
export async function deriveKey(password: string): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: new TextEncoder().encode(AUTH_KDF_SALT),
      iterations: AUTH_KDF_ITERATIONS,
    },
    material,
    256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Short human label for the session row, shown in future session lists. */
export function deviceLabel(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? 'Unknown';
  const touch = navigator.maxTouchPoints > 1 ? 'mobile' : 'desktop';
  return `${platform} · ${touch}`.slice(0, 80);
}

export type AuthResult =
  | { ok: true; sessionToken: string }
  | {
      ok: false;
      kind: 'wrong-password' | 'bad-token' | 'locked' | 'no-password';
      retryAfterS?: number;
    };

export async function apiAuthStatus(): Promise<AuthStatusResponse> {
  const response = await fetch('/api/auth/status', { headers: { accept: 'application/json' } });
  if (!response.ok)
    throw makeApiError(response.status, `GET /api/auth/status → ${response.status}`);
  return authStatusResponseSchema.parse(await response.json());
}

async function postAuth(path: string, body: unknown, bearer?: string): Promise<Response> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/json',
  };
  if (bearer !== undefined) headers.authorization = `Bearer ${bearer}`;
  return fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
}

export async function apiAuthLogin(derivedKey: string): Promise<AuthResult> {
  const body: AuthLoginRequest = { derivedKey, label: deviceLabel() };
  const response = await postAuth('/api/auth/login', body);
  if (response.status === 401) return { ok: false, kind: 'wrong-password' };
  if (response.status === 409) return { ok: false, kind: 'no-password' };
  if (response.status === 429) {
    const locked: unknown = await response.json().catch(() => null);
    const retryAfterS =
      typeof locked === 'object' && locked !== null && 'retryAfterS' in locked
        ? Number((locked as AuthLockedResponse).retryAfterS)
        : 60;
    return { ok: false, kind: 'locked', retryAfterS };
  }
  if (!response.ok)
    throw makeApiError(response.status, `POST /api/auth/login → ${response.status}`);
  const parsed = authSessionResponseSchema.parse(await response.json());
  return { ok: true, sessionToken: parsed.sessionToken };
}

/** Create/reset the password; bearer is the break-glass AUTH_TOKEN secret. */
export async function apiAuthSetup(recoveryToken: string, derivedKey: string): Promise<AuthResult> {
  const body: AuthSetupRequest = { derivedKey, label: deviceLabel() };
  const response = await postAuth('/api/auth/setup', body, recoveryToken);
  if (response.status === 401) return { ok: false, kind: 'bad-token' };
  if (!response.ok)
    throw makeApiError(response.status, `POST /api/auth/setup → ${response.status}`);
  const parsed = authSessionResponseSchema.parse(await response.json());
  return { ok: true, sessionToken: parsed.sessionToken };
}

/** Session-authed; resolves false when the CURRENT password was wrong (403). */
export async function apiAuthChangePassword(
  currentDerivedKey: string,
  newDerivedKey: string,
): Promise<boolean> {
  const body: AuthChangePasswordRequest = { currentDerivedKey, newDerivedKey };
  const response = await request('/api/auth/change-password', { method: 'POST', body });
  if (response.status === 403) return false;
  if (!response.ok) {
    throw makeApiError(response.status, `POST /api/auth/change-password → ${response.status}`);
  }
  return true;
}

/**
 * Ends the session of `token` (the one this device held: the caller clears
 * the store first). A raw fetch, like the login: a 401 here only means the
 * session was gone already, so it dispatches no sign-in event — the logout's
 * own quiet one follows (SettingsScreen), not a "token rejected" error.
 * Network failures still throw.
 */
export async function apiAuthLogout(token: string | null): Promise<void> {
  await postAuth('/api/auth/logout', {}, token !== null && token !== '' ? token : undefined);
}

export async function apiAuthLogoutAll(): Promise<void> {
  const response = await request('/api/auth/logout-all', { method: 'POST', body: {} });
  if (!response.ok) {
    throw makeApiError(response.status, `POST /api/auth/logout-all → ${response.status}`);
  }
}

// ─── Typed endpoints (§5) ────────────────────────────────────────────────────

export function apiSync(requestBody: SyncRequest): Promise<SyncResponse> {
  return apiJson('/api/sync', syncResponseSchema, { method: 'POST', body: requestBody });
}

export function apiBootstrap(): Promise<BootstrapResponse> {
  return apiJson('/api/sync/bootstrap', bootstrapResponseSchema);
}

/** GET /api/export → zip blob (Settings backup download). */
export async function apiExportBlob(): Promise<Blob> {
  const response = await request('/api/export', { accept: 'application/zip' });
  if (!response.ok) {
    throw makeApiError(response.status, `GET /api/export → ${response.status}`);
  }
  return response.blob();
}

// ─── AI endpoints (§6) ───────────────────────────────────────────────────────

export function apiAiStructure(
  body: StructureRequest,
  signal?: AbortSignal,
): Promise<StructureProposal> {
  return apiJson('/api/ai/structure', structureProposalSchema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
}

export function apiAiConcepts(
  body: ConceptsRequest,
  signal?: AbortSignal,
): Promise<ConceptSuggestionsResponse> {
  return apiJson('/api/ai/concepts', conceptSuggestionsResponseSchema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
}

export function apiAiRecallGrade(
  body: RecallGradeRequest,
  signal?: AbortSignal,
): Promise<RecallGrade> {
  return apiJson('/api/ai/recall-grade', recallGradeSchema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
}

// ─── SSE (§6 /api/ai/ask) ────────────────────────────────────────────────────

export interface SseHandlers {
  /** Raw `data:` payload of every event. */
  onData?: (data: string) => void;
  /** Best-effort extracted text chunks (plain text or Anthropic deltas). */
  onText?: (text: string) => void;
  signal?: AbortSignal;
}

/**
 * Extract displayable text from one SSE data payload. Handles plain-text
 * passthrough and Anthropic stream events (content_block_delta.text_delta).
 * Returns null for non-text control events.
 */
export function extractSseText(data: string): string | null {
  const trimmed = data.trimStart();
  if (!trimmed.startsWith('{')) return data;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return data;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const event = parsed as { type?: unknown; delta?: unknown; text?: unknown };
  if (typeof event.text === 'string') return event.text;
  if (event.type === 'content_block_delta' && typeof event.delta === 'object' && event.delta) {
    const delta = event.delta as { text?: unknown };
    if (typeof delta.text === 'string') return delta.text;
  }
  return null;
}

/** POST + parse a text/event-stream response, invoking handlers per event. */
export async function apiSse(
  path: string,
  body: unknown,
  handlers: SseHandlers = {},
): Promise<void> {
  const requestOptions: RequestOptions = {
    method: 'POST',
    body,
    accept: 'text/event-stream',
  };
  if (handlers.signal) requestOptions.signal = handlers.signal;
  const response = await request(path, requestOptions);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw makeApiError(response.status, `POST ${path} → ${response.status}`, text);
  }
  if (!response.body) throw makeApiError(response.status, `POST ${path} → empty body`);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchEventBlock = (block: string): void => {
    const data = block
      .split('\n')
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data === '' || data === '[DONE]') return;
    handlers.onData?.(data);
    const text = extractSseText(data);
    if (text !== null && text !== '') handlers.onText?.(text);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      dispatchEventBlock(buffer.slice(0, boundary));
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim() !== '') dispatchEventBlock(buffer);
}

/** Streaming ask (§6): SSE text passthrough from the Worker. */
export function apiAsk(body: AskRequest, handlers: SseHandlers = {}): Promise<void> {
  return apiSse('/api/ai/ask', body, handlers);
}
