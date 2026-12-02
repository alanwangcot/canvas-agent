/** Who logged in, as Canvas said at login. */
export interface CanvasUser {
  id: string;
  name: string;
}

/**
 * How requests prove who you are. The Canvas client and the commands only ever
 * see this interface; each login method (a browser session through your school's
 * sign-in, or an API access token) is its own module in this folder.
 */
export interface CanvasAuth {
  readonly method: 'browser' | 'token';
  readonly user?: CanvasUser;
  /** When this login was made, if it was saved. */
  readonly savedAt?: string;
  /** The credentials for one request. Only ever called for the Canvas host itself. */
  headers(url: URL, method: string): Record<string, string>;
  /** Set-Cookie headers Canvas sent back, for methods that keep cookies. */
  absorb(url: URL, setCookies: string[]): void;
  /** Called once when Canvas says you're not logged in; resolves to whether retrying may work. */
  renew(): Promise<boolean>;
  /** Saves whatever changed during the run, e.g. cookies Canvas rotated. */
  save(): void;
}
