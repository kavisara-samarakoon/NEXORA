import { buildApiUrl, readResponseRequestId } from "@/lib/api-client";

const AUTH_REQUEST_TIMEOUT_MS = 8000;
const AUTH_CSRF_HEADER_NAME = "X-NEXORA-CSRF";

let currentCsrfToken: string | null = null;
let csrfBootstrapPromise: Promise<string> | null = null;

export type AuthUser = {
  id: number;
  email: string;
  username: string;
  displayName: string;
};

export type AuthResponse = {
  token: string;
  tokenType: "Bearer";
  user: AuthUser;
};

export type LoginPayload = {
  emailOrUsername: string;
  password: string;
};

export type RegisterPayload = {
  email: string;
  username: string;
  displayName: string;
  password: string;
};

export type AuthError = {
  status: number | null;
  code: string;
  message: string;
  requestId: string | null;
};

type AuthRequestErrorDetails = Omit<AuthError, "requestId">;

export class AuthRequestError extends Error {
  readonly details: AuthRequestErrorDetails;
  readonly requestId: string | null;

  constructor(details: AuthRequestErrorDetails, requestId: string | null = null) {
    super(details.message);
    this.name = "AuthRequestError";
    this.details = details;
    this.requestId = requestId;
  }
}

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) return false;

  const user = value as Record<string, unknown>;
  return (
    typeof user.id === "number" &&
    Number.isInteger(user.id) &&
    user.id > 0 &&
    typeof user.email === "string" &&
    typeof user.username === "string" &&
    typeof user.displayName === "string"
  );
}

function isAuthResponse(value: unknown): value is AuthResponse {
  if (typeof value !== "object" || value === null) return false;

  const response = value as Record<string, unknown>;
  return (
    typeof response.token === "string" &&
    response.token.length > 0 &&
    response.tokenType === "Bearer" &&
    isAuthUser(response.user)
  );
}

function isCsrfTokenResponse(value: unknown): value is { csrfToken: string } {
  if (typeof value !== "object" || value === null) return false;
  const token = (value as Record<string, unknown>).csrfToken;
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token);
}

function readErrorCode(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const code = (value as Record<string, unknown>).error;
  return typeof code === "string" ? code : null;
}

function responseError(
  status: number,
  value: unknown,
  requestId: string | null,
): AuthRequestError {
  const backendCode = readErrorCode(value);

  if (status === 401) {
    const message =
      backendCode === "authentication_required"
        ? "Your session is invalid or expired. Please sign in again."
        : "Invalid email, username, or password.";
    return new AuthRequestError(
      { status, code: backendCode || "unauthorized", message },
      requestId,
    );
  }

  if (status === 403) {
    return new AuthRequestError(
      {
        status,
        code: backendCode || "csrf_failed",
        message: "The authentication request could not be verified. Please try again.",
      },
      requestId,
    );
  }

  if (status === 429) {
    return new AuthRequestError({
      status, code: backendCode || "rate_limited",
      message: "Too many attempts. Wait a moment before trying again.",
    }, requestId);
  }

  if (status === 409) {
    return new AuthRequestError(
      {
        status,
        code: backendCode || "account_conflict",
        message: "That email or username is already registered.",
      },
      requestId,
    );
  }

  if (status === 400) {
    return new AuthRequestError(
      {
        status,
        code: backendCode || "validation_failed",
        message: "Please check the submitted details and try again.",
      },
      requestId,
    );
  }

  return new AuthRequestError(
    {
      status,
      code: backendCode || "request_failed",
      message:
        status >= 500
          ? "Authentication is temporarily unavailable. Please try again shortly."
          : "The authentication request could not be completed.",
    },
    requestId,
  );
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function authRequest(
  path: string,
  init: RequestInit,
  expectedStatus?: number,
): Promise<unknown> {
  let response: Response;

  try {
    response = await fetch(buildApiUrl(path), {
      ...init,
      cache: "no-store",
      signal: init.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS)])
        : AbortSignal.timeout(AUTH_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new AuthRequestError({
      status: null,
      code: "service_unavailable",
      message: "Cannot reach the NEXORA authentication service. Check that the backend is running.",
    });
  }

  const data = await readJson(response);
  if (!response.ok) {
    throw responseError(
      response.status,
      data,
      readResponseRequestId(response),
    );
  }

  if (expectedStatus !== undefined && response.status !== expectedStatus) {
    throw new AuthRequestError({
      status: null, code: "invalid_response",
      message: "The authentication service did not confirm this operation.",
    }, readResponseRequestId(response));
  }
  return data;
}

async function fetchCsrfToken(): Promise<string> {
  const data = await authRequest("/api/auth/csrf", {
    method: "GET",
    credentials: "include",
  });

  if (!isCsrfTokenResponse(data)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "The authentication service returned an unexpected response.",
    });
  }

  currentCsrfToken = data.csrfToken;
  return data.csrfToken;
}

