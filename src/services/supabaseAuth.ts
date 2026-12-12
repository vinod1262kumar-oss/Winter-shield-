import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseBrowserClient,
  resolveSupabasePublicConfig,
  type SupabasePublicConfig,
} from '../config/supabase.ts';

export interface AuthSessionUser {
  id: string;
  email: string | null;
  fullName: string | null;
  avatarUrl: string | null;
  provider: string | null;
}

export interface AuthSessionState {
  status: 'loading' | 'unconfigured' | 'signed_out' | 'signed_in' | 'expired';
  accessToken: string | null;
  expiresAt: number | null;
  user: AuthSessionUser | null;
  errorMessage: string | null;
  publicConfig: SupabasePublicConfig;
}

export interface SupabaseAuthAdapter {
  getConfig(): SupabasePublicConfig;
  getSession(): Promise<{ session: Session | null; errorMessage: string | null }>;
  onAuthStateChange(
    callback: (event: AuthChangeEvent, session: Session | null) => void,
  ): () => void;
  signInWithGoogle(redirectTo: string): Promise<{ errorMessage: string | null }>;
  signOut(): Promise<{ errorMessage: string | null }>;
}

export function mapSupabaseSessionToUser(session: Session | null): AuthSessionUser | null {
  if (!session?.user) {
    return null;
  }

  const metadata = session.user.user_metadata ?? {};
  const fullName =
    typeof metadata.full_name === 'string'
      ? metadata.full_name.trim()
      : typeof metadata.name === 'string'
        ? metadata.name.trim()
        : null;

  const avatarUrl =
    typeof metadata.avatar_url === 'string' && metadata.avatar_url.startsWith('https://')
      ? metadata.avatar_url
      : null;

  const provider =
    typeof session.user.app_metadata?.provider === 'string'
      ? session.user.app_metadata.provider
      : null;

  return {
    id: session.user.id,
    email: session.user.email ?? null,
    fullName: fullName || null,
    avatarUrl,
    provider,
  };
}

export function isSessionExpired(session: Session | null, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!session) {
    return true;
  }
  if (!session.access_token) {
    return true;
  }
  if (typeof session.expires_at === 'number' && session.expires_at <= nowSeconds) {
    return true;
  }
  return false;
}

export function createSupabaseAuthAdapter(
  clientFactory: () => SupabaseClient | null = getSupabaseBrowserClient,
  configResolver: () => SupabasePublicConfig = resolveSupabasePublicConfig,
): SupabaseAuthAdapter {
  return {
    getConfig() {
      return configResolver();
    },

    async getSession() {
      const client = clientFactory();
      if (!client) {
        return { session: null, errorMessage: configResolver().configError };
      }

      const { data, error } = await client.auth.getSession();
      if (error) {
        return {
          session: null,
          errorMessage: error.message || 'Unable to restore authentication session.',
        };
      }

      if (data.session && isSessionExpired(data.session)) {
        const refreshed = await client.auth.refreshSession();
        if (refreshed.error || !refreshed.data.session || isSessionExpired(refreshed.data.session)) {
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
          return {
            session: null,
            errorMessage: 'Your previous session expired. Please sign in with Google again.',
          };
        }
        return { session: refreshed.data.session, errorMessage: null };
      }

      return { session: data.session, errorMessage: null };
    },

    onAuthStateChange(callback) {
      const client = clientFactory();
      if (!client) {
        return () => undefined;
      }

      const { data } = client.auth.onAuthStateChange((event, session) => {
        callback(event, session);
      });

      return () => {
        data.subscription.unsubscribe();
      };
    },

    async signInWithGoogle(redirectTo: string) {
      const client = clientFactory();
      if (!client) {
        return {
          errorMessage:
            configResolver().configError ??
            'Supabase Google authentication is not configured in this environment.',
        };
      }

      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
        },
      });

      if (error) {
        return {
          errorMessage:
            error.message || 'Unable to initiate Google sign-in through Supabase Auth.',
        };
      }

      return { errorMessage: null };
    },

    async signOut() {
      const client = clientFactory();
      if (!client) {
        return { errorMessage: null };
      }

      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) {
        return { errorMessage: error.message || 'Unable to complete sign out.' };
      }
      return { errorMessage: null };
    },
  };
}

export const defaultSupabaseAuthAdapter = createSupabaseAuthAdapter();
