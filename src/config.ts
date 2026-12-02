import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { AuthRequiredError, CliError } from './errors.js';

export const CLI = 'canvas-agent';
export const VERSION = '0.1.0';

/** A Canvas address ("canvas.school.edu", "school.instructure.com" or a full URL), as its origin. */
export function canvasOrigin(raw: string): string {
  const text = raw.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
  } catch {
    /* reported below */
  }
  throw new CliError(`Not a valid Canvas address: ${raw}`, 2, 'usage');
}

/** Where logins, the login browser's profile and settings live. Readable by you only. */
export function stateDir(): string {
  const explicit = process.env.CANVAS_AGENT_HOME?.trim();
  if (explicit) return explicit;
  const xdg = process.env.XDG_CONFIG_HOME?.trim();
  return join(xdg || join(homedir(), '.config'), CLI);
}

const hostKey = (baseUrl: string) => new URL(baseUrl).host.replace(/[^a-z0-9.-]/gi, '_');

/** A browser login: the cookies of your school's sign-in and of Canvas. */
export const sessionPath = (baseUrl: string) => join(stateDir(), `session-${hostKey(baseUrl)}.json`);

/** An access-token login. */
export const tokenPath = (baseUrl: string) => join(stateDir(), `token-${hostKey(baseUrl)}.json`);

/** One per OS: the state folder may be shared (e.g. one folder used by two computers), a browser profile can't. */
export const profileDir = () => join(stateDir(), `browser-profile-${process.platform}`);

const settingsPath = () => join(stateDir(), 'config.json');

/** Writes JSON readable by you only, replacing the old file in one step. */
export function writePrivateJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

interface Settings {
  /** The Canvas you last logged in to. */
  baseUrl?: string;
  /** Each Canvas's time zone from your profile, so dates match Canvas's own pages. */
  timeZones?: Record<string, string>;
}

function readSettings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsPath(), 'utf8')) as Settings;
  } catch {
    return {};
  }
}

/** Makes this Canvas the one later commands use. */
export function rememberBaseUrl(baseUrl: string): void {
  writePrivateJson(settingsPath(), { ...readSettings(), baseUrl });
}

export function cachedTimeZone(baseUrl: string): string | undefined {
  return readSettings().timeZones?.[baseUrl];
}

/** Saves (or, with no zone, forgets) the time zone of your profile on this Canvas. */
export function rememberTimeZone(baseUrl: string, zone?: string | null): void {
  const settings = readSettings();
  const zones = { ...settings.timeZones };
  if (zone) zones[baseUrl] = zone;
  else if (!(baseUrl in zones)) return;
  else delete zones[baseUrl];
  const { timeZones: _old, ...rest } = settings;
  writePrivateJson(settingsPath(), Object.keys(zones).length ? { ...rest, timeZones: zones } : rest);
}

/** The Canvas of every saved login. */
function savedLoginUrls(): string[] {
  let names: string[];
  try {
    names = readdirSync(stateDir());
  } catch {
    return [];
  }
  const urls = new Set<string>();
  for (const name of names.filter((n) => /^(session|token)-.+\.json$/.test(n))) {
    try {
      const { baseUrl } = JSON.parse(readFileSync(join(stateDir(), name), 'utf8')) as { baseUrl?: unknown };
      if (typeof baseUrl === 'string') urls.add(new URL(baseUrl).origin);
    } catch {
      /* not a login file */
    }
  }
  return [...urls];
}

/**
 * Which Canvas to talk to: --base-url, then CANVAS_BASE_URL, then the one you
 * last logged in to (or your only saved login).
 */
export function findBaseUrl(flag?: string): string | undefined {
  const explicit = flag ?? process.env.CANVAS_BASE_URL;
  if (explicit?.trim()) return canvasOrigin(explicit);
  const remembered = readSettings().baseUrl;
  if (remembered) return canvasOrigin(remembered);
  const saved = savedLoginUrls();
  return saved.length === 1 ? saved[0] : undefined;
}

export function resolveBaseUrl(flag?: string): string {
  const url = findBaseUrl(flag);
  if (!url) {
    throw new AuthRequiredError(
      `No Canvas yet. Log in first: ${CLI} login <your Canvas address> (or set CANVAS_BASE_URL)`,
    );
  }
  return url;
}

export function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}
