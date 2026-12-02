// Login through your school's own sign-in page in a real browser (browser-login.ts),
// then requests the way Canvas's own web pages make them: the session cookies
// (cookies.ts), plus the X-CSRF-Token header on writes. An expired Canvas session
// is renewed in a hidden browser while your school's sign-in still remembers you.
import { silentRefresh } from './browser-login.js';
import type { SessionStore } from './cookies.js';
import type { CanvasAuth } from './types.js';

export interface BrowserAuthOptions {
  /** Try a silent renewal when the session has expired. */
  autoRenew: boolean;
  log: (message: string) => void;
}

export class BrowserSessionAuth implements CanvasAuth {
  readonly method = 'browser';

  constructor(
    readonly store: SessionStore,
    private readonly opts: BrowserAuthOptions,
  ) {}

  get user() {
    return this.store.session.user;
  }

  get savedAt() {
    return this.store.session.savedAt;
  }

  headers(url: URL, method: string): Record<string, string> {
    const headers: Record<string, string> = {};
    const cookie = this.store.header(url);
    if (cookie) headers.Cookie = cookie;
    if (method !== 'GET' && method !== 'HEAD') {
      const csrf = this.store.csrf(url);
      if (csrf) headers['X-CSRF-Token'] = csrf;
      headers['X-Requested-With'] = 'XMLHttpRequest';
    }
    return headers;
  }

  absorb(url: URL, setCookies: string[]): void {
    this.store.absorb(url, setCookies);
  }

  async renew(): Promise<boolean> {
    if (!this.opts.autoRenew) return false;
    this.opts.log("Canvas session expired; renewing it through your school's sign-in in a hidden browser…");
    const renewed = await silentRefresh(this.store.session.baseUrl);
    if (!renewed) {
      this.opts.log("Your school's sign-in wants you to log in again.");
      return false;
    }
    this.store.replace(renewed);
    return true;
  }

  save(): void {
    this.store.flush();
  }
}
