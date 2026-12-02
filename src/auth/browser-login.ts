// Logging in through your school's sign-in page (usually an SSO) in a real browser
// window, and renewing the session in a hidden one while the sign-in remembers you.
// Nothing here is specific to one school: it opens Canvas's /login and lets Canvas
// send the window wherever that school signs people in.
//
// The browser keeps its own profile (separate from your everyday Chrome), so the
// sign-in's "remember me" cookies survive between logins.
//
// Some schools' Canvas answers on two addresses (canvas.school.edu and
// school.instructure.com), and the sign-in may finish on the other one. The login
// notices a logged-in Canvas page on any address and carries on with that one. Login is detected from the
// window's address (back on Canvas, past /login), never by sending requests in
// the middle of the SSO handshake, then confirmed with one API call.
import { mkdirSync } from 'node:fs';
import type { BrowserContext, Page } from 'playwright-core';
import { CLI, envNumber, profileDir } from '../config.js';
import { CliError } from '../errors.js';
import { loadSession, saveSession, type Session, type StoredCookie } from './cookies.js';

interface CanvasUser {
  id: string | number;
  name: string;
}

type Log = (message: string) => void;

const firstLine = (error: unknown) => String((error as Error)?.message ?? error).split('\n')[0];

async function launch(headless: boolean): Promise<BrowserContext> {
  const { chromium } = await import('playwright-core');
  const dir = profileDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const common = {
    headless,
    viewport: null,
    args: headless ? [] : ['--window-size=1100,860'],
  };
  const explicit = process.env.CANVAS_AGENT_BROWSER?.trim();
  const choices: { label: string; opts: { channel?: string; executablePath?: string } }[] = explicit
    ? [{ label: explicit, opts: { executablePath: explicit } }]
    : [
        { label: 'Google Chrome', opts: { channel: 'chrome' } },
        { label: 'Microsoft Edge', opts: { channel: 'msedge' } },
        { label: "Playwright's Chromium", opts: {} },
      ];
  const failures: string[] = [];
  for (const choice of choices) {
    try {
      return await chromium.launchPersistentContext(dir, { ...common, ...choice.opts });
    } catch (error) {
      const message = firstLine(error);
      if (/ProcessSingleton|SingletonLock|already in use|profile.*in use/i.test(String(error))) {
        throw new CliError(
          `The login browser is already open (maybe from another ${CLI} command). Close it and try again.`,
        );
      }
      failures.push(`  ${choice.label}: ${message}`);
    }
  }
  throw new CliError(
    [
      "Couldn't start a browser for the Canvas login:",
      ...failures,
      'Install Google Chrome or Microsoft Edge, run `npm run browser:install` in the canvas-agent folder,',
      'or set CANVAS_AGENT_BROWSER to the path of a Chrome or Chromium executable.',
    ].join('\n'),
  );
}

function onCanvasPastLogin(raw: string, origin: string): boolean {
  try {
    const url = new URL(raw);
    return url.origin === origin && !/^\/(login|logout)(\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}

async function currentUser(context: BrowserContext, origin: string): Promise<CanvasUser | null> {
  try {
    const res = await context.request.get(`${origin}/api/v1/users/self`, {
      headers: { Accept: 'application/json' },
      failOnStatusCode: false,
      timeout: 15_000,
    });
    if (res.status() !== 200) return null;
    const user = (await res.json()) as CanvasUser;
    return user?.id ? user : null;
  } catch {
    return null;
  }
}

/** The origin of a tab showing Canvas to a logged-in user (Canvas pages set ENV.current_user_id), if any. */
async function loggedInCanvasOrigin(page: Page): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(page.url());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || /^\/(login|logout)(\/|$)/.test(url.pathname)) return null;
  try {
    const id = await page.evaluate(() => (window as { ENV?: { current_user_id?: unknown } }).ENV?.current_user_id ?? null);
    return id ? url.origin : null;
  } catch {
    return null; // the tab is navigating
  }
}

/**
 * Waits until a tab is back on Canvas and the API knows who you are. Usually that's
 * the Canvas you asked for; if the sign-in finished on another address of the same
 * Canvas, that one is returned instead.
 */
