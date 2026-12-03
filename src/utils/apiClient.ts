import type { FirestoreStore } from '../services/firestoreStore';
import { handleClientAiRequest } from '../services/clientAi';

let activeStore: FirestoreStore | null = null;

export function setActiveFirestoreStore(store: FirestoreStore | null): void {
  activeStore = store;
}

export function getActiveFirestoreStore(): FirestoreStore | null {
  return activeStore;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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

  // Client-side Gemini AI endpoints (using locally stored API key in localStorage)
  if (pathname === '/api/ai/status' || (pathname.startsWith('/api/ai/') && !isLocalAiManagementPath(pathname))) {
    if (store) {
      await store.init().catch(() => {
        // continue with default/cached settings if init hits transient error
      });
    }
    const { status, body } = await handleClientAiRequest(pathname, init, store);
    return jsonResponse(body, status);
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
