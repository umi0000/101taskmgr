import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy, type PlatformProxy } from 'wrangler';
import worker, { createApp } from '../src/index';
import type { Env } from '../src/types/env';
import { bytesToBase64Url } from '../src/utils/crypto';

async function createTestProxy(appEnv: 'production' | 'preview') {
  const proxy = await getPlatformProxy<Env>({
    configPath: './wrangler.jsonc',
    environment: appEnv === 'preview' ? 'preview' : undefined,
    persist: false,
  });
  proxy.env.APP_ENV = appEnv;
  return proxy;
}

interface JsonResp<T = unknown> {
  status: number;
  headers: Headers;
  body: {
    ok: boolean;
    data?: T;
    meta?: Record<string, unknown>;
    error?: { code: string; message: string; details?: unknown };
  };
}

async function req<T = unknown>(
  app: ReturnType<typeof createApp>,
  env: Env,
  path: string,
  options?: {
    method?: string;
    token?: string;
    cookie?: string;
    body?: unknown;
  },
): Promise<JsonResp<T>> {
  const headers = new Headers();
  if (options?.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options?.cookie) {
    headers.set('Cookie', options.cookie);
  }
  let rawBody: string | undefined;
  if (options?.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    rawBody = JSON.stringify(options.body);
  }

  const res = await app.fetch(
    new Request(`https://panel.studio.test${path}`, {
      method: options?.method ?? 'GET',
      headers,
      body: rawBody,
    }),
    env,
  );
  const body = (await res.json()) as JsonResp<T>['body'];
  return { status: res.status, headers: res.headers, body };
}

function extractCookies(headers: Headers): string {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const list = typeof getSetCookie === 'function' ? getSetCookie.call(headers) : [];
  if (list.length > 0) {
    return list.map((c) => c.split(';')[0]!).join('; ');
  }
  const single = headers.get('set-cookie');
  return single ? single.split(';')[0]! : '';
}

async function signTestRs256Jwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const enc = new TextEncoder();
  const h = bytesToBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })));
  const p = bytesToBase64Url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

describe('Studio Task & Resource Distribution Backend (Preview Mode)', () => {
  let proxy: PlatformProxy<Env>;
  const app = createApp();

  beforeAll(async () => {
    proxy = await createTestProxy('preview');
  });

  afterAll(async () => {
    await proxy.dispose();
  });

  it('auto-bootstraps empty D1 concurrently and allows preview admin/admin without forced setup', async () => {
    // Fire 3 concurrent cold requests against a brand-new empty D1 database
    const [r1, r2, r3] = await Promise.all([
      req<{ env_mode: string; site: { site_name: string }; oidc: { enabled: boolean } }>(
        app,
        proxy.env,
        '/api/config/public',
      ),
      req(app, proxy.env, '/api/health'),
      req(app, proxy.env, '/api/config/public'),
    ]);

    expect(r1.status).toBe(200);
    expect(r1.body.data?.env_mode).toBe('preview');
    expect(r1.body.data?.site.site_name).toBe('101taskmgr');
    expect(r1.body.data?.oidc.enabled).toBe(false);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);

    // In preview mode, admin/admin logs in directly with full access
    const login = await req<{
      require_credential_setup: boolean;
      access_token: string;
      user: { username: string; role: string };
    }>(app, proxy.env, '/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin' },
    });

    expect(login.status).toBe(200);
    expect(login.body.data?.require_credential_setup).toBe(false);
    expect(login.body.data?.user.role).toBe('admin');

    const settings = await req(app, proxy.env, '/api/admin/settings', {
      token: login.body.data!.access_token,
    });
    expect(settings.status).toBe(200);
  });
});

