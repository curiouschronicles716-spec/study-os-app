import { apiFetch } from './apiClient';

export async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> {
  try {
    return await apiFetch(input, init);
  } catch {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return null;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 600));
    try {
      return await apiFetch(input, init);
    } catch {
      return null;
    }
  }
}
