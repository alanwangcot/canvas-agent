import { describe, expect, it, vi } from 'vitest';
import { BrowserSessionAuth } from '../src/auth/browser.js';
import { applySetCookie, cookieHeader, csrfToken, SessionStore, type Session, type StoredCookie } from '../src/auth/cookies.js';
import { TokenAuth } from '../src/auth/token.js';
import { CanvasClient } from '../src/client.js';
import { AuthRequiredError, CanvasHttpError } from '../src/errors.js';

const BASE = 'https://school.instructure.com';

function session(): Session {
  return {
    version: 1,
    baseUrl: BASE,
    savedAt: '2026-12-01T00:00:00Z',
    cookies: [
      { name: '_normandy_session', value: 's1', domain: 'school.instructure.com', path: '/', expires: -1, httpOnly: true, secure: true },
      { name: '_csrf_token', value: encodeURIComponent('a+b/c='), domain: 'school.instructure.com', path: '/', expires: -1, httpOnly: false, secure: true },
      { name: 'sso', value: 'x', domain: 'sso.school.example', path: '/', expires: -1, httpOnly: true, secure: true },
    ],
  };
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

/** A fetch that answers from a script and records what it was asked. */
function scripted(replies: Reply[]) {
  const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
  const fetch = vi.fn(async (input: URL | string, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers: { ...(init?.headers as Record<string, string>) } });
    const r = replies.shift();
    if (!r) throw new Error(`unexpected request ${String(input)}`);
    const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? {});
    return new Response(r.status === 204 ? null : body, {
      status: r.status,
      headers: { 'content-type': typeof r.body === 'string' ? 'text/html' : 'application/json', ...r.headers },
    });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

const client = (replies: Reply[], renew?: () => Promise<boolean>) => {
  const s = scripted(replies);
  const store = new SessionStore(session(), () => {});
  const auth = new BrowserSessionAuth(store, { autoRenew: false, log: () => {} });
  if (renew) auth.renew = renew;
  return { ...s, store, c: new CanvasClient({ baseUrl: BASE, auth, fetch: s.fetch, sleep: async () => {} }) };
};

const tokenClient = (replies: Reply[]) => {
  const s = scripted(replies);
  return { ...s, c: new CanvasClient({ baseUrl: BASE, auth: new TokenAuth('t0ken'), fetch: s.fetch, sleep: async () => {} }) };
};

describe('CanvasClient', () => {
  it('sends cookies, and the decoded CSRF token only on writes', async () => {
    const { c, calls } = client([{ status: 200, body: {} }, { status: 200, body: {} }]);
    await c.get('/users/self');
    await c.post('/courses/1/discussion_topics/2/entries', { form: { message: 'hi' } });
    expect(calls[0]!.headers.Cookie).toBe('_normandy_session=s1; _csrf_token=a%2Bb%2Fc%3D');
    expect(calls[0]!.headers['X-CSRF-Token']).toBeUndefined();
    expect(calls[1]!.headers['X-CSRF-Token']).toBe('a+b/c=');
  });

  it('never sends a write twice after a server error', async () => {
    const { c, calls } = client([{ status: 502, body: { errors: [{ message: 'bad gateway' }] } }]);
    await expect(c.post('/courses/1/assignments/2/submissions', { form: { x: 1 } })).rejects.toBeInstanceOf(CanvasHttpError);
    expect(calls).toHaveLength(1);
  });

  it('retries reads after a server error', async () => {
    const { c, calls } = client([{ status: 503 }, { status: 200, body: { id: '1' } }]);
    expect(await c.get('/users/self')).toEqual({ id: '1' });
    expect(calls).toHaveLength(2);
  });

  it('waits and retries when Canvas rate-limits, writes included', async () => {
    const { c, calls } = client([{ status: 403, body: '403 Forbidden (Rate Limit Exceeded)' }, { status: 200, body: { ok: true } }]);
    expect(await c.post('/x', { form: {} })).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });

  it('renews the CSRF token once when Canvas rejects it', async () => {
    const { c, calls, store } = client([
      { status: 422, body: { errors: [{ message: 'Invalid authenticity token' }] } },
      { status: 200, body: {}, headers: { 'set-cookie': '_csrf_token=new%2Btoken; path=/; secure' } },
      { status: 200, body: { done: true } },
    ]);
    expect(await c.post('/x', { form: {} })).toEqual({ done: true });
    expect(calls.map((x) => x.method)).toEqual(['POST', 'GET', 'POST']);
    expect(calls[2]!.headers['X-CSRF-Token']).toBe('new+token');
    expect(store.csrf(new URL(BASE))).toBe('new+token');
  });

  it('tells "not logged in" apart from "not allowed"', async () => {
    const out = client([{ status: 401, body: { status: 'unauthenticated', errors: [{ message: 'user authorization required' }] } }]);
    await expect(out.c.get('/courses')).rejects.toBeInstanceOf(AuthRequiredError);
    const hidden = client([{ status: 401, body: { status: 'unauthorized', errors: [{ message: 'user not authorized to perform that action' }] } }]);
    await expect(hidden.c.get('/courses/1/files')).rejects.toMatchObject({ status: 401, message: /not authorized/ });
  });

  it('treats a redirect to the login page as an expired session', async () => {
    const { c } = client([{ status: 302, headers: { location: `${BASE}/login` } }]);
    await expect(c.get('/courses')).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('renews the session once and repeats the request', async () => {
    const renew = vi.fn(async () => true);
    const { c, calls } = client(
      [
        { status: 401, body: { status: 'unauthenticated' } },
        { status: 200, body: { id: '42' } },
      ],
      renew,
    );
    expect(await c.get('/users/self')).toEqual({ id: '42' });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
  });

  it('follows Link headers only on the Canvas host', async () => {
    const { c, calls } = client([
      { status: 200, body: [1, 2], headers: { link: `<${BASE}/api/v1/courses?page=2>; rel="next"` } },
      { status: 200, body: [3], headers: { link: '<https://elsewhere.example/api/v1/courses?page=3>; rel="next"' } },
    ]);
    expect(await c.list('/courses')).toEqual([1, 2, 3]);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('per_page=100');
  });

  it('strips the while(1); guard Canvas may put before JSON', async () => {
    const { c } = client([{ status: 200, body: 'while(1);{"a":1}', headers: { 'content-type': 'application/json' } }]);
    expect(await c.get('/x')).toEqual({ a: 1 });
  });
});

describe('CanvasClient with an access token', () => {
  it('sends the token as a Bearer header, with no cookies or CSRF token', async () => {
    const { c, calls } = tokenClient([{ status: 200, body: {} }, { status: 200, body: {} }]);
    await c.get('/users/self');
    await c.post('/conversations', { form: { body: 'hi' } });
    for (const call of calls) {
      expect(call.headers.Authorization).toBe('Bearer t0ken');
      expect(call.headers.Cookie).toBeUndefined();
      expect(call.headers['X-CSRF-Token']).toBeUndefined();
    }
  });

  it('never sends the token to another host a download redirects to', async () => {
    const { c, calls } = tokenClient([
      { status: 302, headers: { location: 'https://files.example/blob/1?sig=x' } },
      { status: 200, body: 'bytes', headers: { 'content-type': 'application/pdf' } },
    ]);
    await c.download('/files/1/download');
    expect(calls[0]!.headers.Authorization).toBe('Bearer t0ken');
    expect(calls[1]!.url).toContain('files.example');
    expect(calls[1]!.headers.Authorization).toBeUndefined();
  });

  it('reports a rejected token as "login needed" without trying to renew it', async () => {
    const { c, calls } = tokenClient([{ status: 401, body: { errors: [{ message: 'Invalid access token.' }] } }]);
    await expect(c.get('/courses')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(calls).toHaveLength(1);
  });
});

describe('cookies', () => {
  const url = new URL('https://school.instructure.com/api/v1/courses');

  it('keeps each cookie to its own site and path', () => {
    const cookies = session().cookies;
    cookies.push({ name: 'api_only', value: '1', domain: '.instructure.com', path: '/api', expires: -1, httpOnly: false, secure: true });
    expect(cookieHeader(cookies, url)).toBe('api_only=1; _normandy_session=s1; _csrf_token=a%2Bb%2Fc%3D');
    expect(cookieHeader(cookies, new URL('https://school.instructure.com/courses'))).not.toContain('api_only');
    expect(cookieHeader(cookies, new URL('https://inst-fs-sin-prod.inscloudgate.net/files/1'))).toBe('');
    expect(cookieHeader(cookies, new URL('http://school.instructure.com/'))).toBe('');
  });

  it('applies Set-Cookie like a browser: replace, expire, refuse other domains', () => {
    const cookies: StoredCookie[] = session().cookies;
    expect(applySetCookie(cookies, '_normandy_session=s2; path=/; secure; HttpOnly', url)).toBe(true);
    expect(cookies.find((c) => c.name === '_normandy_session')?.value).toBe('s2');
    expect(applySetCookie(cookies, 'evil=1; Domain=sso.school.example; path=/', url)).toBe(false);
    expect(applySetCookie(cookies, '_csrf_token=; Max-Age=0; path=/', url)).toBe(true);
    expect(csrfToken(cookies, url)).toBeUndefined();
    applySetCookie(cookies, 'pref=1; Domain=.instructure.com', url);
    expect(cookies.find((c) => c.name === 'pref')).toMatchObject({ domain: '.instructure.com', path: '/api/v1' });
  });

  it('drops expired cookies when sending', () => {
    const cookies = session().cookies;
    cookies[0]!.expires = Math.floor(Date.now() / 1000) - 10;
    expect(cookieHeader(cookies, url)).not.toContain('_normandy_session');
  });
});
