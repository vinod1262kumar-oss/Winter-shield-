import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { EnvConfig } from '../config/env.ts';
import type { TokenVerifier, VerifiedTokenIdentity } from '../middleware/authenticate.ts';

export interface SupabaseVerifierOptions {
  jwksResolver?: JWTVerifyGetKey;
}

const JWKS_ALLOWED_ALGORITHMS = ['ES256', 'RS256'];
const HS256_ALLOWED_ALGORITHMS = ['HS256'];

export function createSupabaseTokenVerifier(
  env: EnvConfig,
  options?: SupabaseVerifierOptions,
): TokenVerifier | undefined {
  const { supabaseAuth } = env;
  if (!supabaseAuth.configured || !supabaseAuth.mode || !supabaseAuth.issuer) {
    return undefined;
  }

  if (supabaseAuth.mode === 'jwks') {
    if (!supabaseAuth.jwksUrl) {
      return undefined;
    }

    const jwks = options?.jwksResolver ?? createRemoteJWKSet(new URL(supabaseAuth.jwksUrl));
    const expectedIssuer = supabaseAuth.issuer;
    const expectedAudience = supabaseAuth.audience;

    return {
      async verifyAccessToken(token: string): Promise<VerifiedTokenIdentity | null> {
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer: expectedIssuer,
            audience: expectedAudience,
            algorithms: JWKS_ALLOWED_ALGORITHMS,
            requiredClaims: ['sub', 'exp'],
            clockTolerance: 5,
          });
          const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
          return subject ? { subject } : null;
        } catch {
          return null;
        }
      },
    };
  }

  if (supabaseAuth.mode === 'hs256') {
    if (!supabaseAuth.jwtSecret) {
      return undefined;
    }

    const secretBytes = new TextEncoder().encode(supabaseAuth.jwtSecret);
    const expectedIssuer = supabaseAuth.issuer;
    const expectedAudience = supabaseAuth.audience;

    return {
      async verifyAccessToken(token: string): Promise<VerifiedTokenIdentity | null> {
        try {
          const { payload } = await jwtVerify(token, secretBytes, {
            issuer: expectedIssuer,
            audience: expectedAudience,
            algorithms: HS256_ALLOWED_ALGORITHMS,
            requiredClaims: ['sub', 'exp'],
            clockTolerance: 5,
          });
          const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
          return subject ? { subject } : null;
        } catch {
          return null;
        }
      },
    };
  }

  return undefined;
}
