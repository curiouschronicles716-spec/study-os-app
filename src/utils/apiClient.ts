import { isNativeAndroid } from '../native/studyOsNative';
import type { FirestoreStore } from '../services/firestoreStore';

let activeStore: FirestoreStore | null = null;

export function setActiveFirestoreStore(store: FirestoreStore | null): void {
  activeStore = store;
}

export function getActiveFirestoreStore(): FirestoreStore | null {
  return activeStore;
}

const API_BASE_OVERRIDE_KEY = 'studyos_api_base_url';

export function getConfiguredApiBaseUrl(): string {
  try {
    const saved = localStorage.getItem(API_BASE_OVERRIDE_KEY) || '';
    if (saved.trim()) return saved.trim().replace(/\/$/, '');
  } catch {
    // ignore storage access errors
  }
  const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '';
  return String(raw).trim().replace(/\/$/, '');
}

export function setConfiguredApiBaseUrl(url: string): string {
  const cleaned = url.trim().replace(/\/$/, '');
  try {
    if (cleaned) {
      localStorage.setItem(API_BASE_OVERRIDE_KEY, cleaned);
    } else {
      localStorage.removeItem(API_BASE_OVERRIDE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return cleaned;
}

function getApiBaseUrl(): string {
  return getConfiguredApiBaseUrl();
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchServerJson(
  url: string,
  init?: RequestInit,
  maxRetries = 3
): Promise<{ status: number; ok: boolean; data: Record<string, unknown> | null; networkError?: string }> {
  let lastErrMsg = 'Server warming up or unreachable';
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const remote = await fetch(url, init);
      const rawText = await remote.text().catch(() => '');
      const trimmed = rawText.trim();
      let parsed: Record<string, unknown> | null = null;
      if (trimmed) {
        try {
          const obj = JSON.parse(trimmed);
          if (obj && typeof obj === 'object') {
            parsed = obj as Record<string, unknown>;
          }
        } catch {
          parsed = null;
        }
      }

      if (parsed) {
        return { status: remote.status, ok: remote.ok, data: parsed };
      }

      // Handle non-JSON responses (HTML warmup page, static 404 page, or 502/503 proxy page)
      const isHtml = /^<!doctype|<html/i.test(trimmed);
      if (remote.status === 404) {
        lastErrMsg = isNativeAndroid()
          ? 'Configured AI backend server URL returned 404. Verify your Study OS server URL in Settings.'
          : 'AI server endpoint not found (404). Open from the active Dev Preview (not static Shared Preview) or restart the server.';
        return {
          status: 404,
          ok: false,
          data: null,
          networkError: lastErrMsg,
        };
      }

      lastErrMsg = isHtml
        ? 'AI server is starting up. Please try again in a few seconds.'
        : `AI server returned non-JSON response (${remote.status}).`;

      if (attempt < maxRetries) {
        await sleep(700 * (attempt + 1));
        continue;
      }

      return {
        status: remote.status >= 400 ? remote.status : 503,
        ok: false,
        data: null,
        networkError: lastErrMsg,
      };
    } catch (err) {
      lastErrMsg = (err as Error)?.message || 'Network connection failed';
      if (attempt < maxRetries) {
        await sleep(700 * (attempt + 1));
        continue;
      }
    }
  }
  return { status: 503, ok: false, data: null, networkError: lastErrMsg };
}

const LOCAL_AI_ROUTES = new Set(['/api/ai/conversations', '/api/ai/apply-audit-action']);

function isLocalAiManagementPath(pathname: string): boolean {
  if (LOCAL_AI_ROUTES.has(pathname)) return true;
  return /^\/api\/ai\/conversations\/\d+(\/messages)?$/.test(pathname);
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

  if (!urlStr.startsWith('/api/') && !urlStr.startsWith('/api?')) {
    return fetch(input, init);
  }

  const parsed = new URL(urlStr, 'https://studyos.local');
  const pathname = parsed.pathname;
  const store = activeStore;

  // Handle client-side file/photo upload via canvas compression so APK works offline & writes safely to Firestore
  if (pathname === '/api/upload' && (init?.method || 'GET').toUpperCase() === 'POST' && init?.body instanceof FormData) {
    if (!store) return jsonResponse({ error: 'Not authenticated' }, 401);
    try {
      const result = await store.handleUpload(init.body);
      return jsonResponse(result, 200);
    } catch (err) {
      return jsonResponse({ error: (err as Error).message }, 400);
    }
  }

  // Server-side AI status endpoint
  if (pathname === '/api/ai/status') {
    const s = store?.getSettingsDto();
    const baseUrl = getApiBaseUrl();
    if (isNativeAndroid() && !baseUrl) {
      return jsonResponse({
        keyConfigured: false,
        serverReachable: false,
        source: 'server',
        model: s?.ai_model || 'gemini-4-hydrogen',
        dailyLimit: s?.ai_daily_limit || 60,
        usedToday: 0,
        logs: [],
        error: 'Android APK থেকে সার্ভার-সাইড AI চালাতে Settings -> AI Configuration-এ Server URL দিন অথবা VITE_API_BASE_URL দিয়ে বিল্ড করুন।',
      });
    }

    let keyConfigured = false;
    let serverReachable = false;
    let serverUsed = 0;
    let serverLogs: unknown[] = [];
    let statusError: string | undefined;

    const remote = await fetchServerJson(`${baseUrl}/api/ai/status`, undefined, 2);
    if (remote.ok && remote.data && 'keyConfigured' in remote.data) {
      serverReachable = true;
      keyConfigured = Boolean(remote.data.keyConfigured);
      serverUsed = Number(remote.data.usedToday || 0);
      serverLogs = Array.isArray(remote.data.logs) ? remote.data.logs : [];
    } else {
      serverReachable = false;
      keyConfigured = false;
      statusError =
        String(remote.data?.error || remote.networkError || 'Unable to reach AI server.');
    }

    return jsonResponse({
      keyConfigured,
      serverReachable,
      source: 'server',
      model: s?.ai_model || 'gemini-4-hydrogen',
      dailyLimit: s?.ai_daily_limit || 60,
      usedToday: serverUsed,
      logs: serverLogs,
      ...(statusError ? { error: statusError } : {}),
    });
  }

  // All Gemini AI endpoints run exclusively on the server
  if (pathname.startsWith('/api/ai/') && !isLocalAiManagementPath(pathname)) {
    const baseUrl = getApiBaseUrl();
    if (isNativeAndroid() && !baseUrl) {
      return jsonResponse(
        {
          error:
            'Android APK থেকে সার্ভার-সাইড AI ব্যবহার করতে Settings -> AI Configuration-এ Study OS Server URL সেট করুন অথবা VITE_API_BASE_URL দিয়ে APK বিল্ড করুন।',
        },
        503
      );
    }

    let parsedReqBody: Record<string, unknown> = {};
    let formData: FormData | undefined;
    let clientSettings: Record<string, unknown> | undefined;

    if (store) {
      await store.init();
      clientSettings = store.getAiClientSettings();
    }

    if (init?.body instanceof FormData) {
      formData = init.body;
      if (clientSettings) {
        formData.set('clientSettings', JSON.stringify(clientSettings));
      }
    } else if (typeof init?.body === 'string' && init.body.trim()) {
      try {
        parsedReqBody = JSON.parse(init.body) as Record<string, unknown>;
      } catch {
        parsedReqBody = {};
      }
    }

    if (store && !formData) {
      const ctxPayload = store.buildAiContextForEndpoint(pathname, parsedReqBody);
      parsedReqBody = {
        ...parsedReqBody,
        clientSettings,
        ...(ctxPayload.clientContext ? { clientContext: ctxPayload.clientContext } : {}),
        ...(ctxPayload.history ? { history: ctxPayload.history } : {}),
      };
    } else if (clientSettings && !formData) {
      parsedReqBody = { ...parsedReqBody, clientSettings };
    }

    const targetUrl = `${baseUrl}${urlStr}`;
    const nextInit: RequestInit = formData
      ? { ...init, body: formData }
      : {
          ...init,
          headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
          body: JSON.stringify(parsedReqBody),
        };

    const result = await fetchServerJson(targetUrl, nextInit, 2);
    if (!result.data) {
      return jsonResponse(
        {
          error:
            result.networkError ||
            `AI service temporarily unavailable (${result.status}). Please try again.`,
        },
        result.status >= 400 ? result.status : 502
      );
    }

    if (result.ok && store) {
      try {
        await store.persistAiResult(pathname, parsedReqBody, result.data);
      } catch {
        // ignore persistence error
      }
    }
    return jsonResponse(result.data, result.status);
  }

  // All regular Study OS data endpoints -> FirestoreStore
  if (!store) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  try {
    const { status, body } = await store.routeApiRequest(urlStr, init);
    return jsonResponse(body, status);
  } catch (err) {
    return jsonResponse({ error: (err as Error).message || 'Firestore operation failed' }, 500);
  }
}
