import type { Command } from 'commander';
import type { Query } from '../client.js';
import { confirmAction, contextFor } from '../context.js';
import { CliError } from '../errors.js';

function pairs(values: string[] | undefined): Query {
  const out: Record<string, string[]> = {};
  for (const item of values ?? []) {
    const i = item.indexOf('=');
    if (i <= 0) throw new CliError(`Expected key=value, got "${item}"`, 2, 'usage');
    (out[item.slice(0, i)] ??= []).push(item.slice(i + 1));
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length === 1 ? v[0]! : v]));
}

export function registerApi(program: Command): void {
  program
    .command('api <method> <path>')
    .description(
      'Call any Canvas REST endpoint, e.g. `api GET /courses/123/quizzes`. Paths are under /api/v1. Anything but GET needs --yes.',
    )
    .option('-q, --query <key=value...>', 'query parameters')
    .option('-f, --field <key=value...>', 'form fields for the request body')
    .option('--data <json>', 'a JSON request body')
    .option('--all', 'GET every page of a list')
    .option('-y, --yes', 'really send a request that changes something')
    .action(
      async (
        methodArg: string,
        path: string,
        opts: { query?: string[]; field?: string[]; data?: string; all?: boolean; yes?: boolean },
        cmd: Command,
      ) => {
        const ctx = await contextFor(cmd);
        const method = methodArg.toUpperCase();
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
          throw new CliError(`Unknown method ${methodArg}`, 2, 'usage');
        }
        const query = pairs(opts.query);
        let result: unknown;
        if (method === 'GET') {
          result = opts.all ? await ctx.client.list(path, query) : await ctx.client.get(path, query);
        } else {
          let json: unknown;
          if (opts.data) {
            try {
              json = JSON.parse(opts.data);
            } catch {
              throw new CliError('--data is not valid JSON', 2, 'usage');
            }
          }
          const form = opts.field?.length ? pairs(opts.field) : undefined;
          await confirmAction(ctx, opts.yes, `send ${method} to Canvas`, [
            ['Request', `${method} ${ctx.client.url(path, query)}`],
            ['Body', form ? JSON.stringify(form) : json !== undefined ? JSON.stringify(json) : null],
          ]);
          result = await ctx.client.request(method, `${path}`, { query, form, json });
        }
        process.stdout.write(`${JSON.stringify(result ?? null, null, 2)}\n`);
      },
    );
}
