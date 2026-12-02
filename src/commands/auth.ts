import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { forgetBrowser, forgetLogin, savedAuth } from '../auth/index.js';
import { interactiveLogin } from '../auth/browser-login.js';
import { deleteSession } from '../auth/cookies.js';
import { deleteToken, saveToken, TokenAuth } from '../auth/token.js';
import { CanvasClient } from '../client.js';
import { canvasOrigin, CLI, findBaseUrl, rememberBaseUrl, rememberTimeZone, sessionPath, tokenPath } from '../config.js';
import { contextFor, print, type GlobalOptions } from '../context.js';
import { AuthRequiredError, CliError } from '../errors.js';
import { fields, fmtDate } from '../format.js';

interface Profile {
  id: string;
  name: string;
  short_name?: string;
  login_id?: string;
  primary_email?: string;
  time_zone?: string;
  locale?: string;
}

const log = (message: string) => process.stderr.write(`${message}\n`);

/**
 * The token for a token login: from --token-file (a file, or - for stdin); else
 * typed at a terminal without being shown; else CANVAS_TOKEN.
 */
async function readToken(file?: string): Promise<string> {
  if (file === '-') {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString('utf8').trim();
  }
  if (file) {
    try {
      return readFileSync(resolve(file), 'utf8').trim();
    } catch (error) {
      throw new CliError(`Can't read the token file ${file}: ${(error as Error).message}`, 2, 'usage');
    }
  }
  if (process.stdin.isTTY) return promptHidden();
  return process.env.CANVAS_TOKEN?.trim() ?? '';
}

/** Reads a line at the terminal without showing it. */
function promptHidden(): Promise<string> {
  const input = process.stdin;
  process.stderr.write('Paste your Canvas access token (it will not be shown), then press Enter: ');
  return new Promise((done, fail) => {
    let value = '';
    const finish = (error?: Error) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stderr.write('\n');
      if (error) fail(error);
      else done(value.trim());
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish();
        if (ch === '\u0003') return finish(new CliError('Cancelled.', 1, 'cancelled'));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData);
    input.resume();
  });
}

async function tokenLogin(baseUrl: string, json: boolean, file?: string): Promise<void> {
  const token = await readToken(file);
  if (!token) {
    throw new CliError(
      'No token given. At a terminal --token asks for it; elsewhere use --token-file <file> (- for stdin) or set CANVAS_TOKEN.',
      2,
      'usage',
    );
  }
  let me: Profile;
  try {
    me = await new CanvasClient({ baseUrl, auth: new TokenAuth(token) }).get<Profile>('/users/self/profile');
  } catch (error) {
    if (!(error instanceof AuthRequiredError)) throw error;
    throw new CliError(
      `${baseUrl} didn't accept that token. Make a new one in Canvas under Account → Settings → New access token.`,
      1,
      'bad_token',
    );
  }
  const user = { id: String(me.id), name: me.name };
  saveToken({ version: 1, baseUrl, savedAt: new Date().toISOString(), user, token });
  deleteSession(baseUrl);
  rememberBaseUrl(baseUrl);
  rememberTimeZone(baseUrl, me.time_zone);
  print({ json }, { logged_in: true, method: 'token', user, base_url: baseUrl }, () =>
    `Logged in to ${baseUrl} as ${me.name} with an access token. Saved to ${tokenPath(baseUrl)}`,
  );
}

export function registerAuth(program: Command): void {
  program
    .command('login [canvas-url]')
    .description("Log in to your Canvas: in a browser window with your school's usual sign-in, or with --token")
    .option('--token', 'log in with a Canvas access token instead (asks for it without showing it)')
    .option('--token-file <file>', 'log in with the access token in this file (- reads it from stdin)')
    .option('--force', 'open the login window even if the saved login still works')
    .option('--timeout <minutes>', 'how long to wait for you to finish signing in', '10')
    .addHelpText(
      'after',
      `
canvas-url is the address your browser shows when you're on your Canvas, such as
canvas.school.edu or school.instructure.com. Later commands use the Canvas you
last logged in to, so it's needed the first time only.`,
    )
    .action(async (url: string | undefined, opts: { token?: boolean; tokenFile?: string; force?: boolean; timeout: string }, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOptions>();
      const json = !!g.json;
      const baseUrl = url ? canvasOrigin(url) : findBaseUrl(g.baseUrl);
      if (!baseUrl) {
        throw new CliError(
          `Which Canvas? Give the address your browser shows when you're on Canvas, e.g.: ${CLI} login canvas.school.edu`,
          2,
          'usage',
        );
      }
      if (opts.token || opts.tokenFile) return tokenLogin(baseUrl, json, opts.tokenFile);

      if (!opts.force) {
        const existing = savedAuth(baseUrl, { autoRenew: false, log });
        if (existing) {
          try {
            const me = await new CanvasClient({ baseUrl, auth: existing }).get<Profile>('/users/self');
            existing.save();
            rememberBaseUrl(baseUrl);
            print({ json }, { logged_in: true, already: true, method: existing.method, user: { id: me.id, name: me.name }, base_url: baseUrl }, () =>
              `Already logged in to ${baseUrl} as ${me.name}. (Use --force to log in again.)`,
            );
            return;
          } catch (error) {
            if (!(error instanceof AuthRequiredError)) throw error;
          }
        }
      }
      const minutes = Math.max(1, Number(opts.timeout) || 10);
      const session = await interactiveLogin(baseUrl, log, minutes * 60_000);
      // The sign-in may have finished on another address of the same Canvas.
      const canvas = session.baseUrl;
      deleteToken(canvas);
      rememberBaseUrl(canvas);
      rememberTimeZone(canvas, undefined); // asked again on the next command, for this account
      print({ json }, { logged_in: true, method: 'browser', user: session.user, base_url: canvas }, () =>
        `Logged in to ${canvas} as ${session.user?.name ?? 'you'}. Session saved to ${sessionPath(canvas)}`,
      );
    });

  program
    .command('logout')
    .description('Forget the saved login for this Canvas on this computer')
    .option('--all', "also clear the login browser, so your school's sign-in forgets you too")
    .action((opts: { all?: boolean }, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOptions>();
      const baseUrl = findBaseUrl(g.baseUrl);
      const removed = baseUrl ? forgetLogin(baseUrl) : false;
      if (opts.all) forgetBrowser();
      print({ json: !!g.json }, { logged_out: true, had_login: removed, cleared_browser: !!opts.all, base_url: baseUrl ?? null }, () =>
        removed || opts.all ? 'Logged out on this computer.' : 'There was no saved login.',
      );
    });

  program
    .command('whoami')
    .description('Show who you are logged in as (exit code 4 if not logged in)')
    .action(async (_opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const me = await ctx.client.get<Profile>('/users/self/profile');
      rememberTimeZone(ctx.baseUrl, me.time_zone);
      const method = ctx.auth.method === 'token' ? 'access token' : 'browser login';
      const data = {
        id: me.id,
        name: me.name,
        login_id: me.login_id,
        email: me.primary_email,
        time_zone: me.time_zone,
        base_url: ctx.baseUrl,
        login_method: ctx.auth.method,
        logged_in_at: ctx.auth.savedAt ?? null,
      };
      print(ctx, data, () =>
        fields([
          ['Name', me.name],
          ['Login', me.login_id],
          ['Email', me.primary_email],
          ['User id', me.id],
          ['Canvas', ctx.baseUrl],
          ['Signed in with', process.env.CANVAS_TOKEN?.trim() ? `${method} (CANVAS_TOKEN)` : method],
          ['Logged in', fmtDate(ctx.auth.savedAt)],
        ]),
      );
    });
}
