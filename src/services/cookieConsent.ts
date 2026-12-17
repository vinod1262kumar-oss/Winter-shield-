import { z } from 'zod';

export type SelfSelectedRole = 'resident' | 'volunteer' | 'organisation';

export const CONSENT_COOKIE_NAME = 'ws_cookie_consent';
export const PROFILE_COOKIE_NAME = 'ws_user_prefs';

const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // 180 days
const PROFILE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export const CookieConsentPreferencesSchema = z.object({
  version: z.literal(1),
  essential: z.literal(true),
  rememberProfile: z.boolean(),
  rememberRoleSelection: z.boolean(),
  rememberWorkspaceFilters: z.boolean(),
  decidedAt: z.string(),
});

export type CookieConsentPreferences = z.infer<typeof CookieConsentPreferencesSchema>;

export const RememberedPersonProfileSchema = z.object({
  role: z.enum(['resident', 'volunteer', 'organisation']).nullable(),
  displayName: z.string().max(120),
  approximateArea: z.string().max(200),
  contactHint: z.string().max(160),
  updatedAt: z.string(),
});

export type RememberedPersonProfile = z.infer<typeof RememberedPersonProfileSchema>;

export interface CookieStoreAdapter {
  getAll(): string;
  setCookie(serialized: string): void;
  isHttps(): boolean;
}

export const browserCookieStore: CookieStoreAdapter = {
  getAll() {
    if (typeof document === 'undefined') {
      return '';
    }
    return document.cookie ?? '';
  },
  setCookie(serialized: string) {
    if (typeof document === 'undefined') {
      return;
    }
    document.cookie = serialized;
  },
  isHttps() {
    if (typeof window === 'undefined') {
      return false;
    }
    return window.location.protocol === 'https:';
  },
};

export const EMPTY_REMEMBERED_PROFILE: RememberedPersonProfile = {
  role: null,
  displayName: '',
  approximateArea: '',
  contactHint: '',
  updatedAt: '',
};

function readRawCookieValue(rawCookieHeader: string, name: string): string | null {
  if (!rawCookieHeader) {
    return null;
  }
  const pairs = rawCookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex === -1) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    if (key === name) {
      const rawValue = pair.slice(eqIndex + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function serializeCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function deleteCookie(name: string, store: CookieStoreAdapter = browserCookieStore): void {
  store.setCookie(serializeCookie(name, '', 0, store.isHttps()));
}

export function readCookieConsent(
  store: CookieStoreAdapter = browserCookieStore,
): CookieConsentPreferences | null {
  const raw = readRawCookieValue(store.getAll(), CONSENT_COOKIE_NAME);
  if (!raw) {
    return null;
  }
  try {
    const parsedJson = JSON.parse(raw);
    const validated = CookieConsentPreferencesSchema.safeParse(parsedJson);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export function writeCookieConsent(
  prefs: Omit<CookieConsentPreferences, 'version' | 'essential' | 'decidedAt'>,
  store: CookieStoreAdapter = browserCookieStore,
): CookieConsentPreferences {
  const record: CookieConsentPreferences = {
    version: 1,
    essential: true,
    rememberProfile: prefs.rememberProfile,
    rememberRoleSelection: prefs.rememberRoleSelection,
    rememberWorkspaceFilters: prefs.rememberWorkspaceFilters,
    decidedAt: new Date().toISOString(),
  };

  store.setCookie(
    serializeCookie(
      CONSENT_COOKIE_NAME,
      JSON.stringify(record),
      CONSENT_MAX_AGE_SECONDS,
      store.isHttps(),
    ),
  );

  // Immediately delete remembered personal data cookie if both profile & role recall are disabled
  if (!record.rememberProfile && !record.rememberRoleSelection) {
    deleteCookie(PROFILE_COOKIE_NAME, store);
  } else {
    // Re-sync existing profile cookie according to granular consent flags
    const existing = readRememberedProfile(store);
    if (existing) {
      writeRememberedProfile(existing, record, store);
    }
  }

  return record;
}

export function readRememberedProfile(
  store: CookieStoreAdapter = browserCookieStore,
): RememberedPersonProfile | null {
  const consent = readCookieConsent(store);
  if (!consent || (!consent.rememberProfile && !consent.rememberRoleSelection)) {
    return null;
  }

  const raw = readRawCookieValue(store.getAll(), PROFILE_COOKIE_NAME);
  if (!raw) {
    return null;
  }

  try {
    const parsedJson = JSON.parse(raw);
    const validated = RememberedPersonProfileSchema.safeParse(parsedJson);
    if (!validated.success) {
      return null;
    }
    return {
      role: consent.rememberRoleSelection ? validated.data.role : null,
      displayName: consent.rememberProfile ? validated.data.displayName : '',
      approximateArea: consent.rememberProfile ? validated.data.approximateArea : '',
      contactHint: consent.rememberProfile ? validated.data.contactHint : '',
      updatedAt: validated.data.updatedAt,
    };
  } catch {
    return null;
  }
}

export function writeRememberedProfile(
  profile: Partial<RememberedPersonProfile>,
  consent: CookieConsentPreferences | null,
  store: CookieStoreAdapter = browserCookieStore,
): RememberedPersonProfile | null {
  if (!consent || (!consent.rememberProfile && !consent.rememberRoleSelection)) {
    deleteCookie(PROFILE_COOKIE_NAME, store);
    return null;
  }

  const sanitized: RememberedPersonProfile = {
    role: consent.rememberRoleSelection ? (profile.role ?? null) : null,
    displayName: consent.rememberProfile ? (profile.displayName ?? '').trim().slice(0, 120) : '',
    approximateArea: consent.rememberProfile
      ? (profile.approximateArea ?? '').trim().slice(0, 200)
      : '',
    contactHint: consent.rememberProfile ? (profile.contactHint ?? '').trim().slice(0, 160) : '',
    updatedAt: new Date().toISOString(),
  };

  store.setCookie(
    serializeCookie(
      PROFILE_COOKIE_NAME,
      JSON.stringify(sanitized),
      PROFILE_MAX_AGE_SECONDS,
      store.isHttps(),
    ),
  );

  return sanitized;
}

export function clearRememberedProfileCookie(
  store: CookieStoreAdapter = browserCookieStore,
): void {
  deleteCookie(PROFILE_COOKIE_NAME, store);
}

export function resetAllCookieConsent(
  store: CookieStoreAdapter = browserCookieStore,
): void {
  deleteCookie(CONSENT_COOKIE_NAME, store);
  deleteCookie(PROFILE_COOKIE_NAME, store);
}
