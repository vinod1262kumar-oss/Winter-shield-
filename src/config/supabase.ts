import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabasePublicConfig {
  configured: boolean;
  url: string | null;
  anonKeyPresent: boolean;
  missingFields: string[];
  configError: string | null;
}

function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveSupabasePublicConfig(
  rawUrl: string | undefined = import.meta.env?.VITE_SUPABASE_URL,
  rawAnonKey: string | undefined = import.meta.env?.VITE_SUPABASE_ANON_KEY,
): SupabasePublicConfig {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const anonKey = typeof rawAnonKey === 'string' ? rawAnonKey.trim() : '';

  const missingFields: string[] = [];
  if (!url) {
    missingFields.push('VITE_SUPABASE_URL');
  }
  if (!anonKey) {
    missingFields.push('VITE_SUPABASE_ANON_KEY');
  }

  if (missingFields.length > 0) {
    return {
      configured: false,
      url: url || null,
      anonKeyPresent: Boolean(anonKey),
      missingFields,
      configError: `Frontend authentication requires public environment configuration (${missingFields.join(', ')}).`,
    };
  }

  if (!isValidHttpUrl(url)) {
    return {
      configured: false,
      url: null,
      anonKeyPresent: true,
      missingFields: [],
      configError: 'VITE_SUPABASE_URL must be a valid HTTP or HTTPS Supabase project URL.',
    };
  }

  return {
    configured: true,
    url,
    anonKeyPresent: true,
    missingFields: [],
    configError: null,
  };
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseBrowserClient(): SupabaseClient | null {
  if (cachedClient) {
    return cachedClient;
  }

  const config = resolveSupabasePublicConfig();
  const anonKey =
    typeof import.meta.env?.VITE_SUPABASE_ANON_KEY === 'string'
      ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
      : '';

  if (!config.configured || !config.url || !anonKey) {
    return null;
  }

  cachedClient = createClient(config.url, anonKey, {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  });

  return cachedClient;
}
