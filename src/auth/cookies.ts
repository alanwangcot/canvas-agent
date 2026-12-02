// A saved browser login: every cookie the login browser held when Canvas let you
// in, Canvas's own and your school's sign-in's. Canvas's are sent with API requests;
// the sign-in's let a hidden browser renew an expired Canvas session without asking.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { sessionPath, writePrivateJson } from '../config.js';

export interface StoredCookie {
  name: string;
  value: string;
  /** "host" for a host-only cookie, ".host" for one sent to subdomains too (as Playwright writes them). */
  domain: string;
  path: string;
  /** Unix seconds; -1 for a cookie that lasts until the browser closes. */
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface Session {
  version: 1;
  baseUrl: string;
  savedAt: string;
  user?: { id: string; name: string };
  cookies: StoredCookie[];
}

export function loadSession(baseUrl: string): Session | null {
  const file = sessionPath(baseUrl);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as Session;
    if (data?.version !== 1 || !Array.isArray(data.cookies)) return null;
    return data;
  } catch {
    return null;
  }
}

/** Writes the session readable by you only. */
export function saveSession(session: Session): void {
  writePrivateJson(sessionPath(session.baseUrl), session);
}

export function deleteSession(baseUrl: string): boolean {
  const file = sessionPath(baseUrl);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

const isLocal = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

export function domainMatches(cookieDomain: string, host: string): boolean {
  const h = host.toLowerCase();
  const d = cookieDomain.replace(/^\./, '').toLowerCase();
  return cookieDomain.startsWith('.') ? h === d || h.endsWith(`.${d}`) : h === d;
}

function pathMatches(cookiePath: string, requestPath: string): boolean {
  if (requestPath === cookiePath) return true;
  return requestPath.startsWith(cookiePath.endsWith('/') ? cookiePath : `${cookiePath}/`);
}

const expired = (c: StoredCookie, now: number) => c.expires > 0 && c.expires * 1000 <= now;

/** The cookies a browser would send to this URL. */
export function cookiesFor(cookies: StoredCookie[], url: URL, now = Date.now()): StoredCookie[] {
  const secureOk = url.protocol === 'https:' || isLocal(url.hostname);
  return cookies
    .filter(
      (c) =>
        domainMatches(c.domain, url.hostname) &&
        pathMatches(c.path || '/', url.pathname) &&
        (!c.secure || secureOk) &&
        !expired(c, now),
    )
    .sort((a, b) => b.path.length - a.path.length);
}

export function cookieHeader(cookies: StoredCookie[], url: URL, now = Date.now()): string {
  return cookiesFor(cookies, url, now)
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/** Canvas wants its `_csrf_token` cookie, URL-decoded, in X-CSRF-Token on every write. */
export function csrfToken(cookies: StoredCookie[], url: URL): string | undefined {
  const raw = cookiesFor(cookies, url).find((c) => c.name === '_csrf_token')?.value;
  if (!raw) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function defaultPath(pathname: string): string {
  if (!pathname.startsWith('/')) return '/';
  const i = pathname.lastIndexOf('/');
  return i <= 0 ? '/' : pathname.slice(0, i);
}

/** Applies one Set-Cookie header as a browser would. Returns whether the jar changed. */
export function applySetCookie(
  cookies: StoredCookie[],
  header: string,
  url: URL,
  now = Date.now(),
): boolean {
  const [pair = '', ...attrs] = header.split(';');
  const eq = pair.indexOf('=');
  if (eq <= 0) return false;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  let domain = url.hostname.toLowerCase();
  let path = defaultPath(url.pathname);
  let expires = -1;
  let maxAge: number | undefined;
  let secure = false;
  let httpOnly = false;
  let sameSite: StoredCookie['sameSite'];

  for (const attr of attrs) {
    const i = attr.indexOf('=');
    const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
    const val = i < 0 ? '' : attr.slice(i + 1).trim();
    if (key === 'domain' && val) {
      const d = val.replace(/^\./, '').toLowerCase();
      // A server may only set cookies for itself or a parent domain.
      if (!domainMatches(`.${d}`, url.hostname)) return false;
      domain = `.${d}`;
    } else if (key === 'path' && val.startsWith('/')) path = val;
    else if (key === 'expires') {
      const t = Date.parse(val);
      if (!Number.isNaN(t)) expires = Math.floor(t / 1000);
    } else if (key === 'max-age') {
      const n = Number(val);
      if (Number.isFinite(n)) maxAge = n;
    } else if (key === 'secure') secure = true;
    else if (key === 'httponly') httpOnly = true;
    else if (key === 'samesite') {
      const s = val.toLowerCase();
      sameSite = s === 'strict' ? 'Strict' : s === 'none' ? 'None' : 'Lax';
    }
  }
  if (maxAge !== undefined) expires = maxAge <= 0 ? 1 : Math.floor(now / 1000) + maxAge;

  const index = cookies.findIndex((c) => c.name === name && c.domain === domain && c.path === path);
  if (expires > 0 && expires * 1000 <= now) {
    if (index < 0) return false;
    cookies.splice(index, 1);
    return true;
  }
  const next: StoredCookie = { name, value, domain, path, expires, httpOnly, secure };
  if (sameSite) next.sameSite = sameSite;
  if (index >= 0) {
    const old = cookies[index]!;
    if (old.value === value && old.expires === expires) return false;
    cookies[index] = next;
  } else cookies.push(next);
  return true;
}

/** The saved session plus whatever Canvas changes in it while the CLI runs. */
export class SessionStore {
  private dirty = false;

  constructor(
    public session: Session,
    private readonly persist: (s: Session) => void = saveSession,
  ) {}

  header(url: URL): string {
    return cookieHeader(this.session.cookies, url);
  }

  csrf(url: URL): string | undefined {
    return csrfToken(this.session.cookies, url);
  }

  absorb(url: URL, setCookies: string[]): void {
    for (const header of setCookies) {
      if (applySetCookie(this.session.cookies, header, url)) this.dirty = true;
    }
  }

  replace(session: Session): void {
    this.session = session;
    this.dirty = false;
  }

  /** Saves rotated cookies so the next run starts from the newest ones. */
  flush(): void {
    if (!this.dirty) return;
    this.persist(this.session);
    this.dirty = false;
  }
}