export function getCsrfToken(): Promise<string> {
  if (currentCsrfToken) return Promise.resolve(currentCsrfToken);

  if (!csrfBootstrapPromise) {
    csrfBootstrapPromise = fetchCsrfToken().finally(() => {
      csrfBootstrapPromise = null;
    });
  }

  return csrfBootstrapPromise;
}

async function stateChangingAuthRequest(
  path: "/api/auth/login" | "/api/auth/register" | "/api/auth/refresh" | "/api/auth/logout"
    | "/api/auth/password" | "/api/auth/sessions/revoke"
    | "/api/auth/recovery/request" | "/api/auth/recovery/confirm"
    | "/api/auth/verification/request" | "/api/auth/verification/confirm",
  init: Omit<RequestInit, "headers"> & { headers?: Record<string, string> },
  expectedStatus?: number,
): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const csrfToken = await getCsrfToken();
    try {
      return await authRequest(path, {
        ...init,
        credentials: "include",
        headers: {
          ...init.headers,
          [AUTH_CSRF_HEADER_NAME]: csrfToken,
        },
      }, expectedStatus);
    } catch (error) {
      if (attempt === 0 && normalizeAuthError(error).status === 403) {
        if (currentCsrfToken === csrfToken) {
          currentCsrfToken = null;
        }
        continue;
      }
      throw error;
    }
  }

  throw new AuthRequestError({
    status: 403,
    code: "csrf_failed",
    message: "The authentication request could not be verified. Please try again.",
  });
}

async function submitCredentials(
  path: "/api/auth/login" | "/api/auth/register",
  payload: LoginPayload | RegisterPayload,
): Promise<AuthResponse> {
  const data = await stateChangingAuthRequest(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!isAuthResponse(data)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "The authentication service returned an unexpected response.",
    });
  }

  return data;
}

export function login(payload: LoginPayload): Promise<AuthResponse> {
  return submitCredentials("/api/auth/login", payload);
}

export function register(payload: RegisterPayload): Promise<AuthResponse> {
  return submitCredentials("/api/auth/register", payload);
}

export async function refreshSession(): Promise<AuthResponse | null> {
  let data: unknown;

  try {
    data = await stateChangingAuthRequest("/api/auth/refresh", {
      method: "POST",
    });
  } catch (error) {
    if (normalizeAuthError(error).status === 401) return null;
    throw error;
  }

  if (!isAuthResponse(data)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "The authentication service returned an unexpected response.",
    });
  }

  return data;
}

export async function logoutSession(token?: string | null): Promise<void> {
  await stateChangingAuthRequest("/api/auth/logout", {
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
    method: "POST",
  });
}

export async function getCurrentUser(token: string): Promise<AuthUser> {
  const data = await authRequest("/api/auth/me", {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!isAuthUser(data)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "The authentication service returned an unexpected response.",
    });
  }

  return data;
}

export async function updateDisplayName(
  token: string,
  displayName: string,
): Promise<AuthUser> {
  const data = await authRequest("/api/auth/me", {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ displayName }),
  });

  if (!isAuthUser(data)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "The authentication service returned an unexpected response.",
    });
  }

  return data;
}

export function normalizeAuthError(error: unknown): AuthError {
  if (error instanceof AuthRequestError) {
    return { ...error.details, requestId: error.requestId };
  }

  return {
    status: null,
    code: "unknown_error",
    message: "Something went wrong while authenticating. Please try again.",
    requestId: null,
  };
}

export type SecurityEvent = {
  type: "LOGIN_SUCCESS" | "REGISTER_SUCCESS" | "REFRESH_SUCCESS" | "PASSWORD_CHANGED" | "SESSION_REVOKED" | "EMAIL_VERIFIED";
  occurredAt: string;
};

