import { base64UrlToBytes, sha256Base64Url } from './crypto';
import { AppError } from './http';

export interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
}

export interface JwkKey extends JsonWebKey {
  kid?: string;
  use?: string;
  alg?: string;
  kty: string;
}

export interface JwksDocument {
  keys: JwkKey[];
}

export function parseJwksJson(raw: string): JwkKey[] {
  let parsed: Partial<JwksDocument>;
  try {
    parsed = JSON.parse(raw) as Partial<JwksDocument>;
  } catch {
    throw new AppError(400, 'OIDC_INVALID_JWKS', 'JWKS 公钥不是合法的 JSON 格式');
  }
  if (!Array.isArray(parsed.keys) || parsed.keys.length === 0) {
    throw new AppError(400, 'OIDC_INVALID_JWKS', 'JWKS JSON 中必须包含非空的 keys 公钥数组');
  }
  return parsed.keys;
}

export interface VerifiedIdTokenClaims {
  sub: string;
  iss: string;
  aud: string | string[];
  azp?: string;
  exp: number;
  iat?: number;
  nonce?: string;
  preferred_username?: string;
  name?: string;
  email?: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const ISOLATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const EDGE_CACHE_TTL_SEC = 3600;       // 1 hour
const CLOCK_SKEW_SEC = 60;

const discoveryMemCache = new Map<string, CacheEntry<OidcDiscovery>>();
const jwksMemCache = new Map<string, CacheEntry<JwkKey[]>>();
const importedKeyMemCache = new Map<string, CacheEntry<CryptoKey>>();

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function normalizeIssuerUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function clearOidcCaches(): void {
  discoveryMemCache.clear();
  jwksMemCache.clear();
  importedKeyMemCache.clear();
}

function getEdgeCache(): Cache | null {
  try {
    if (typeof caches !== 'undefined' && 'default' in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {
    // Ignore when running outside Workers Cache runtime (e.g. unit tests)
  }
  return null;
}

async function fetchJsonWithEdgeCache<T>(url: string, bypassCache = false): Promise<T> {
  const edgeCache = getEdgeCache();
  const cacheReq = new Request(url, { method: 'GET' });

  if (!bypassCache && edgeCache) {
    const cached = await edgeCache.match(cacheReq);
    if (cached) {
      return (await cached.json()) as T;
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    throw new AppError(
      502,
      'OIDC_UNREACHABLE',
      `无法连接 OIDC 服务地址: ${url}`,
      err instanceof Error ? err.message : undefined,
    );
  }

  if (!res.ok) {
    throw new AppError(
      502,
      'OIDC_UPSTREAM_ERROR',
      `OIDC 服务返回异常状态码 ${res.status}`,
    );
  }

  const text = await res.text();
  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw new AppError(502, 'OIDC_INVALID_RESPONSE', 'OIDC 服务返回的内容不是合法 JSON');
  }

  if (edgeCache) {
    const toStore = new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SEC}`,
      },
    });
    await edgeCache.put(cacheReq, toStore);
  }

  return parsed;
}

export async function fetchOidcDiscovery(
  issuerUrl: string,
  bypassCache = false,
): Promise<OidcDiscovery> {
  const normalized = normalizeIssuerUrl(issuerUrl);
  const discoveryUrl = `${normalized}/.well-known/openid-configuration`;
  const now = Date.now();

  if (!bypassCache) {
    const hit = discoveryMemCache.get(discoveryUrl);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
  }

  const doc = await fetchJsonWithEdgeCache<Partial<OidcDiscovery>>(discoveryUrl, bypassCache);
  if (!doc.issuer || !doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
    throw new AppError(
      502,
      'OIDC_INVALID_DISCOVERY',
      'OIDC Discovery 文档缺少必要端点 (issuer / authorization_endpoint / token_endpoint / jwks_uri)',
    );
  }

  const validDoc = doc as OidcDiscovery;
  discoveryMemCache.set(discoveryUrl, { value: validDoc, expiresAt: now + ISOLATE_TTL_MS });
  return validDoc;
}

export async function fetchJwks(jwksUri: string, bypassCache = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!bypassCache) {
    const hit = jwksMemCache.get(jwksUri);
    if (hit && hit.expiresAt > now) {
      return hit.value;
    }
  }

  const doc = await fetchJsonWithEdgeCache<Partial<JwksDocument>>(jwksUri, bypassCache);
  if (!Array.isArray(doc.keys) || doc.keys.length === 0) {
    throw new AppError(502, 'OIDC_INVALID_JWKS', 'OIDC JWKS 公钥列表为空或格式无效');
  }

  jwksMemCache.set(jwksUri, { value: doc.keys, expiresAt: now + ISOLATE_TTL_MS });
  return doc.keys;
}

async function importVerificationKey(jwk: JwkKey, alg: string, cacheKey: string): Promise<CryptoKey> {
  const now = Date.now();
  const hit = importedKeyMemCache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  let algorithm: Parameters<SubtleCrypto['importKey']>[2];
  if (alg === 'RS256') {
    algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  } else if (alg === 'ES256') {
    algorithm = { name: 'ECDSA', namedCurve: 'P-256' };
  } else {
    throw new AppError(401, 'OIDC_UNSUPPORTED_ALG', `不支持的 ID Token 签名算法: ${alg}`);
  }

  const key = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify']);
  importedKeyMemCache.set(cacheKey, { value: key, expiresAt: now + ISOLATE_TTL_MS });
  return key;
}

export async function buildPkceChallenge(verifier: string): Promise<string> {
  return sha256Base64Url(verifier);
}

export async function exchangeCodeForTokens(params: {
  tokenEndpoint: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
}): Promise<{ id_token: string; access_token?: string }> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    code_verifier: params.codeVerifier,
  });
  if (params.clientSecret) {
    form.set('client_secret', params.clientSecret);
  }

  let res: Response;
  try {
    res = await fetch(params.tokenEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    });
  } catch (err) {
    throw new AppError(
      502,
      'OIDC_TOKEN_EXCHANGE_FAILED',
      '请求 Keycloak Token 端点失败',
      err instanceof Error ? err.message : undefined,
    );
  }

  const body = (await res.json().catch(() => null)) as
    | { id_token?: string; access_token?: string; error?: string; error_description?: string }
    | null;

  if (!res.ok || !body?.id_token) {
    throw new AppError(
      401,
      'OIDC_TOKEN_EXCHANGE_FAILED',
      body?.error_description || body?.error || 'Keycloak 授权码换取 Token 失败',
    );
  }

  return { id_token: body.id_token, access_token: body.access_token };
}

export async function verifyOidcIdTokenWithKeys(params: {
  idToken: string;
  expectedIssuer: string;
  clientId: string;
  expectedNonce: string;
  keys: JwkKey[];
  cacheNamespace: string;
  refreshKeys?: () => Promise<JwkKey[]>;
}): Promise<VerifiedIdTokenClaims> {
  const parts = params.idToken.split('.');
  if (parts.length !== 3) {
    throw new AppError(401, 'OIDC_INVALID_ID_TOKEN', 'ID Token 格式无效');
  }
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  let header: { alg?: string; kid?: string };
  let claims: Partial<VerifiedIdTokenClaims>;
  try {
    header = JSON.parse(textDecoder.decode(base64UrlToBytes(headerB64))) as {
      alg?: string;
      kid?: string;
    };
    claims = JSON.parse(
      textDecoder.decode(base64UrlToBytes(payloadB64)),
    ) as Partial<VerifiedIdTokenClaims>;
  } catch {
    throw new AppError(401, 'OIDC_INVALID_ID_TOKEN', '无法解析 ID Token');
  }

  const alg = header.alg;
  if (alg !== 'RS256' && alg !== 'ES256') {
    throw new AppError(401, 'OIDC_UNSUPPORTED_ALG', `不支持的 ID Token 签名算法: ${alg ?? 'unknown'}`);
  }

  const findKey = (list: JwkKey[]) =>
    header.kid
      ? list.find((k) => k.kid === header.kid && (!k.use || k.use === 'sig'))
      : list.find((k) => !k.use || k.use === 'sig');

  let matchedJwk = findKey(params.keys);
  if (!matchedJwk && params.refreshKeys) {
    const refreshed = await params.refreshKeys();
    matchedJwk = findKey(refreshed);
  }
  if (!matchedJwk) {
    throw new AppError(
      401,
      'OIDC_KEY_NOT_FOUND',
      '未在 Keycloak JWKS 中找到匹配的验签公钥（如 Keycloak 轮换过密钥，请在后台重新同步 JWKS）',
    );
  }

  const keyCacheId = `${params.cacheNamespace}:${matchedJwk.kid ?? 'default'}:${alg}`;
  const cryptoKey = await importVerificationKey(matchedJwk, alg, keyCacheId);

  const verifyAlgo: Parameters<SubtleCrypto['verify']>[0] =
    alg === 'RS256' ? 'RSASSA-PKCS1-v1_5' : { name: 'ECDSA', hash: 'SHA-256' };

  const signatureValid = await crypto.subtle.verify(
    verifyAlgo,
    cryptoKey,
    base64UrlToBytes(sigB64),
    textEncoder.encode(`${headerB64}.${payloadB64}`),
  );
  if (!signatureValid) {
    throw new AppError(401, 'OIDC_INVALID_SIGNATURE', 'ID Token 签名验证失败');
  }

  // Validate standard OIDC claims
  const nowSec = Math.floor(Date.now() / 1000);
  if (!claims.sub || typeof claims.sub !== 'string') {
    throw new AppError(401, 'OIDC_INVALID_CLAIMS', 'ID Token 缺少 sub 标识');
  }
  if (normalizeIssuerUrl(claims.iss ?? '') !== normalizeIssuerUrl(params.expectedIssuer)) {
    throw new AppError(401, 'OIDC_INVALID_CLAIMS', 'ID Token issuer 不匹配');
  }
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_SEC <= nowSec) {
    throw new AppError(401, 'OIDC_TOKEN_EXPIRED', 'ID Token 已过期');
  }
  if (claims.nonce !== params.expectedNonce) {
    throw new AppError(401, 'OIDC_INVALID_NONCE', 'ID Token nonce 校验失败');
  }

  const audValid = Array.isArray(claims.aud)
    ? claims.aud.includes(params.clientId) &&
      (claims.aud.length === 1 || claims.azp === params.clientId)
    : claims.aud === params.clientId;
  if (!audValid) {
    throw new AppError(401, 'OIDC_INVALID_CLAIMS', 'ID Token audience 不匹配当前客户端');
  }

  return claims as VerifiedIdTokenClaims;
}

export async function verifyOidcIdToken(params: {
  idToken: string;
  discovery: OidcDiscovery;
  clientId: string;
  expectedNonce: string;
}): Promise<VerifiedIdTokenClaims> {
  const keys = await fetchJwks(params.discovery.jwks_uri, false);
  return verifyOidcIdTokenWithKeys({
    idToken: params.idToken,
    expectedIssuer: params.discovery.issuer,
    clientId: params.clientId,
    expectedNonce: params.expectedNonce,
    keys,
    cacheNamespace: params.discovery.jwks_uri,
    refreshKeys: () => fetchJwks(params.discovery.jwks_uri, true),
  });
}
