import { createInterface } from 'node:readline/promises';
import type { Command } from 'commander';
import { savedAuth, type CanvasAuth } from './auth/index.js';
import { CanvasClient } from './client.js';
import { cachedTimeZone, CLI, rememberTimeZone, resolveBaseUrl } from './config.js';
import { AuthRequiredError, CliError, NeedsConfirmationError } from './errors.js';
import { setTimeZone } from './format.js';

export interface Ctx {
  baseUrl: string;
  json: boolean;
  client: CanvasClient;
  auth: CanvasAuth;
  /** Your Canvas user id. */
  myId(): Promise<string>;
}

export interface GlobalOptions {
  json?: boolean;
  baseUrl?: string;
  autoLogin?: boolean;
}

const open: Ctx[] = [];

/**
 * The logged-in client for a command; fails with exit code 4 when there is no
 * login. Also sets the time zone dates are shown in to the one in your Canvas
 * profile (asked once per Canvas, then remembered).
 */
export async function contextFor(cmd: Command): Promise<Ctx> {
  const opts = cmd.optsWithGlobals<GlobalOptions>();
  const baseUrl = resolveBaseUrl(opts.baseUrl);
  const auth = savedAuth(baseUrl, {
    autoRenew: opts.autoLogin !== false && process.env.CANVAS_AGENT_NO_REFRESH !== '1',
    log: (message) => process.stderr.write(`${message}\n`),
  });
  if (!auth) throw new AuthRequiredError(`Not logged in to ${baseUrl}. Run: ${CLI} login ${baseUrl}`);
  const client = new CanvasClient({ baseUrl, auth });
  let me: Promise<string> | undefined;
  const myId = () =>
    (me ??= auth.user?.id
      ? Promise.resolve(auth.user.id)
      : client.get<{ id: string | number }>('/users/self').then((u) => String(u.id)));
  const ctx = { baseUrl, json: !!opts.json, client, auth, myId };
  open.push(ctx);
  let zone = cachedTimeZone(baseUrl);
  if (!zone) {
    try {
      zone = (await client.get<{ time_zone?: string }>('/users/self/profile')).time_zone;
      if (zone) rememberTimeZone(baseUrl, zone);
    } catch (error) {
      if (error instanceof AuthRequiredError) throw error;
      // Otherwise show dates in this computer's time zone.
    }
  }
  setTimeZone(zone);
  return ctx;
}

/** Saves what changed in the logins during the run, e.g. cookies Canvas rotated. */
export function saveLogins(): void {
  for (const ctx of open) {
    try {
      ctx.auth.save();
    } catch {
      /* the next run will log in again if it must */
    }
  }
}

export function print(ctx: Pick<Ctx, 'json'>, data: unknown, text: () => string): void {
  process.stdout.write(`${ctx.json ? JSON.stringify(data, null, 2) : text()}\n`);
}

/**
 * Every change other people can see goes through here. With --yes it goes ahead;
 * at a terminal it asks; otherwise (an agent, a script) it shows what would be
 * sent and stops with exit code 3, so the change happens only on a second,
 * deliberate run with --yes.
 */
export async function confirmAction(
  ctx: Pick<Ctx, 'json'>,
  yes: boolean | undefined,
  action: string,
  details: [string, string | number | undefined | null][],
): Promise<void> {
  const shown = details.filter(([, v]) => v !== undefined && v !== null && v !== '') as [string, string | number][];
  const width = Math.max(...shown.map(([k]) => k.length), 0);
  const preview = [
    `About to ${action}:`,
    ...shown.map(([k, v]) => `  ${`${k}:`.padEnd(width + 1)} ${String(v).replace(/\n/g, `\n  ${' '.repeat(width + 2)}`)}`),
  ].join('\n');
  process.stderr.write(`${preview}\n`);
  if (yes) return;
  if (process.stdin.isTTY && process.stderr.isTTY && !ctx.json) {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await rl.question('Go ahead? [y/N] ');
      if (/^y(es)?$/i.test(answer.trim())) return;
    } finally {
      rl.close();
    }
    throw new CliError('Cancelled. Nothing was sent.', 1, 'cancelled');
  }
  if (ctx.json) {
    process.stdout.write(
      `${JSON.stringify({ needs_confirmation: true, action, details: Object.fromEntries(shown) }, null, 2)}\n`,
    );
  }
  throw new NeedsConfirmationError();
}
