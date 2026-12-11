import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (typeof window !== 'undefined') {
  throw new Error('src/lib/magmaClient.ts hanya boleh dijalankan di server.');
}

const DEFAULT_BASE_URL = 'https://vsi.esdm.go.id/data';
const DEFAULT_TIMEOUT_MS = 9000;
const TOKEN_EXPIRY_BUFFER_MS = 15 * 60 * 1000;
/** Batas resmi API MAGMA: maksimal 1 permintaan login per jam (kita kunci di 65 menit). */
const LOGIN_COOLDOWN_MS = 65 * 60 * 1000;
const TOKEN_CACHE_FILE = path.join(os.tmpdir(), 'sigap-magma-token-cache.json');

interface PersistedTokenState {
  token: string;
  expiresAtMs: number;
  lastLoginAttemptMs: number;
}

interface StakeholderLoginResponse {
  token?: unknown;
  type?: unknown;
  days_remaining?: unknown;
  expired_at?: unknown;
}

let memoryState: PersistedTokenState | null = null;
let inflightLogin: Promise<string> | null = null;

function getMagmaConfig(): {
  baseUrl: string;
  appId: string | null;
  secretKey: string | null;
  staticBearerToken: string | null;
} {
  const baseUrl = (process.env.MAGMA_API_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const appId = process.env.MAGMA_APP_ID?.trim() || null;
  const secretKey = process.env.MAGMA_SECRET_KEY?.trim() || null;
  const staticBearerToken = process.env.MAGMA_BEARER_TOKEN?.trim() || null;
  return { baseUrl, appId, secretKey, staticBearerToken };
}

export function hasMagmaCredentials(): boolean {
  const { appId, secretKey, staticBearerToken } = getMagmaConfig();
  return Boolean(staticBearerToken || (appId && secretKey));
}

function readTokenState(): PersistedTokenState | null {
  if (memoryState) return memoryState;
  try {
    if (!fs.existsSync(TOKEN_CACHE_FILE)) return null;
    const raw = fs.readFileSync(TOKEN_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedTokenState>;
    if (
      typeof parsed.token === 'string' &&
      parsed.token.trim() !== '' &&
      typeof parsed.expiresAtMs === 'number' &&
      typeof parsed.lastLoginAttemptMs === 'number'
    ) {
      memoryState = {
        token: parsed.token.trim(),
        expiresAtMs: parsed.expiresAtMs,
        lastLoginAttemptMs: parsed.lastLoginAttemptMs,
      };
      return memoryState;
    }
  } catch {
    // Abaikan jika filesystem tidak tersedia; lanjutkan dengan state memori
  }
  return null;
}

function writeTokenState(next: PersistedTokenState): void {
  memoryState = next;
  try {
    fs.writeFileSync(TOKEN_CACHE_FILE, JSON.stringify(next), { mode: 0o600 });
  } catch {
    // Abaikan jika filesystem read-only
  }
}

function parseExpiryMs(payload: StakeholderLoginResponse): number {
  if (typeof payload.expired_at === 'string' && payload.expired_at.trim() !== '') {
    const normalized = payload.expired_at.trim().replace(' ', 'T');
    const withOffset = /[zZ]|[+-]\d{2}:?\d{2}$/.test(normalized)
      ? normalized
      : `${normalized}+07:00`;
    const parsed = Date.parse(withOffset);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (typeof payload.days_remaining === 'number' && Number.isFinite(payload.days_remaining)) {
    return Date.now() + Math.max(1, payload.days_remaining) * 24 * 60 * 60 * 1000;
  }
  return Date.now() + 12 * 60 * 60 * 1000;
}

function safeEndpointLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return 'MAGMA upstream';
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Timeout (${timeoutMs}ms) saat mengakses ${safeEndpointLabel(url)}`);
    }
    throw new Error(`Gagal terhubung ke ${safeEndpointLabel(url)}`);
  } finally {
    clearTimeout(timer);
  }
}

async function requestNewToken(): Promise<string> {
  const { baseUrl, appId, secretKey, staticBearerToken } = getMagmaConfig();
  if (staticBearerToken) {
    return staticBearerToken;
  }
  if (!appId || !secretKey) {
    throw new Error('Kredensial MAGMA belum terkonfigurasi di environment server.');
  }

  const existing = readTokenState();
  const now = Date.now();
  if (existing && now - existing.lastLoginAttemptMs < LOGIN_COOLDOWN_MS) {
    if (existing.token && now < existing.expiresAtMs - TOKEN_EXPIRY_BUFFER_MS) {
      return existing.token;
    }
    throw new Error(
      'Batas keamanan login MAGMA (maksimal 1 permintaan per jam) aktif. Menunggu cooldown.',
    );
  }

  const loginUrl = new URL(`${baseUrl}/api/login/stakeholder`);
  loginUrl.searchParams.set('app_id', appId);
  loginUrl.searchParams.set('secret_key', secretKey);

  // Catat timestamp percobaan sebelum panggilan agar tidak pernah melebihi 1x/jam
  writeTokenState({
    token: existing?.token ?? '',
    expiresAtMs: existing?.expiresAtMs ?? 0,
    lastLoginAttemptMs: now,
  });

  const response = await fetchWithTimeout(
    loginUrl.toString(),
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SIGAP-MAGMA-Hackathon/1.0',
      },
      cache: 'no-store',
    },
    DEFAULT_TIMEOUT_MS,
  );

  if (!response.ok) {
    throw new Error(`Autentikasi MAGMA gagal (HTTP ${response.status})`);
  }

  const data = (await response.json()) as StakeholderLoginResponse;
  if (typeof data.token !== 'string' || data.token.trim() === '') {
    throw new Error('Respons autentikasi MAGMA tidak menyertakan token valid.');
  }

  const token = data.token.trim();
  writeTokenState({
    token,
    expiresAtMs: parseExpiryMs(data),
    lastLoginAttemptMs: now,
  });
  return token;
}

export async function getMagmaBearerToken(forceRefresh = false): Promise<string> {
  const { staticBearerToken } = getMagmaConfig();
  if (staticBearerToken) {
    return staticBearerToken;
  }

  const state = readTokenState();
  if (
    !forceRefresh &&
    state &&
    state.token !== '' &&
    Date.now() < state.expiresAtMs - TOKEN_EXPIRY_BUFFER_MS
  ) {
    return state.token;
  }

  if (!inflightLogin) {
    inflightLogin = requestNewToken().finally(() => {
      inflightLogin = null;
    });
  }

  return inflightLogin;
}

function buildApiUrl(
  pathName: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const { baseUrl } = getMagmaConfig();
  const normalizedPath = pathName.startsWith('/') ? pathName : `/${pathName}`;
  const url = new URL(`${baseUrl}${normalizedPath}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && String(value) !== '') {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
}

export interface MagmaRequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  timeoutMs?: number;
  revalidateSeconds?: number;
}

/**
 * Request ke endpoint publik PVMBG (/api/public/...) tanpa Bearer token.
 */
export async function magmaFetchPublic<T>(
  pathName: string,
  options: MagmaRequestOptions = {},
): Promise<T> {
  const url = buildApiUrl(pathName, options.query);
  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SIGAP-MAGMA-Hackathon/1.0',
      },
      ...(options.revalidateSeconds !== undefined
        ? { next: { revalidate: options.revalidateSeconds } }
        : {}),
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} dari ${safeEndpointLabel(url)}`);
  }

  return (await response.json()) as T;
}

/**
 * Request terautentikasi ke endpoint stakeholder PVMBG (/api/v2/...)
 * mematuhi batas 1x login/jam dan cooldown WAF.
 */
export async function magmaFetchAuth<T>(
  pathName: string,
  options: MagmaRequestOptions = {},
): Promise<T> {
  const url = buildApiUrl(pathName, options.query);
  let token = await getMagmaBearerToken(false);

  const execute = (bearer: string) =>
    fetchWithTimeout(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${bearer}`,
          'User-Agent': 'SIGAP-MAGMA-Hackathon/1.0',
        },
        ...(options.revalidateSeconds !== undefined
          ? { next: { revalidate: options.revalidateSeconds } }
          : {}),
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    );

  let response = await execute(token);

  if (response.status === 401 || response.status === 403) {
    token = await getMagmaBearerToken(true);
    response = await execute(token);
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} dari ${safeEndpointLabel(url)}`);
  }

  return (await response.json()) as T;
}