export type AccountSession = {
  sessionId: string;
  current: boolean;
  issuedAt: string;
  expiresAt: string;
};

function isAccountSession(value: unknown): value is AccountSession {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<AccountSession>;
  return typeof item.sessionId === "string"
    && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item.sessionId)
    && typeof item.current === "boolean" && typeof item.issuedAt === "string"
    && typeof item.expiresAt === "string" && Date.parse(item.expiresAt) > Date.parse(item.issuedAt);
}

export type AccountSecurity = {
  emailVerified: boolean;
  sessions: AccountSession[];
  username: string;
  activeSessions: number;
  events: SecurityEvent[];
};

function isSecurityEvent(event: unknown): event is SecurityEvent {
  if (!event || typeof event !== "object") return false;
  const { type, occurredAt } = event as Partial<SecurityEvent>;
  return (type === "LOGIN_SUCCESS" || type === "REGISTER_SUCCESS" || type === "REFRESH_SUCCESS"
    || type === "PASSWORD_CHANGED" || type === "SESSION_REVOKED" || type === "EMAIL_VERIFIED")
    && typeof occurredAt === "string" && Number.isFinite(Date.parse(occurredAt));
}

export async function getAccountSecurity(token: string, signal?: AbortSignal): Promise<AccountSecurity> {
  const data = await authRequest("/api/me/security", {
    signal,
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  }) as Partial<AccountSecurity> | null;
  if (!data || typeof data.emailVerified !== "boolean" || typeof data.username !== "string" || !data.username.trim()
      || typeof data.activeSessions !== "number" || !Number.isSafeInteger(data.activeSessions)
      || !Array.isArray(data.sessions) || data.sessions.length > 12 || data.activeSessions < data.sessions.length
      || !data.sessions.every(isAccountSession) || data.sessions.filter(s => s.current).length !== 1
      || new Set(data.sessions.map(s => s.sessionId)).size !== data.sessions.length
      || !Array.isArray(data.events) || data.events.length > 12
      || !data.events.every(isSecurityEvent)) {
    throw new AuthRequestError({
      status: null,
      code: "invalid_response",
      message: "Your security activity could not be read. Try refreshing.",
    });
  }
  return { emailVerified: data.emailVerified, username: data.username, sessions: data.sessions, activeSessions: data.activeSessions, events: data.events };
}

async function securityAction(path: "/api/auth/password" | "/api/auth/sessions/revoke",
  token: string, body: Record<string, string>) {
  await stateChangingAuthRequest(path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function revokeSession(token: string, sessionId: string) {
  return securityAction("/api/auth/sessions/revoke", token, { sessionId });
}

export function changePassword(token: string, currentPassword: string, newPassword: string) {
  return securityAction("/api/auth/password", token, { currentPassword, newPassword });
}

export type Capabilities = {
  verification: boolean;
  recovery: boolean;
  alertEmail: boolean;
  scheduledRefresh: boolean;
};

export async function getCapabilities(signal: AbortSignal): Promise<Capabilities | null> {
  const data = await authRequest("/api/auth/capabilities", { method: "GET", signal }) as Partial<Capabilities> | null;
  if (!data || typeof data.verification !== "boolean" || typeof data.recovery !== "boolean"
    || typeof data.alertEmail !== "boolean" || typeof data.scheduledRefresh !== "boolean") return null;
  return { verification: data.verification, recovery: data.recovery,
    alertEmail: data.alertEmail, scheduledRefresh: data.scheduledRefresh };
}

type Challenge =
  | { flow: "recovery"; step: "request"; body: { email: string } }
  | { flow: "recovery"; step: "confirm"; body: { code: string; newPassword: string } }
  | { flow: "verification"; step: "request"; token: string; body: null }
  | { flow: "verification"; step: "confirm"; token: string; body: { code: string } };

export async function submitChallenge(input: Challenge, signal: AbortSignal) {
  await stateChangingAuthRequest(`/api/auth/${input.flow}/${input.step}`, {
    method: "POST", signal,
    headers: {
      ...(input.flow === "verification" ? { Authorization: `Bearer ${input.token}` } : {}),
      ...(input.body ? { "Content-Type": "application/json" } : {}),
    },
    body: input.body ? JSON.stringify(input.body) : undefined,
  }, input.step === "request" ? 202 : 204);
}
