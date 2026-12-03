export type ParsedLinkKind = 'youtube' | 'drive' | 'web';

export interface ParsedLinkInfo {
  href: string;
  hostname: string;
  kind: ParsedLinkKind;
  labelBn: string;
  labelEn: string;
}

export function isHttpUrl(raw: string | null | undefined): boolean {
  const s = String(raw || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseLinkInfo(rawUrl: string): ParsedLinkInfo | null {
  const trimmed = String(rawUrl || '').trim();
  if (!isHttpUrl(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();

    if (host.includes('youtube.com') || host === 'youtu.be') {
      return {
        href: trimmed,
        hostname: host,
        kind: 'youtube',
        labelBn: 'YouTube দেখুন',
        labelEn: 'Watch on YouTube',
      };
    }

    if (host.includes('drive.google.com') || host.includes('docs.google.com')) {
      return {
        href: trimmed,
        hostname: host,
        kind: 'drive',
        labelBn: 'Google Drive খুলুন',
        labelEn: 'Open Google Drive',
      };
    }

    return {
      href: trimmed,
      hostname: host || 'link',
      kind: 'web',
      labelBn: `লিংক খুলুন (${host})`,
      labelEn: `Open Link (${host})`,
    };
  } catch {
    return null;
  }
}

export function extractHttpUrlsFromText(text: string | null | undefined): string[] {
  const str = String(text || '');
  if (!str) return [];
  const matches = str.match(/https?:\/\/[^\s<>"')\]]+/gi) || [];
  return Array.from(new Set(matches.filter((m) => isHttpUrl(m))));
}
