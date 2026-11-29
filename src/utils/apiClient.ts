import { isNativeAndroid } from '../native/studyOsNative';
import { getLocalAiUsageStats, getStoredGeminiApiKey, runClientAiEndpoint } from '../services/clientAi';
import type { FirestoreStore } from '../services/firestoreStore';

let activeStore: FirestoreStore | null = null;

export function setActiveFirestoreStore(store: FirestoreStore | null): void {
  activeStore = store;
}

export function getActiveFirestoreStore(): FirestoreStore | null {
  return activeStore;
}

function getApiBaseUrl(): string {
  const raw = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '';
  return String(raw).trim().replace(/\/$/, '');
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const LOCAL_AI_ROUTES = new Set(['/api/ai/status', '/api/ai/conversations', '/api/ai/apply-audit-action']);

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

  // Handle AI status using local key first, falling back to optional server status if available
  if (pathname === '/api/ai/status') {
    const s = store?.getSettingsDto();
    const localKey = getStoredGeminiApiKey();
    const localStats = getLocalAiUsageStats();

    if (localKey) {
      return jsonResponse({
        keyConfigured: true,
        source: 'local',
        model: s?.ai_model || 'gemini-4-hydrogen',
        dailyLimit: s?.ai_daily_limit || 60,
        usedToday: localStats.usedToday,
        logs: localStats.logs,
      });
    }

    const baseUrl = getApiBaseUrl();
    let keyConfigured = false;
    let serverUsed = 0;
    let serverLogs: unknown[] = [];
    if (!isNativeAndroid() || baseUrl) {
      try {
        const remote = await fetch(`${baseUrl}/api/ai/status`);
        if (remote.ok) {
          const d = await remote.json();
          keyConfigured = Boolean(d.keyConfigured);
          serverUsed = Number(d.usedToday || 0);
          serverLogs = Array.isArray(d.logs) ? d.logs : [];
        }
      } catch {
        keyConfigured = false;
      }
    }
    return jsonResponse({
      keyConfigured,
      source: keyConfigured ? 'server' : 'none',
      model: s?.ai_model || 'gemini-4-hydrogen',
      dailyLimit: s?.ai_daily_limit || 60,
      usedToday: serverUsed || localStats.usedToday,
      logs: serverLogs.length > 0 ? serverLogs : localStats.logs,
    });
  }

  // Gemini AI endpoints: execute directly client-side if GEMINI_API_KEY is saved in localStorage (or if running standalone on Android without a remote VITE_API_BASE_URL)
  if (pathname.startsWith('/api/ai/') && !isLocalAiManagementPath(pathname)) {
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

    const localKey = getStoredGeminiApiKey();
    const baseUrl = getApiBaseUrl();
    const shouldUseClientDirect = Boolean(localKey) || (isNativeAndroid() && !baseUrl);

    if (shouldUseClientDirect) {
      const result = await runClientAiEndpoint(pathname, parsedReqBody, formData);
      const res = jsonResponse(result.body, result.status);
      if (res.ok && store) {
        try {
          await store.persistAiResult(pathname, parsedReqBody, result.body as Record<string, unknown>);
        } catch {
          // ignore persistence error
        }
      }
      return res;
    }

    // Fallback to Express backend if running on web/with VITE_API_BASE_URL and no local key is set
    const targetUrl = `${baseUrl}${urlStr}`;
    const nextInit: RequestInit = formData
      ? { ...init, body: formData }
      : {
          ...init,
          headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
          body: JSON.stringify(parsedReqBody),
        };

    const res = await fetch(targetUrl, nextInit);
    if (res.ok && store) {
      const cloned = res.clone();
      try {
        const data = await cloned.json();
        await store.persistAiResult(pathname, parsedReqBody, data);
      } catch {
        // ignore persistence error on non-JSON
      }
    }
    return res;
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
