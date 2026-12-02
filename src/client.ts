// Canvas REST client. How a request proves who you are is up to the login method
// (see auth/); the client only makes sure credentials go to the Canvas origin and
// nowhere else, following redirects by hand so a file host never sees them.
import { openAsBlob, statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import type { CanvasAuth } from './auth/types.js';
import { CLI, VERSION } from './config.js';
import { AuthRequiredError, CanvasHttpError, CliError } from './errors.js';

export type QueryValue = string | number | boolean | null | undefined | (string | number)[];
export type Query = Record<string, QueryValue>;

export interface CanvasFile {
  id: string;
  display_name: string;
  filename?: string;
  size: number;
  url?: string;
  'content-type'?: string;
  updated_at?: string;
  modified_at?: string;
  folder_id?: string;
  locked_for_user?: boolean;
  lock_explanation?: string;
}

export interface ClientOptions {
  baseUrl: string;
  auth: CanvasAuth;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

interface SendInit {
  method: string;
  body?: BodyInit;
  contentType?: string;
  accept?: string;
  timeoutMs?: number;
}

interface RequestOptions {
  query?: Query;
  /** Sent as application/x-www-form-urlencoded, which every Canvas endpoint accepts. */
  form?: Query;
  json?: unknown;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const LOGIN_PATH = /^\/login(\/|$)/;
const NOT_LOGGED_IN = /unauthenticated|user authorization required|invalid access token/i;
const JSON_ACCEPT = 'application/json+canvas-string-ids, application/json';
const MAX_THROTTLE_RETRIES = 6;
const MAX_TRANSIENT_RETRIES = 3;

export function appendQuery(url: URL, query: Query = {}): void {
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    for (const v of Array.isArray(value) ? value : [value]) url.searchParams.append(key, String(v));
  }
}

export function encodeForm(form: Query): string {
  const url = new URL('http://x');
  appendQuery(url, form);
  return url.searchParams.toString();
}

/** The URL of the next page from a Link header, or null on the last page. */
export function nextLink(link: string | null): string | null {
  for (const part of (link ?? '').split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/i.exec(part);
    if (m) return m[1]!;
  }
  return null;
}

/** Canvas's error message from a response body, as short as it can be said. */
export function errorDetail(text: string): string {
  try {
    const data = JSON.parse(text.replace(/^while\(1\);/, '')) as {
      errors?: unknown;
      message?: string;
      error?: string;
    };
    const errors = data.errors;
    if (Array.isArray(errors)) {
      return errors
        .map((e) => (typeof e === 'string' ? e : (e as { message?: string })?.message))
        .filter(Boolean)
        .join('; ');
    }
    if (errors && typeof errors === 'object') {
      return Object.entries(errors as Record<string, unknown>)
        .map(([field, list]) => {
          const msgs = Array.isArray(list)
            ? list.map((e) => (typeof e === 'string' ? e : (e as { message?: string })?.message))
            : [String(list)];
          return `${field}: ${msgs.filter(Boolean).join(', ')}`;
        })
        .join('; ');
    }
    return data.message ?? data.error ?? '';
  } catch {
    return text
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
  }
}

const TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.json': 'application/json',
  '.ipynb': 'application/x-ipynb+json',
  '.py': 'text/x-python',
  '.java': 'text/x-java',
  '.c': 'text/x-c',
  '.cpp': 'text/x-c++',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
};

export function contentTypeFor(name: string): string {
  return TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';
}

export class CanvasClient {
  readonly origin: string;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;
  private renewTried = false;

  constructor(private readonly opts: ClientOptions) {
    this.origin = new URL(opts.baseUrl).origin;
    this.doFetch = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.timeoutMs = opts.timeoutMs ?? 60_000;
  }

  /** "/courses" → https://…/api/v1/courses; absolute URLs pass through. */
  url(pathOrUrl: string, query?: Query): string {
    let url: URL;
    if (/^https?:\/\//i.test(pathOrUrl)) url = new URL(pathOrUrl);
    else if (pathOrUrl.startsWith('/api/')) url = new URL(pathOrUrl, this.origin);
    else url = new URL(`/api/v1/${pathOrUrl.replace(/^\/+/, '')}`, this.origin);
    appendQuery(url, query);
    return url.toString();
  }

  get<T>(path: string, query?: Query): Promise<T> {
    return this.request<T>('GET', path, { query });
  }

  post<T>(path: string, body: RequestOptions = {}): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  put<T>(path: string, body: RequestOptions = {}): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  delete<T>(path: string, body: RequestOptions = {}): Promise<T> {
    return this.request<T>('DELETE', path, body);
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = this.url(path, opts.query);
    return this.withLogin(async () => (await this.requestOnce<T>(method.toUpperCase(), url, opts)).data);
  }

  /** Every page of a list endpoint (up to `max` items). */
  async list<T>(path: string, query: Query = {}, max = Infinity): Promise<T[]> {
    return this.withLogin(async () => {
      const items: T[] = [];
      let url: string | null = this.url(path, { per_page: 100, ...query });
      while (url && items.length < max) {
        const { data, res } = await this.requestOnce<unknown>('GET', url, {});
        if (!Array.isArray(data)) throw new CliError(`Expected a list from ${new URL(url).pathname}`);
        items.push(...(data as T[]));
        const next = nextLink(res.headers.get('link'));
        url = next && new URL(next).origin === this.origin ? next : null;
      }
      return items.slice(0, max);
    });
  }

  /** A file's body as a streaming Response. */
  async download(pathOrUrl: string): Promise<Response> {
    const url = this.url(pathOrUrl);
    return this.withLogin(async () => {
      let throttles = 0;
      let transients = 0;
      for (;;) {
        let res: Response;
        try {
          res = await this.send(url, { method: 'GET', accept: '*/*' });
        } catch (error) {
          if (error instanceof CliError || ++transients > MAX_TRANSIENT_RETRIES) throw this.networkError(error);
          await this.sleep(1000 * 2 ** transients);
          continue;
        }
        if (res.ok) return res;
        const text = await res.text().catch(() => '');
        const fromCanvas = new URL(res.url || url).origin === this.origin;
        if (res.status === 401 && fromCanvas) throw this.unauthorized(text, res, url);
        if (res.status === 403 && /rate limit exceeded/i.test(text) && ++throttles <= MAX_THROTTLE_RETRIES) {
          await this.sleep(500 * 2 ** throttles);
          continue;
        }
        if (res.status >= 500 && ++transients <= MAX_TRANSIENT_RETRIES) {
          await this.sleep(1000 * 2 ** transients);
          continue;
        }
        throw new CanvasHttpError(res.status, res.url || url, errorDetail(text));
      }
    });
  }

  /**
   * Canvas's three-step upload: ask Canvas where to send the file, send it there
   * (usually Instructure's file store, which gets no credentials), then read back the
   * file record. `initPath` is the endpoint that starts it, e.g.
   * /courses/1/assignments/2/submissions/self/files.
   */
  async uploadFile(initPath: string, filePath: string, extra: Query = {}): Promise<CanvasFile> {
    const size = statSync(filePath).size;
    const name = basename(filePath);
    const type = contentTypeFor(name);
    const init = await this.post<{
      upload_url?: string;
      upload_params?: Record<string, unknown>;
      file_param?: string;
    }>(initPath, { form: { name, size, content_type: type, on_duplicate: 'rename', ...extra } });
    if (!init?.upload_url) throw new CliError('Canvas did not say where to upload the file.');

    const form = new FormData();
    for (const [key, value] of Object.entries(init.upload_params ?? {})) form.append(key, String(value));
    // The file must be the last field.
    form.append(init.file_param ?? 'file', await openAsBlob(filePath, { type }), name);
    let res: Response;
    try {
      res = await this.send(init.upload_url, {
        method: 'POST',
        body: form,
        accept: 'application/json',
        timeoutMs: Math.max(this.timeoutMs, 30 * 60_000),
      });
    } catch (error) {
      throw this.networkError(error);
    }
    const text = await res.text();
    if (!res.ok) throw new CanvasHttpError(res.status, res.url || init.upload_url, errorDetail(text));
    let data: Partial<CanvasFile> & { location?: string } = {};
    try {
      data = JSON.parse(text.replace(/^while\(1\);/, ''));
    } catch {
      /* some stores answer with an empty body and a Location */
    }
    if (data.id && data.display_name) return data as CanvasFile;
    const location = data.location ?? res.headers.get('location');
    if (location) return this.get<CanvasFile>(location);
    if (data.id) return data as CanvasFile;
    throw new CliError(`Upload of ${name} finished, but Canvas didn't return the file.`);
  }

  private async withLogin<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof AuthRequiredError) || this.renewTried) throw error;
      this.renewTried = true;
      if (!(await this.opts.auth.renew())) throw error;
      return run();
    }
  }

  private async requestOnce<T>(
    method: string,
    url: string,
    opts: RequestOptions,
  ): Promise<{ data: T; res: Response }> {
    let body: string | undefined;
    let contentType: string | undefined;
    if (opts.form) {
      body = encodeForm(opts.form);
      contentType = 'application/x-www-form-urlencoded';
    } else if (opts.json !== undefined) {
      body = JSON.stringify(opts.json);
      contentType = 'application/json';
    }
    const idempotent = method === 'GET' || method === 'HEAD';
    let throttles = 0;
    let transients = 0;
    let csrfRetried = false;

    for (;;) {
      let res: Response;
      try {
        res = await this.send(url, { method, body, contentType, accept: JSON_ACCEPT });
      } catch (error) {
        // A write that may have reached Canvas is never sent twice.
        if (error instanceof CliError || !idempotent || ++transients > MAX_TRANSIENT_RETRIES)
          throw this.networkError(error);
        await this.sleep(1000 * 2 ** transients);
        continue;
      }
      const text = await res.text();

      if (res.status === 401) throw this.unauthorized(text, res, url);
      // Rejected before Canvas did anything, so any method can be retried.
      if (res.status === 403 && /rate limit exceeded/i.test(text)) {
        if (++throttles > MAX_THROTTLE_RETRIES)
          throw new CanvasHttpError(403, url, 'Canvas is rate-limiting requests; wait a minute and try again');
        const retryAfter = Number(res.headers.get('retry-after'));
        await this.sleep(Math.max(retryAfter * 1000 || 0, 500 * 2 ** throttles));
        continue;
      }
      if (res.status === 422 && !idempotent && !csrfRetried && /authenticity|csrf/i.test(text)) {
        csrfRetried = true;
        await this.renewCsrf();
        continue;
      }
      if (res.status >= 500 && idempotent && ++transients <= MAX_TRANSIENT_RETRIES) {
        await this.sleep(1000 * 2 ** transients);
        continue;
      }
      if (!res.ok) throw new CanvasHttpError(res.status, url, errorDetail(text));

      const type = res.headers.get('content-type') ?? '';
      if (!type.includes('json')) {
        // Canvas serves its login page instead of JSON when the session is gone.
        if (/<!doctype html|<html/i.test(text.slice(0, 1000))) throw new AuthRequiredError();
        return { data: text as T, res };
      }
      const json = text.replace(/^while\(1\);/, '').trim();
      return { data: (json ? JSON.parse(json) : undefined) as T, res };
    }
  }

  /** One HTTP exchange, following redirects by hand so credentials stay with Canvas. */
  private async send(url: string, init: SendInit): Promise<Response> {
    let current = new URL(url);
    let { method, body, contentType } = init;
    for (let hop = 0; ; hop++) {
      const headers: Record<string, string> = {
        Accept: init.accept ?? '*/*',
        'User-Agent': `${CLI}/${VERSION}`,
      };
      const toCanvas = current.origin === this.origin;
      if (toCanvas) Object.assign(headers, this.opts.auth.headers(current, method));
      if (body !== undefined && contentType) headers['Content-Type'] = contentType;

      // The timeout covers waiting for the response headers; a big file may stream for longer.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? this.timeoutMs);
      let res: Response;
      try {
        res = await this.doFetch(current, { method, headers, body, redirect: 'manual', signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (toCanvas) this.opts.auth.absorb(current, res.headers.getSetCookie?.() ?? []);

      const location = res.headers.get('location');
      if (!REDIRECTS.has(res.status) || !location) return res;
      if (hop >= 8) throw new CliError(`Too many redirects from ${current.pathname}`);
      void res.body?.cancel().catch(() => {});
      const next = new URL(location, current);
      if (next.origin === this.origin && LOGIN_PATH.test(next.pathname)) throw new AuthRequiredError();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        contentType = undefined;
      }
      current = next;
    }
  }

  private unauthorized(text: string, res: Response, url: string): CliError {
    const type = res.headers.get('content-type') ?? '';
    if (NOT_LOGGED_IN.test(text) || !type.includes('json')) return new AuthRequiredError();
    return new CanvasHttpError(401, url, errorDetail(text) || "you don't have access to this");
  }

  private networkError(error: unknown): CliError {
    if (error instanceof CliError) return error;
    const cause = (error as { cause?: { code?: string } })?.cause?.code;
    const message = (error as Error)?.name === 'AbortError' ? 'timed out' : (cause ?? (error as Error)?.message);
    return new CliError(`Couldn't reach Canvas (${message}).`, 1, 'network');
  }

  /** Any Canvas response to a browser session carries a fresh _csrf_token cookie. */
  private async renewCsrf(): Promise<void> {
    try {
      const res = await this.send(this.url('/users/self'), { method: 'GET', accept: JSON_ACCEPT });
      await res.body?.cancel();
    } catch {
      /* the retried write will report the problem */
    }
  }
}
