import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { attachApiErrorHandler, createApp } from '../server/app.ts';
import { parseEnv } from '../server/config/env.ts';
import { createSupabaseTokenVerifier } from '../server/services/authVerifier.ts';
import type { DatabaseService } from '../server/services/database.ts';
import type { AccountStatus, OrganisationApprovalStatus, ProfileRole } from '../shared/schemas.ts';

async function startLocalJwksServer(jwksPayload: { keys: unknown[] }): Promise<{
  jwksUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer((req, res) => {
    if (req.url === '/auth/v1/.well-known/jwks.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jwksPayload));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  return {
    jwksUrl: `http://127.0.0.1:${addr.port}/auth/v1/.well-known/jwks.json`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('createSupabaseTokenVerifier returns undefined when Supabase Auth is not configured', () => {
  const env = parseEnv({ NODE_ENV: 'test' });
  const verifier = createSupabaseTokenVerifier(env);
  assert.equal(verifier, undefined);
});

test('JWKS verifier validates ES256 and RS256 signatures, issuer, audience, exp, nbf, sub, and rejects HS256 algorithm confusion', async () => {
  const esPair = await generateKeyPair('ES256');
  const rsPair = await generateKeyPair('RS256');
  const esJwk = { ...(await exportJWK(esPair.publicKey)), kid: 'es-key-1', alg: 'ES256', use: 'sig' };
  const rsJwk = { ...(await exportJWK(rsPair.publicKey)), kid: 'rs-key-1', alg: 'RS256', use: 'sig' };

  const jwksServer = await startLocalJwksServer({ keys: [esJwk, rsJwk] });

  try {
    const issuer = 'https://wintershield-auth.example.supabase.co/auth/v1';
    const audience = 'authenticated';
    const env = parseEnv({
      NODE_ENV: 'test',
      SUPABASE_AUTH_MODE: 'jwks',
      SUPABASE_AUTH_ISSUER: issuer,
      SUPABASE_JWKS_URL: jwksServer.jwksUrl,
      SUPABASE_JWT_AUDIENCE: audience,
    });

    const verifier = createSupabaseTokenVerifier(env);
    assert.ok(verifier);

    const validEsToken = await new SignJWT({ role: 'PLATFORM_ADMIN' })
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-es-123')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(esPair.privateKey);

    assert.deepEqual(await verifier.verifyAccessToken(validEsToken), { subject: 'user-es-123' });

    const validRsToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256', kid: 'rs-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-rs-456')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(rsPair.privateKey);

    assert.deepEqual(await verifier.verifyAccessToken(validRsToken), { subject: 'user-rs-456' });

    // Wrong signature (different private key with matching kid)
    const rogueEsPair = await generateKeyPair('ES256');
    const badSigToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-es-123')
      .setExpirationTime('10m')
      .sign(rogueEsPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(badSigToken), null);

    // Wrong issuer
    const badIssToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer('https://evil.example.com/auth/v1')
      .setAudience(audience)
      .setSubject('user-es-123')
      .setExpirationTime('10m')
      .sign(esPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(badIssToken), null);

    // Wrong audience
    const badAudToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience('other-app')
      .setSubject('user-es-123')
      .setExpirationTime('10m')
      .sign(esPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(badAudToken), null);

    // Expired token
    const expiredToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-es-123')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 120)
      .sign(esPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(expiredToken), null);

    // Not yet valid (nbf in future)
    const futureNbfToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-es-123')
      .setNotBefore(Math.floor(Date.now() / 1000) + 600)
      .setExpirationTime('1h')
      .sign(esPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(futureNbfToken), null);

    // Missing subject claim
    const noSubToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key-1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime('10m')
      .sign(esPair.privateKey);
    assert.equal(await verifier.verifyAccessToken(noSubToken), null);

    // Algorithm confusion: HS256 token MUST be rejected by JWKS verifier
    const hsConfusionToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject('user-es-123')
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode(JSON.stringify(esJwk)));
    assert.equal(await verifier.verifyAccessToken(hsConfusionToken), null);
  } finally {
    await jwksServer.close();
  }
});

test('HS256 verifier validates symmetric tokens, rejects wrong secrets, and rejects asymmetric algorithms', async () => {
  const issuer = 'https://legacy-hs256.supabase.co/auth/v1';
  const audience = 'authenticated';
  const sharedSecret = new Uint8Array(crypto.randomBytes(32)).reduce(
    (acc, byte) => acc + byte.toString(16).padStart(2, '0'),
    '',
  );

  const env = parseEnv({
    NODE_ENV: 'test',
    SUPABASE_AUTH_MODE: 'hs256',
    SUPABASE_AUTH_ISSUER: issuer,
    SUPABASE_JWT_SECRET: sharedSecret,
    SUPABASE_JWT_AUDIENCE: audience,
  });

  const verifier = createSupabaseTokenVerifier(env);
  assert.ok(verifier);

  const validHs = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject('hs-subject-1')
    .setExpirationTime('10m')
    .sign(new TextEncoder().encode(sharedSecret));
  assert.deepEqual(await verifier.verifyAccessToken(validHs), { subject: 'hs-subject-1' });

  const wrongSecretHs = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject('hs-subject-1')
    .setExpirationTime('10m')
    .sign(new TextEncoder().encode('wrong-secret-value'));
  assert.equal(await verifier.verifyAccessToken(wrongSecretHs), null);

  // Asymmetric RS256 token rejected in HS256 mode
  const rsPair = await generateKeyPair('RS256');
  const rsToken = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject('hs-subject-1')
    .setExpirationTime('10m')
    .sign(rsPair.privateKey);
  assert.equal(await verifier.verifyAccessToken(rsToken), null);
});

test('Auth middleware maps verified JWT sub via Profile.authSubject and unlinked UUID fallback, enforces accountStatus, and ignores JWT role claims', async () => {
  const issuer = 'https://auth-map.supabase.co/auth/v1';
  const audience = 'authenticated';
  const hsSecret = 'super-secure-random-unit-test-hmac-key-2026';

  const env = parseEnv({
    NODE_ENV: 'test',
    SUPABASE_AUTH_MODE: 'hs256',
    SUPABASE_AUTH_ISSUER: issuer,
    SUPABASE_JWT_SECRET: hsSecret,
    SUPABASE_JWT_AUDIENCE: audience,
  });

  const verifier = createSupabaseTokenVerifier(env);
  assert.ok(verifier);

  interface TestProfileRow {
    id: string;
    authSubject: string | null;
    displayName: string;
    role: ProfileRole;
    accountStatus: AccountStatus;
    organisationId: string | null;
    organisation: { id: string; approvalStatus: OrganisationApprovalStatus } | null;
  }

  const profiles: TestProfileRow[] = [
    {
      id: crypto.randomUUID(),
      authSubject: 'supa-auth-sub-resident-1',
      displayName: 'Resident Mapped',
      role: 'RESIDENT',
      accountStatus: 'ACTIVE',
      organisationId: null,
      organisation: null,
    },
    {
      id: crypto.randomUUID(),
      authSubject: null,
      displayName: 'Legacy UUID Org Admin',
      role: 'ORG_ADMIN',
      accountStatus: 'ACTIVE',
      organisationId: crypto.randomUUID(),
      organisation: { id: '00000000-0000-4000-8000-000000000001', approvalStatus: 'APPROVED' },
    },
    {
      id: crypto.randomUUID(),
      authSubject: 'supa-auth-sub-suspended',
      displayName: 'Suspended User',
      role: 'RESIDENT',
      accountStatus: 'SUSPENDED',
      organisationId: null,
      organisation: null,
    },
  ];

  const prismaDouble = {
    profile: {
      async findFirst(args: { where: { authSubject?: string | null; id?: string } }) {
        return (
          profiles.find((p) => {
            if (args.where.id !== undefined && p.id !== args.where.id) {
              return false;
            }
            if (args.where.authSubject !== undefined && p.authSubject !== args.where.authSubject) {
              return false;
            }
            return true;
          }) ?? null
        );
      },
    },
    emergencyHelpRequest: {
      async findMany() {
        return [];
      },
    },
  } as unknown as PrismaClient;

  const database: DatabaseService = {
    isConfigured: () => true,
    getClient: () => prismaDouble,
    async checkReadiness() {
      return {
        configured: true,
        reachable: true,
        state: 'connected',
        message: 'PostgreSQL connection verified.',
      };
    },
    async disconnect() {
      return;
    },
  };

  const app = createApp({ env, database, tokenVerifier: verifier });
  attachApiErrorHandler(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const signForSub = (sub: string, extraClaims: Record<string, unknown> = {}) =>
    new SignJWT(extraClaims)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(sub)
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode(hsSecret));

  try {
    // JWT with spoofed PLATFORM_ADMIN claim still treated as RESIDENT from PostgreSQL -> 403 on admin route
    const residentSpoofToken = await signForSub('supa-auth-sub-resident-1', {
      role: 'PLATFORM_ADMIN',
      app_metadata: { role: 'PLATFORM_ADMIN' },
    });
    const adminAttempt = await fetch(
      `${baseUrl}/api/v1/admin/profiles/${profiles[0].id}/role`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${residentSpoofToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: 'PLATFORM_ADMIN', reason: 'Spoof claim test' }),
      },
    );
    assert.equal(adminAttempt.status, 403);

    // Linked resident can still access resident help-requests list
    const residentList = await fetch(`${baseUrl}/api/v1/help-requests`, {
      headers: { Authorization: `Bearer ${residentSpoofToken}` },
    });
    assert.equal(residentList.status, 200);

    // Unlinked UUID fallback (authSubject === null) resolves cleanly
    const legacyToken = await signForSub(profiles[1].id);
    const orgList = await fetch(`${baseUrl}/api/v1/help-requests`, {
      headers: { Authorization: `Bearer ${legacyToken}` },
    });
    assert.equal(orgList.status, 200);

    // Suspended profile rejected 403 ACCOUNT_INACTIVE
    const suspendedToken = await signForSub('supa-auth-sub-suspended');
    const suspendedRes = await fetch(`${baseUrl}/api/v1/help-requests`, {
      headers: { Authorization: `Bearer ${suspendedToken}` },
    });
    assert.equal(suspendedRes.status, 403);
    const suspendedJson = (await suspendedRes.json()) as { error: { code: string } };
    assert.equal(suspendedJson.error.code, 'ACCOUNT_INACTIVE');

    // Unknown subject rejected 401 IDENTITY_NOT_FOUND
    const unknownToken = await signForSub(crypto.randomUUID());
    const unknownRes = await fetch(`${baseUrl}/api/v1/help-requests`, {
      headers: { Authorization: `Bearer ${unknownToken}` },
    });
    assert.equal(unknownRes.status, 401);
    const unknownJson = (await unknownRes.json()) as { error: { code: string } };
    assert.equal(unknownJson.error.code, 'IDENTITY_NOT_FOUND');
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