async function waitForCanvas(
  context: BrowserContext,
  origin: string,
  deadline: number,
  isClosed: () => boolean,
): Promise<{ user: CanvasUser; origin: string } | null> {
  while (Date.now() < deadline) {
    if (isClosed()) throw new CliError('The login window was closed before the login finished.');
    const pages = context.pages();
    if (pages.some((p) => onCanvasPastLogin(p.url(), origin))) {
      const user = await currentUser(context, origin);
      if (user) return { user, origin };
    }
    for (const page of pages) {
      const other = await loggedInCanvasOrigin(page);
      if (!other || other === origin) continue;
      const user = await currentUser(context, other);
      if (user) return { user, origin: other };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}

function toPlaywright(cookies: StoredCookie[]) {
  return cookies
    .filter((c) => c.name && c.domain)
    .map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || '/',
      expires: c.expires,
      httpOnly: c.httpOnly,
      secure: c.secure,
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
    }));
}

async function capture(context: BrowserContext, origin: string, user: CanvasUser): Promise<Session> {
  // Writes need Canvas's _csrf_token cookie; any Canvas response sets it.
  const has = (await context.cookies(origin)).some((c) => c.name === '_csrf_token');
  if (!has) await currentUser(context, origin);
  const cookies: StoredCookie[] = (await context.cookies()).map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite,
  }));
  return {
    version: 1,
    baseUrl: origin,
    savedAt: new Date().toISOString(),
    user: { id: String(user.id), name: user.name },
    cookies,
  };
}

/**
 * Opens a browser window at Canvas and waits for you to finish your school's
 * sign-in (password, MFA, whatever it asks). Saves the session and closes the window.
 */
export async function interactiveLogin(baseUrl: string, log: Log, timeoutMs = 10 * 60_000): Promise<Session> {
  const origin = new URL(baseUrl).origin;
  // Tests run the "visible" login headless, with a fake SSO that signs itself in.
  const context = await launch(process.env.CANVAS_AGENT_HEADLESS_LOGIN === '1');
  let closed = false;
  context.on('close', () => (closed = true));
  try {
    const previous = loadSession(origin);
    if (previous) await context.addCookies(toPlaywright(previous.cookies)).catch(() => {});
    const page = context.pages()[0] ?? (await context.newPage());
    log(
      `A browser window is open at ${origin}.\n` +
        'Sign in there the way you normally do. This finishes by itself once Canvas loads ' +
        `(waiting up to ${Math.round(timeoutMs / 60_000)} min; Ctrl+C to give up).`,
    );
    await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded' }).catch(() => {
      /* SSO redirects can interrupt the first navigation; the wait below is what counts */
    });
    const found = await waitForCanvas(context, origin, Date.now() + timeoutMs, () => closed);
    if (!found) throw new CliError(`Timed out waiting for the login. Run \`${CLI} login\` again.`);
    if (found.origin !== origin) {
      log(`The sign-in finished at ${found.origin}, so that's your Canvas address from now on.`);
    }
    const session = await capture(context, found.origin, found.user);
    saveSession(session);
    return session;
  } finally {
    if (!closed) await context.close().catch(() => {});
  }
}

/**
 * Tries to get a new Canvas session without asking you: a hidden browser with the
 * saved cookies goes through your school's sign-in, which lets it straight back in
 * if it still remembers you. Returns null when it wants your password again.
 */
export async function silentRefresh(baseUrl: string): Promise<Session | null> {
  const origin = new URL(baseUrl).origin;
  const saved = loadSession(origin);
  if (!saved) return null;
  let context: BrowserContext;
  try {
    context = await launch(true);
  } catch {
    return null;
  }
  try {
    await context.addCookies(toPlaywright(saved.cookies)).catch(() => {});
    const page = context.pages()[0] ?? (await context.newPage());
    const deadline = Date.now() + envNumber('CANVAS_AGENT_REFRESH_TIMEOUT_MS', 25_000);
    await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    const found = await waitForCanvas(context, origin, deadline, () => false);
    // A renewal must stay with the Canvas the session belongs to.
    if (!found || found.origin !== origin) return null;
    const session = await capture(context, origin, found.user);
    saveSession(session);
    return session;
  } catch {
    return null;
  } finally {
    await context.close().catch(() => {});
  }
}
