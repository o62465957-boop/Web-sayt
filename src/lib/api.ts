export interface UserProfile {
  id: number;
  username: string;
  email: string;
  fullName: string;
  roleKey: string;
  department: string;
  modules: string[];
  permissions: string[];
  sessionId: number | null;
  totpEnabled: boolean;
  quickCodeEnabled: boolean;
  require2fa: boolean;
  lockMinutes: number;
  soundEnabled: boolean;
  pushEnabled: boolean;
  telegramChatId: string | null;
}

let inMemoryAccessToken: string | null = null;
let inMemoryStepUpToken: string | null = null;
let stepUpResolver: (() => Promise<boolean>) | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setStepUpToken(token: string | null): void {
  inMemoryStepUpToken = token;
}

export function registerStepUpHandler(fn: () => Promise<boolean>): void {
  stepUpResolver = fn;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
  retryOnAuth = true,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }
  if (inMemoryStepUpToken && !headers.has('X-Step-Up-Token')) {
    headers.set('X-Step-Up-Token', inMemoryStepUpToken);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers, credentials: 'include' });

  if (res.status === 401 && retryOnAuth && !url.includes('/api/auth/refresh') && !url.includes('/api/auth/login')) {
    const refreshed = await fetch('/api/auth/refresh', {
      method: 'POST',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      credentials: 'include',
    });
    if (refreshed.ok) {
      const data = (await refreshed.json()) as { accessToken?: string };
      if (data.accessToken) setAccessToken(data.accessToken);
      return apiFetch<T>(url, init, false);
    }
  }

  if (res.status === 428 && stepUpResolver) {
    const ok = await stepUpResolver();
    if (ok) {
      return apiFetch<T>(url, init, false);
    }
  }

  if (!res.ok) {
    let body: Record<string, unknown> = {};
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      // ignore
    }
    throw new ApiError(
      String(body['error'] || `Request failed (${res.status})`),
      res.status,
      typeof body['code'] === 'string' ? body['code'] : undefined,
      body,
    );
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return undefined as T;
}
