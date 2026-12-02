export const DEFAULT_REMOTE_RELAY_URL =
  'https://relay-production-03c9d334.up.railway.app';

export const LEGACY_REMOTE_RELAY_URLS: readonly string[] = [
  'https://relay-production-bb2f58fd.up.railway.app',
];

const LOCAL_HOST_RE =
  /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?(?:[/?#]|$)/i;

export function normalizeRelayHttpUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';

  // Reject explicit non-http(s)/ws(s) schemes (while keeping host:port like localhost:8787)
  if (
    /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(trimmed) &&
    !/^(https?|wss?):\/\//i.test(trimmed)
  ) {
    return '';
  }

  let candidate = trimmed;
  if (/^wss?:\/\//i.test(candidate)) {
    candidate = candidate
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://');
  } else if (!/^https?:\/\//i.test(candidate)) {
    const scheme = LOCAL_HOST_RE.test(candidate) ? 'http://' : 'https://';
    candidate = `${scheme}${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const cleanPath = parsed.pathname
      .replace(/\/(ws|index\.html)$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${cleanPath}`;
  } catch {
    return '';
  }
}

export function relayHttpToWsBase(raw: string): string {
  const httpBase = normalizeRelayHttpUrl(raw);
  if (!httpBase) return '';
  if (/^https:\/\//i.test(httpBase)) {
    return httpBase.replace(/^https:\/\//i, 'wss://');
  }
  if (/^http:\/\//i.test(httpBase)) {
    return httpBase.replace(/^http:\/\//i, 'ws://');
  }
  return `wss://${httpBase}`;
}

export function isLegacyRemoteRelayUrl(
  raw: string,
  legacyUrls: readonly string[] = LEGACY_REMOTE_RELAY_URLS,
): boolean {
  const normalized = normalizeRelayHttpUrl(raw).toLowerCase();
  if (!normalized) return false;
  return legacyUrls.some(
    (u) => normalizeRelayHttpUrl(u).toLowerCase() === normalized,
  );
}

/**
 * Parses a pasted NavEasy Remote web link (e.g.
 * `https://relay-production-03c9d334.up.railway.app/?id=897408236`)
 * into its normalized `relayUrl` and optional `deviceId`.
 * Returns `null` if the input does not look like a URL.
 */
export function parseRemoteWebLink(
  raw: string,
): { relayUrl: string; deviceId?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const looksLikeUrl =
    /^(https?|wss?):\/\//i.test(trimmed) ||
    /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(trimmed) ||
    LOCAL_HOST_RE.test(trimmed);
  if (!looksLikeUrl) return null;

  let candidate = trimmed;
  if (/^wss?:\/\//i.test(candidate)) {
    candidate = candidate
      .replace(/^wss:\/\//i, 'https://')
      .replace(/^ws:\/\//i, 'http://');
  } else if (!/^https?:\/\//i.test(candidate)) {
    const scheme = LOCAL_HOST_RE.test(candidate) ? 'http://' : 'https://';
    candidate = `${scheme}${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const relayUrl = normalizeRelayHttpUrl(candidate);
    if (!relayUrl) return null;

    const rawId = parsed.searchParams.get('id');
    const cleanId = rawId
      ? rawId.replace(/[^a-z0-9]/gi, '').toLowerCase()
      : '';
    return {
      relayUrl,
      ...(cleanId.length >= 6 && cleanId.length <= 20
        ? { deviceId: cleanId }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Builds the ordered list of relay URLs to try when connecting as controller:
 * always tries the requested relay first, and when the requested relay is the
 * current default relay, appends legacy default relays as transparent fallback
 * so older un-updated hosts remain reachable until they auto-update.
 */
export function buildControllerRelayCandidates(
  requestedRelayUrl: string,
  options?: {
    defaultRelayUrl?: string;
    legacyRelayUrls?: readonly string[];
  },
): string[] {
  const primary = normalizeRelayHttpUrl(requestedRelayUrl);
  if (!primary) return [];

  const defaultRelay = normalizeRelayHttpUrl(
    options?.defaultRelayUrl ?? DEFAULT_REMOTE_RELAY_URL,
  );
  const legacyList = (options?.legacyRelayUrls ?? LEGACY_REMOTE_RELAY_URLS)
    .map((u) => normalizeRelayHttpUrl(u))
    .filter(Boolean);

  const candidates = [primary];
  if (defaultRelay && primary.toLowerCase() === defaultRelay.toLowerCase()) {
    for (const legacy of legacyList) {
      if (!candidates.some((c) => c.toLowerCase() === legacy.toLowerCase())) {
        candidates.push(legacy);
      }
    }
  }
  return candidates;
}