describe('Full Production Workflow: Admin Setup, Keycloak OIDC, Permissions, Tasks & Resources', () => {
  let proxy: PlatformProxy<Env>;
  const app = createApp();
  let adminToken = '';
  let userAToken = '';
  let userAId = '';
  let userBToken = '';
  let userBId = '';
  let userCToken = '';
  let userCId = '';

  beforeAll(async () => {
    proxy = await createTestProxy('production');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await proxy.dispose();
  });

  it('enforces forced username + password change on first admin login in production', async () => {
    const login = await req<{
      require_credential_setup: boolean;
      access_token: string;
    }>(app, proxy.env, '/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin' },
    });

    expect(login.status).toBe(200);
    expect(login.body.data?.require_credential_setup).toBe(true);
    const setupToken = login.body.data!.access_token;

    // Restricted setup token must be rejected by normal business routes
    const blocked = await req(app, proxy.env, '/api/tasks', { token: setupToken });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error?.code).toBe('ADMIN_SETUP_REQUIRED');

    // Keeping username "admin" in production must be rejected
    const weakUser = await req(app, proxy.env, '/api/auth/admin/setup-credentials', {
      method: 'POST',
      token: setupToken,
      body: {
        current_password: 'admin',
        new_username: 'admin',
        new_password: 'StrongPassword123',
      },
    });
    expect(weakUser.status).toBe(400);
    expect(weakUser.body.error?.code).toBe('WEAK_CREDENTIALS');

    // Setting valid new username + strong password succeeds
    const setupOk = await req<{
      require_credential_setup: boolean;
      access_token: string;
      user: { username: string };
    }>(app, proxy.env, '/api/auth/admin/setup-credentials', {
      method: 'POST',
      token: setupToken,
      body: {
        current_password: 'admin',
        new_username: 'studio_boss',
        new_password: 'StrongPassword#2026',
        display_name: '工作室主理人',
      },
    });
    expect(setupOk.status).toBe(200);
    expect(setupOk.body.data?.require_credential_setup).toBe(false);
    expect(setupOk.body.data?.user.username).toBe('studio_boss');
    adminToken = setupOk.body.data!.access_token;

    // Old default admin/admin no longer works
    const oldLogin = await req(app, proxy.env, '/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'admin', password: 'admin' },
    });
    expect(oldLogin.status).toBe(401);
  });

  it('stores site & Keycloak OIDC config in D1 and completes full RS256 PKCE OIDC login', async () => {
    // 1. Update site config
    const siteUpdate = await req(app, proxy.env, '/api/admin/settings/site', {
      method: 'PUT',
      token: adminToken,
      body: {
        site_name: '115 创意工作室',
        site_subtitle: '内部任务与算力台账',
        announcement: '欢迎使用新面板',
        canonical_url: 'https://panel.studio.test',
      },
    });
    expect(siteUpdate.status).toBe(200);

    // 2. Generate real RSA keypair to simulate Keycloak IdP
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
    const issuer = 'https://kc.studio.test/realms/studio';
    const kid = 'kc-test-key-1';

    let nextOidcUser = {
      sub: 'kc-sub-alice',
      preferred_username: 'studio_boss', // Deliberately same username as admin to test namespace isolation!
      name: 'Alice',
      email: 'alice@studio.test',
    };
    let capturedNonce = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === `${issuer}/.well-known/openid-configuration`) {
          return new Response(
            JSON.stringify({
              issuer,
              authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
              token_endpoint: `${issuer}/protocol/openid-connect/token`,
              jwks_uri: `${issuer}/protocol/openid-connect/certs`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === `${issuer}/protocol/openid-connect/certs`) {
          return new Response(
            JSON.stringify({ keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === `${issuer}/protocol/openid-connect/token`) {
          const nowSec = Math.floor(Date.now() / 1000);
          const idToken = await signTestRs256Jwt(keyPair.privateKey, kid, {
            iss: issuer,
            aud: 'studio-panel-client',
            sub: nextOidcUser.sub,
            nonce: capturedNonce,
            iat: nowSec,
            exp: nowSec + 300,
            preferred_username: nextOidcUser.preferred_username,
            name: nextOidcUser.name,
            email: nextOidcUser.email,
          });
          return new Response(JSON.stringify({ id_token: idToken, access_token: 'kc-at' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    // 3. Test OIDC connectivity & save OIDC config in D1
    const oidcTest = await req<{ reachable: boolean; signing_keys_count: number }>(
      app,
      proxy.env,
      '/api/admin/settings/oidc/test',
      {
        method: 'POST',
        token: adminToken,
        body: { issuer_url: issuer },
      },
    );
    expect(oidcTest.status).toBe(200);
    expect(oidcTest.body.data?.reachable).toBe(true);
    expect(oidcTest.body.data?.signing_keys_count).toBe(1);

    const oidcSave = await req<{ oidc: { has_client_secret: boolean; client_secret_masked: string } }>(
      app,
      proxy.env,
      '/api/admin/settings/oidc',
      {
        method: 'PUT',
        token: adminToken,
        body: {
          enabled: true,
          issuer_url: issuer,
          client_id: 'studio-panel-client',
          client_secret: 'super-secret-value-9876',
          button_label: '工作室 SSO 登录',
        },
      },
    );
    expect(oidcSave.status).toBe(200);
    expect(oidcSave.body.data?.oidc.has_client_secret).toBe(true);
    expect(oidcSave.body.data?.oidc.client_secret_masked).toBe('••••9876');

    const pub = await req<{ site: { site_name: string }; oidc: { enabled: boolean; button_label: string } }>(
      app,
      proxy.env,
      '/api/config/public',
    );
    expect(pub.body.data?.site.site_name).toBe('115 创意工作室');
    expect(pub.body.data?.oidc.enabled).toBe(true);
    expect(pub.body.data?.oidc.button_label).toBe('工作室 SSO 登录');

    // Helper to perform full OIDC PKCE login for a simulated Keycloak user
    async function loginViaOidc(u: typeof nextOidcUser) {
      nextOidcUser = u;
      const startRes = await app.fetch(
        new Request('https://panel.studio.test/api/auth/oidc/login?redirect=/dashboard'),
        proxy.env,
      );
      expect(startRes.status).toBe(302);
      const location = new URL(startRes.headers.get('location')!);
      const state = location.searchParams.get('state')!;
      capturedNonce = location.searchParams.get('nonce')!;
      expect(location.searchParams.get('code_challenge_method')).toBe('S256');
      const stateCookie = extractCookies(startRes.headers);

      const cb = await req<{ access_token: string; user: { id: string; username: string } }>(
        app,
        proxy.env,
        `/api/auth/oidc/callback?code=auth-code-123&state=${encodeURIComponent(state)}&format=json`,
        { cookie: stateCookie },
      );
      expect(cb.status).toBe(200);
      return {
        token: cb.body.data!.access_token,
        id: cb.body.data!.user.id,
        cookies: extractCookies(cb.headers),
      };
    }

    const alice = await loginViaOidc(nextOidcUser);
    userAToken = alice.token;
    userAId = alice.id;

    // Test refresh token rotation works for OIDC user
    const refreshed = await req<{ access_token: string }>(app, proxy.env, '/api/auth/refresh', {
      method: 'POST',
      cookie: alice.cookies,
    });
    expect(refreshed.status).toBe(200);
    userAToken = refreshed.body.data!.access_token;

    const bob = await loginViaOidc({
      sub: 'kc-sub-bob',
      preferred_username: 'bob',
      name: 'Bob',
      email: 'bob@studio.test',
    });
    userBToken = bob.token;
    userBId = bob.id;

    const carol = await loginViaOidc({
      sub: 'kc-sub-carol',
      preferred_username: 'carol',
      name: 'Carol',
      email: 'carol@studio.test',
    });
    userCToken = carol.token;
    userCId = carol.id;
  });

  it('delegates global task:manage / resource:manage permissions and enforces immediate live revocation', async () => {
    // Initially Alice has no permissions -> cannot create task
    const denied = await req(app, proxy.env, '/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: '未授权任务' },
    });
    expect(denied.status).toBe(403);

    // Admin grants Alice task:manage, Bob resource:manage
    const grantA = await req<{ permissions: string[] }>(app, proxy.env, `/api/users/${userAId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { permissions: ['task:manage'] },
    });
    expect(grantA.status).toBe(200);
    expect(grantA.body.data?.permissions).toEqual(['task:manage']);

    const grantB = await req<{ permissions: string[] }>(app, proxy.env, `/api/users/${userBId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { permissions: ['resource:manage'] },
    });
    expect(grantB.status).toBe(200);
    expect(grantB.body.data?.permissions).toEqual(['resource:manage']);

    // Alice can immediately create a recruiting task (live D1 check!) even before JWT refresh
    const createRecruiting = await req<{ id: string; status: string; assignees: unknown[] }>(
      app,
      proxy.env,
      '/api/tasks',
      {
        method: 'POST',
        token: userAToken,
        body: { title: '招募中任务 A', description: '待指派' },
      },
    );
    expect(createRecruiting.status).toBe(201);
    expect(createRecruiting.body.data?.status).toBe('recruiting');
    expect(createRecruiting.body.data?.assignees).toHaveLength(0);
    const task1Id = createRecruiting.body.data!.id;

    // Admin creates a second task directly assigned to Bob and Carol (multi-user)
    const createAssigned = await req<{ id: string; status: string; assignees: Array<{ id: string }> }>(
      app,
      proxy.env,
      '/api/tasks',
      {
        method: 'POST',
        token: adminToken,
        body: {
          title: '多人协作渲染任务',
          assignee_ids: [userBId, userCId],
        },
      },
    );
    expect(createAssigned.status).toBe(201);
    expect(createAssigned.body.data?.status).toBe('assigned');
    expect(createAssigned.body.data?.assignees.map((u) => u.id).sort()).toEqual(
      [userBId, userCId].sort(),
    );
    const task2Id = createAssigned.body.data!.id;

    // Task publishers list & created_by / q filtering work cleanly
    const publishers = await req<Array<{ id: string }>>(app, proxy.env, '/api/tasks/publishers', {
      token: userCToken,
    });
    expect(publishers.status).toBe(200);
    expect(publishers.body.data?.map((u) => u.id)).toContain(userAId);

    const byAlice = await req<Array<{ id: string }>>(
      app,
      proxy.env,
      `/api/tasks?created_by=${encodeURIComponent(userAId)}&q=${encodeURIComponent('招募中')}`,
      { token: userCToken },
    );
    expect(byAlice.status).toBe(200);
    expect(byAlice.body.data?.map((t) => t.id)).toEqual([task1Id]);

    // Alice (global task:manage) can mark Admin's task2 as completed (delisting it from public board)
    const completeTask2 = await req<{ status: string; completed_at: number | null }>(
      app,
      proxy.env,
      `/api/tasks/${task2Id}`,
      {
        method: 'PATCH',
        token: userAToken,
        body: { status: 'completed' },
      },
    );
    expect(completeTask2.status).toBe(200);
    expect(completeTask2.body.data?.status).toBe('completed');
    expect(completeTask2.body.data?.completed_at).not.toBeNull();

    // Public task board for Carol hides completed task2, shows recruiting task1
    const carolBoard = await req<Array<{ id: string }>>(app, proxy.env, '/api/tasks', {
      token: userCToken,
    });
    expect(carolBoard.status).toBe(200);
    expect(carolBoard.body.data?.map((t) => t.id)).toEqual([task1Id]);

    // Carol (assigned participant) CAN see her own completed task via scope=mine and task detail
    const carolMine = await req<Array<{ id: string; status: string }>>(
      app,
      proxy.env,
      '/api/tasks?scope=mine',
      { token: userCToken },
    );
    expect(carolMine.status).toBe(200);
    expect(carolMine.body.data?.map((t) => t.id)).toEqual([task2Id]);
    expect(carolMine.body.data?.[0]?.status).toBe('completed');

    const carolDetail = await req(app, proxy.env, `/api/tasks/${task2Id}`, { token: userCToken });
    expect(carolDetail.status).toBe(200);

    // Revoke Alice's task:manage -> immediately blocked from viewing global completed tasks & creating tasks!
    await req(app, proxy.env, `/api/users/${userAId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { permissions: [] },
    });

    const aliceBlockedDetail = await req(app, proxy.env, `/api/tasks/${task2Id}`, {
      token: userAToken,
    });
    expect(aliceBlockedDetail.status).toBe(403);

    const aliceBlockedAll = await req(app, proxy.env, '/api/tasks?scope=all', {
      token: userAToken,
    });
    expect(aliceBlockedAll.status).toBe(403);

    // Admin still sees completed task2 via scope=all
    const adminAll = await req<Array<{ id: string }>>(
      app,
      proxy.env,
      '/api/tasks?scope=all&status=completed',
      { token: adminToken },
    );
    expect(adminAll.status).toBe(200);
    expect(adminAll.body.data?.map((t) => t.id)).toEqual([task2Id]);

    // Bob (resource:manage) registers a standalone resource grant (0 tasks) and a multi-task resource grant (task1 + task2)
    const standaloneGrant = await req<{ id: string; tasks: unknown[] }>(
      app,
      proxy.env,
      '/api/resources/grants',
      {
        method: 'POST',
        token: userBToken,
        body: {
          title: '月度公共 Claude API 额度',
          spec: '$50',
          recipient_id: userAId,
          task_ids: [],
        },
      },
    );
    expect(standaloneGrant.status).toBe(201);
    expect(standaloneGrant.body.data?.tasks).toHaveLength(0);

    const linkedGrant = await req<{ id: string; tasks: Array<{ id: string }> }>(
      app,
      proxy.env,
      '/api/resources/grants',
      {
        method: 'POST',
        token: userBToken,
        body: {
          title: 'A100-80G 显卡节点 2 号使用权',
          spec: '2卡 × 7天',
          recipient_id: userCId,
          expires_at: Date.now() + 7 * 24 * 3600 * 1000,
          task_ids: [task1Id, task2Id],
          note: '用于渲染与模型微调',
        },
      },
    );
    expect(linkedGrant.status).toBe(201);
    expect(linkedGrant.body.data?.tasks.map((t) => t.id).sort()).toEqual([task1Id, task2Id].sort());
    const linkedGrantId = linkedGrant.body.data!.id;

    // Carol sees only her own grants; cannot read Alice's grant
    const carolGrants = await req<Array<{ id: string }>>(
      app,
      proxy.env,
      '/api/resources/grants',
      { token: userCToken },
    );
    expect(carolGrants.status).toBe(200);
    expect(carolGrants.body.data?.map((g) => g.id)).toEqual([linkedGrantId]);

    const carolForbiddenGrant = await req(
      app,
      proxy.env,
      `/api/resources/grants/${standaloneGrant.body.data!.id}`,
      { token: userCToken },
    );
    expect(carolForbiddenGrant.status).toBe(403);

    // Deleting task1 preserves the resource grant (only removes task1 link, keeping task2)
    const delTask1 = await req(app, proxy.env, `/api/tasks/${task1Id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    expect(delTask1.status).toBe(200);

    const grantAfterTaskDelete = await req<{ id: string; tasks: Array<{ id: string }> }>(
      app,
      proxy.env,
      `/api/resources/grants/${linkedGrantId}`,
      { token: userBToken },
    );
    expect(grantAfterTaskDelete.status).toBe(200);
    expect(grantAfterTaskDelete.body.data?.tasks.map((t) => t.id)).toEqual([task2Id]);

    // Cron scheduled handler runs cleanly without error
    const waitPromises: Promise<unknown>[] = [];
    await worker.scheduled(
      {} as ScheduledController,
      proxy.env,
      { waitUntil: (p: Promise<unknown>) => waitPromises.push(p) } as unknown as ExecutionContext,
    );
    await Promise.all(waitPromises);

    // Admin can read audit logs
    const logs = await req<Array<{ action: string }>>(app, proxy.env, '/api/admin/audit-logs', {
      token: adminToken,
    });
    expect(logs.status).toBe(200);
    expect((logs.body.data?.length ?? 0) > 0).toBe(true);
  });

  it('supports frontend_pkce direct mode with local JWKS verification and 0 Worker outbound fetch calls', async () => {
    const keyPair = (await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    )) as CryptoKeyPair;
    const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
    const issuer = 'https://offline-sso.example.test/realms/studio';
    const kid = 'static-pkce-kid-1';

    // Prove Worker makes ZERO outbound HTTP requests in frontend_pkce mode
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Worker must not make outbound fetch in frontend_pkce mode');
      }),
    );

    const savePkce = await req<{ oidc: { mode: string; jwks_keys_count: number; redirect_uri: string } }>(
      app,
      proxy.env,
      '/api/admin/settings/oidc',
      {
        method: 'PUT',
        token: adminToken,
        body: {
          enabled: true,
          mode: 'frontend_pkce',
          issuer_url: issuer,
          client_id: '101taskmgr-client',
          authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
          token_endpoint: `${issuer}/protocol/openid-connect/token`,
          jwks_json: JSON.stringify({ keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }] }),
          button_label: '前端 PKCE 登录',
        },
      },
    );
    expect(savePkce.status).toBe(200);
    expect(savePkce.body.data?.oidc.mode).toBe('frontend_pkce');
    expect(savePkce.body.data?.oidc.jwks_keys_count).toBe(1);
    expect(savePkce.body.data?.oidc.redirect_uri).toBe('https://panel.studio.test/auth/oidc/callback');

    const start = await req<{ nonce: string; authorization_endpoint: string; token_endpoint: string }>(
      app,
      proxy.env,
      '/api/auth/oidc/pkce-start',
      { method: 'POST' },
    );
    expect(start.status).toBe(200);
    const nonce = start.body.data!.nonce;
    const nonceCookie = extractCookies(start.headers);
    expect(nonceCookie).toContain('oidc_pkce_nonce=');

    const nowSec = Math.floor(Date.now() / 1000);
    const idToken = await signTestRs256Jwt(keyPair.privateKey, kid, {
      iss: issuer,
      aud: '101taskmgr-client',
      sub: 'kc-sub-dave-pkce',
      nonce,
      iat: nowSec,
      exp: nowSec + 300,
      preferred_username: 'dave',
      name: 'Dave',
      email: 'dave@studio.test',
    });

    // Exchange id_token locally without any outbound fetch
    const exchanged = await req<{ access_token: string; user: { username: string } }>(
      app,
      proxy.env,
      '/api/auth/oidc/pkce-exchange',
      {
        method: 'POST',
        cookie: nonceCookie,
        body: { id_token: idToken },
      },
    );
    expect(exchanged.status).toBe(200);
    expect(exchanged.body.data?.user.username).toBe('dave');
    expect(exchanged.body.data?.access_token).toBeTruthy();

    // Missing nonce cookie must be rejected
    const noCookie = await req(app, proxy.env, '/api/auth/oidc/pkce-exchange', {
      method: 'POST',
      body: { id_token: idToken },
    });
    expect(noCookie.status).toBe(400);
    expect(noCookie.body.error?.code).toBe('OIDC_NONCE_MISSING');
  });
});
