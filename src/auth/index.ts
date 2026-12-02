// The login methods. Everything outside this folder works through CanvasAuth.
import { rmSync } from 'node:fs';
import { profileDir } from '../config.js';
import { BrowserSessionAuth, type BrowserAuthOptions } from './browser.js';
import { deleteSession, loadSession, SessionStore } from './cookies.js';
import { deleteToken, loadToken, TokenAuth } from './token.js';
import type { CanvasAuth } from './types.js';

export type { CanvasAuth, CanvasUser } from './types.js';

/**
 * How to reach this Canvas as you: CANVAS_TOKEN if it is set, else the login
 * saved for this Canvas (a token or a browser session). Null when there is none.
 */
export function savedAuth(baseUrl: string, opts: BrowserAuthOptions): CanvasAuth | null {
  const envToken = process.env.CANVAS_TOKEN?.trim();
  if (envToken) return new TokenAuth(envToken);
  const token = loadToken(baseUrl);
  if (token) return new TokenAuth(token.token, token.user, token.savedAt);
  const session = loadSession(baseUrl);
  if (session) return new BrowserSessionAuth(new SessionStore(session), opts);
  return null;
}

/** Forgets the saved login for this Canvas. Returns whether there was one. */
export function forgetLogin(baseUrl: string): boolean {
  const hadSession = deleteSession(baseUrl);
  const hadToken = deleteToken(baseUrl);
  return hadSession || hadToken;
}

/** Clears the login browser's profile, so your school's sign-in forgets you too. */
export function forgetBrowser(): void {
  rmSync(profileDir(), { recursive: true, force: true });
}
