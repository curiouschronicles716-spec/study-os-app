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

export async function safeReadJson<T = Record<string, unknown>>(res: Response, fallback?: T): Promise<T> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    if (fallback !== undefined) return fallback;
    throw new Error(`Could not read server response (${res.status})`);
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    if (fallback !== undefined) return fallback;
    if (!res.ok) {
      throw new Error(`Server returned empty response (${res.status}). Please try again.`);
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (fallback !== undefined) return fallback;
    throw new Error(`Unexpected response from server (${res.status}). Please try again.`);
  }
}

