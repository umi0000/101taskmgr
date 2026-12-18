const PKCE_STORAGE_KEY = '101taskmgr_oidc_pkce_state';

export interface PkceSessionData {
  state: string;
  code_verifier: string;
  token_endpoint: string;
  client_id: string;
  redirect_uri: string;
  redirect_to: string;
  created_at: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateRandomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function createPkceChallengeS256(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await window.crypto.subtle.digest('SHA-256', encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

export function savePkceSession(data: PkceSessionData): void {
  window.sessionStorage.setItem(PKCE_STORAGE_KEY, JSON.stringify(data));
}

export function consumePkceSession(): PkceSessionData | null {
  const raw = window.sessionStorage.getItem(PKCE_STORAGE_KEY);
  window.sessionStorage.removeItem(PKCE_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PkceSessionData>;
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.code_verifier !== 'string' ||
      typeof parsed.token_endpoint !== 'string' ||
      typeof parsed.client_id !== 'string' ||
      typeof parsed.redirect_uri !== 'string'
    ) {
      return null;
    }
    return {
      state: parsed.state,
      code_verifier: parsed.code_verifier,
      token_endpoint: parsed.token_endpoint,
      client_id: parsed.client_id,
      redirect_uri: parsed.redirect_uri,
      redirect_to: typeof parsed.redirect_to === 'string' ? parsed.redirect_to : '/tasks',
      created_at: typeof parsed.created_at === 'number' ? parsed.created_at : Date.now(),
    };
  } catch {
    return null;
  }
}
