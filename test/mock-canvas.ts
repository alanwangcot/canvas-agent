// A fake Canvas and a fake school SSO (OpenID Connect-style), on two different
// hosts like the real ones: Canvas on 127.0.0.1, the SSO (which also plays
// Instructure's file store) on localhost. Canvas also takes an API access token.
// All data is invented.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';

export interface Recorded {
  host: 'canvas' | 'sso';
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
}

export interface MockCanvas {
  canvasUrl: string;
  ssoUrl: string;
  /** The one access token Canvas accepts. */
  apiToken: string;
  /** Another address of the same Canvas, whose sign-in finishes on canvasUrl. */
  aliasUrl: string;
  requests: Recorded[];
  submissions: Record<string, string | string[]>[];
  uploads: { name: string; size: number; cookie: string | undefined }[];
  /** Every other write the CLI made: method, API path (after /api/v1) and fields. */
  writes: { method: string; path: string; fields: Record<string, unknown> }[];
  /** When true the SSO's sign-in form fills itself in, standing in for the human. */
  autoSignIn: boolean;
  expireCanvasSessions(): void;
  expireSsoSessions(): void;
  close(): Promise<void>;
}

const token = () => randomBytes(18).toString('base64'); // has + / =, like Canvas's

function cookies(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(/;\s*/)
      .filter(Boolean)
      .map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]),
  );
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function formFields(body: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(body)) {
    const prev = out[k];
    out[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
  }
  return out;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(text);
}

function redirect(res: ServerResponse, location: string, setCookie: string[] = []) {
  res.writeHead(302, { Location: location, ...(setCookie.length ? { 'Set-Cookie': setCookie } : {}) });
  res.end();
}

const listen = (server: Server, host: string) =>
  new Promise<number>((resolve) => server.listen(0, host, () => resolve((server.address() as AddressInfo).port)));

const COURSES = [
  { id: '101', name: 'Data Structures', course_code: 'CSC201', term: { name: 'Fall 2026' }, enrollments: [{ type: 'student' }] },
  { id: '102', name: 'Academic Writing', course_code: 'ENG101', term: { name: 'Fall 2026' }, enrollments: [{ type: 'student' }] },
  { id: '103', name: 'Linear Algebra', course_code: 'MAT201', term: { name: 'Fall 2026' }, enrollments: [{ type: 'student' }] },
];

const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

const ASSIGNMENTS: Record<string, unknown[]> = {
  '101': [
    {
      id: '501',
      course_id: '101',
      name: 'Lab 3: Linked Lists',
      description: '<p>Implement a <strong>doubly</strong> linked list.</p>',
      due_at: inDays(3),
      points_possible: 10,
      submission_types: ['online_upload'],
      allowed_extensions: ['pdf', 'zip'],
      allowed_attempts: -1,
      html_url: 'https://example.invalid/courses/101/assignments/501',
    },
    {
      id: '502',
      course_id: '101',
      name: 'Reflection',
      due_at: inDays(5),
      points_possible: 5,
      submission_types: ['online_text_entry'],
    },
  ],
  '102': [],
  '103': [],
};

export async function startMockCanvas(): Promise<MockCanvas> {
  const canvas = createServer();
  const sso = createServer();
  const alias = createServer();
  const canvasPort = await listen(canvas, '127.0.0.1');
  const ssoPort = await listen(sso, 'localhost');
  const aliasPort = await listen(alias, '127.0.0.1');
  const canvasUrl = `http://127.0.0.1:${canvasPort}`;
  const ssoUrl = `http://localhost:${ssoPort}`;
  const aliasUrl = `http://127.0.0.1:${aliasPort}`;
  alias.on('request', (req, res) => {
    if (req.url?.startsWith('/login')) return redirect(res, `${canvasUrl}/login`);
    send(res, 404, { errors: [{ message: 'not found' }] });
  });

  const sessions = new Map<string, string>(); // session id → csrf token
  const pending = new Map<string, string>(); // pre-login session id → OIDC state
  const ssoSessions = new Set<string>();
  const codes = new Set<string>();
  const files = new Map<string, { name: string; size: number; bytes: Buffer }>();
  files.set('900', { name: 'Week 1 slides.pdf', size: 11, bytes: Buffer.from('%PDF-fake-1') });

  const mock: MockCanvas = {
    canvasUrl,
    ssoUrl,
    apiToken: 'mock-token-1234',
    aliasUrl,
    requests: [],
    submissions: [],
    uploads: [],
    writes: [],
    autoSignIn: true,
    expireCanvasSessions: () => sessions.clear(),
    expireSsoSessions: () => ssoSessions.clear(),
    close: () =>
      new Promise((resolve) => {
        for (const server of [canvas, sso, alias]) server.closeAllConnections();
        canvas.close(() => sso.close(() => alias.close(() => resolve())));
      }),
  };

  const csrfCookie = (t: string) => `_csrf_token=${encodeURIComponent(t)}; path=/`;

  canvas.on('request', async (req, res) => {
    const url = new URL(req.url ?? '/', canvasUrl);
    mock.requests.push({ host: 'canvas', method: req.method ?? 'GET', path: url.pathname + url.search, headers: req.headers });
    const sid = cookies(req)._normandy_session;
    const csrf = sid ? sessions.get(sid) : undefined;
    const authorization = req.headers.authorization;
    const bearer = authorization === `Bearer ${mock.apiToken}`;
    if (authorization && !bearer) return send(res, 401, { errors: [{ message: 'Invalid access token.' }] });
    const loggedIn = csrf !== undefined || bearer;

    if (url.pathname === '/login') return redirect(res, '/login/openid_connect');
    if (url.pathname === '/login/openid_connect') {
      const pre = token();
      const state = token();
      pending.set(pre, state);
      const authorize = new URL('/authorize', ssoUrl);
      authorize.searchParams.set('state', state);
      authorize.searchParams.set('redirect_uri', `${canvasUrl}/login/oauth2/callback`);
      return redirect(res, authorize.toString(), [`_normandy_session=${encodeURIComponent(pre)}; path=/; HttpOnly`]);
    }
    if (url.pathname === '/login/oauth2/callback') {
      const pre = sid ? decodeURIComponent(sid) : '';
      const code = url.searchParams.get('code') ?? '';
      // Like Canvas: the state must match the session that started the login.
      if (!pre || pending.get(pre) !== url.searchParams.get('state') || !codes.delete(code)) {
        return send(res, 400, '<html>Login failed: invalid state</html>');
      }
      pending.delete(pre);
      const fresh = randomBytes(12).toString('hex');
      const t = token();
      sessions.set(fresh, t);
      return redirect(res, '/?login_success=1', [`_normandy_session=${fresh}; path=/; HttpOnly`, csrfCookie(t)]);
    }
    if (url.pathname === '/') {
      if (csrf === undefined) return redirect(res, '/login');
      // Like Canvas: every page tells its scripts who is logged in.
      const env = '<script>window.ENV = { current_user_id: "42" };</script>';
      return send(res, 200, `<html><head>${env}</head><body>Dashboard</body></html>`, { 'Set-Cookie': csrfCookie(csrf) });
    }
    if (url.pathname.startsWith('/files/') && url.pathname.endsWith('/download')) {
      if (!loggedIn) return redirect(res, '/login');
      const id = url.pathname.split('/')[2]!;
      return redirect(res, `${ssoUrl}/blob/${id}?sig=abc`);
    }
    if (!url.pathname.startsWith('/api/v1/')) return send(res, 404, { errors: [{ message: 'not found' }] });

    if (!loggedIn) {
      return send(res, 401, { status: 'unauthenticated', errors: [{ message: 'user authorization required' }] }, {
        'Set-Cookie': csrfCookie(token()),
      });
    }
    const body = req.method === 'GET' ? '' : await readBody(req);
    // Like Canvas: a token needs no CSRF token; a browser session does.
    if (req.method !== 'GET' && !bearer && req.headers['x-csrf-token'] !== csrf) {
      return send(res, 422, { errors: [{ message: 'Invalid authenticity token' }] });
    }
    const path = url.pathname.slice('/api/v1'.length);
    let m: RegExpExecArray | null;

    if (path === '/users/self') return send(res, 200, { id: '42', name: 'Test Student' });
    if (path === '/users/self/profile')
      return send(res, 200, { id: '42', name: 'Test Student', login_id: 'tstudent', primary_email: 'student@example.invalid', time_zone: 'America/Denver' });
    if (path === '/courses') {
      const page = Number(url.searchParams.get('page') ?? '1');
      const per = 2;
      const slice = COURSES.slice((page - 1) * per, page * per);
      const headers: Record<string, string> = {};
      if (page * per < COURSES.length) {
        const next = new URL(url);
        next.searchParams.set('page', String(page + 1));
        headers.Link = `<${next}>; rel="next", <${url}>; rel="current"`;
      }
      return send(res, 200, slice, headers);
    }
    if ((m = /^\/courses\/(\d+)$/.exec(path))) {
      const course = COURSES.find((c) => c.id === m![1]);
      return course ? send(res, 200, course) : send(res, 404, { errors: [{ message: 'The specified resource does not exist.' }] });
    }
    if ((m = /^\/courses\/(\d+)\/assignments$/.exec(path))) return send(res, 200, ASSIGNMENTS[m[1]!] ?? []);
    if ((m = /^\/courses\/(\d+)\/assignments\/(\d+)$/.exec(path))) {
      const a = (ASSIGNMENTS[m[1]!] ?? []).find((x) => (x as { id: string }).id === m![2]);
      return a ? send(res, 200, a) : send(res, 404, { errors: [{ message: 'The specified resource does not exist.' }] });
    }
    if ((m = /^\/courses\/(\d+)\/assignments\/(\d+)\/submissions\/self\/files$/.exec(path)) && req.method === 'POST') {
      const fields = formFields(body);
      const uploadToken = randomBytes(6).toString('hex');
      return send(res, 200, {
        upload_url: `${ssoUrl}/upload/${uploadToken}`,
        upload_params: { filename: fields.name, content_type: fields.content_type },
        file_param: 'file',
      });
    }
    if ((m = /^\/courses\/(\d+)\/assignments\/(\d+)\/submissions$/.exec(path)) && req.method === 'POST') {
      const fields = formFields(body);
      mock.submissions.push(fields);
      return send(res, 201, {
        id: '7001',
        attempt: mock.submissions.length,
        submitted_at: new Date().toISOString(),
        workflow_state: 'submitted',
        submission_type: fields['submission[submission_type]'],
      });
    }
    const fileJson = (id: string) => {
      const f = files.get(id)!;
      return {
        id,
        display_name: f.name,
        size: f.size,
        folder_id: '2',
        url: `${canvasUrl}/files/${id}/download?download_frd=1&verifier=v`,
        updated_at: '2026-11-01T08:00:00Z',
      };
    };
    if ((m = /^\/files\/(\d+)$/.exec(path))) {
      if (!files.has(m[1]!)) return send(res, 404, { errors: [{ message: 'The specified resource does not exist.' }] });
      return send(res, 200, fileJson(m[1]!));
    }

    // Everything below only records writes and answers with plausible Canvas shapes.
    if (req.method !== 'GET') {
      const fields = (req.headers['content-type'] ?? '').includes('json') ? JSON.parse(body || '{}') : formFields(body);
      mock.writes.push({ method: req.method ?? '', path, fields });
    }
    const notFound = () => send(res, 404, { errors: [{ message: 'The specified resource does not exist.' }] });
    const unauthorized = () => send(res, 401, { status: 'unauthorized', errors: [{ message: 'user not authorized to perform that action' }] });
    const announcement = {
      id: '301',
      title: 'Midterm room change',
      posted_at: inDays(-1),
      context_code: 'course_101',
      read_state: 'unread',
      user_name: 'Dr. Smith',
      message: '<p>Room <b>B5-101</b></p>',
      attachments: [{ id: '900', display_name: 'Week 1 slides.pdf', size: 11 }],
    };
    const topic = {
      id: '401',
      title: 'Week 1 intro',
      message: '<p>Introduce yourself</p>',
      discussion_subentry_count: 2,
      unread_count: 1,
      last_reply_at: inDays(-2),
      posted_at: inDays(-5),
    };
    const conversation = {
      id: '601',
      subject: 'Question about lab',
      workflow_state: 'unread',
      last_message_at: inDays(-1),
      last_message: 'See you in office hours',
      context_name: 'Data Structures',
      participants: [
        { id: '42', name: 'Test Student' },
        { id: '9', name: 'Dr. Smith' },
      ],
    };
    const people = [
      { id: '7', name: 'Alex Student', enrollments: [{ type: 'StudentEnrollment' }] },
      { id: '8', name: 'Sam Student', enrollments: [{ type: 'StudentEnrollment' }] },
      { id: '9', name: 'Dr. Smith', enrollments: [{ type: 'TeacherEnrollment' }] },
    ];
    const route = `${req.method} ${path}`;
    switch (route) {
      case 'GET /users/self/enrollments':
        return send(res, 200, [
          { course_id: '101', type: 'StudentEnrollment', grades: { current_score: 88.5, current_grade: 'A-' } },
          { course_id: '102', type: 'StudentEnrollment', grades: { current_score: null, current_grade: null } },
        ]);
      case 'GET /courses/101/assignments/501/submissions/self':
        return send(res, 200, {
          attempt: 0,
          workflow_state: 'unsubmitted',
          submission_comments: [{ author_name: 'Dr. Smith', comment: 'Remember the tests', created_at: inDays(-1) }],
        });
      case 'PUT /courses/101/assignments/501/submissions/self':
        return send(res, 200, { id: '7001', workflow_state: 'unsubmitted' });
      case 'GET /planner/items':
        return send(res, 200, [
          {
            plannable_type: 'assignment',
            plannable_id: '501',
            plannable_date: inDays(3),
            course_id: '101',
            context_name: 'Data Structures',
            plannable: { id: '501', title: 'Lab 3: Linked Lists', due_at: inDays(3) },
            submissions: { submitted: false, missing: false },
            planner_override: null,
          },
          {
            plannable_type: 'planner_note',
            plannable_id: '77',
            plannable_date: inDays(1),
            plannable: { id: '77', title: 'Buy notebook', todo_date: inDays(1) },
            submissions: false,
            planner_override: null,
          },
        ]);
      case 'GET /planner/overrides':
        return send(res, 200, []);
      case 'POST /planner/overrides':
        return send(res, 200, { id: '5', plannable_type: 'assignment', plannable_id: '501', marked_complete: true });
      case 'POST /planner_notes':
        return send(res, 200, { id: '78', title: formFields(body).title, todo_date: formFields(body).todo_date });
      case 'GET /announcements':
        return send(res, 200, url.searchParams.getAll('context_codes[]').includes('course_101') ? [announcement] : []);
      case 'GET /courses/101/discussion_topics':
        return send(res, 200, url.searchParams.get('only_announcements') ? [announcement] : [topic]);
      case 'GET /courses/101/discussion_topics/301':
        return send(res, 200, announcement);
      case 'GET /courses/101/discussion_topics/401':
        return send(res, 200, topic);
      case 'GET /courses/101/discussion_topics/401/view':
        return send(res, 200, {
          participants: [
            { id: '42', display_name: 'Test Student' },
            { id: '7', display_name: 'Alex Student' },
          ],
          view: [
            { id: '1', user_id: '7', created_at: inDays(-3), message: '<p>Hi all</p>', replies: [{ id: '2', user_id: '42', created_at: inDays(-2), message: '<p>Hello!</p>' }] },
          ],
        });
      case 'POST /courses/101/discussion_topics/401/entries':
      case 'POST /courses/101/discussion_topics/401/entries/1/replies':
        return send(res, 201, { id: '3', message: formFields(body).message });
      case 'PUT /courses/101/discussion_topics/301/read':
      case 'PUT /courses/101/discussion_topics/401/read_all':
        res.writeHead(204);
        return res.end();
      case 'GET /courses/101/pages':
        return send(res, 200, [{ url: 'syllabus', title: 'Syllabus', updated_at: inDays(-30), front_page: true }]);
      case 'GET /courses/101/pages/syllabus':
      case 'GET /courses/101/front_page':
        return send(res, 200, { url: 'syllabus', title: 'Syllabus', body: '<h1>Syllabus</h1><p>Grading: 40% exam</p>', updated_at: inDays(-30) });
      case 'GET /courses/101/folders':
        return send(res, 200, [
          { id: '1', full_name: 'course files' },
          { id: '2', full_name: 'course files/Week 1' },
        ]);
      case 'GET /courses/101/files':
        return send(res, 200, [fileJson('900')]);
      case 'GET /courses/102/files':
      case 'GET /courses/102/folders':
        return unauthorized();
      case 'GET /courses/102/modules':
        return send(res, 200, [{ id: '21', name: 'Unit 1', items: [{ id: '1', type: 'File', title: 'Slides', content_id: '900' }] }]);
      case 'GET /courses/101/modules':
        return send(res, 200, [
          {
            id: '11',
            name: 'Week 1',
            items: [
              { id: '1', type: 'SubHeader', title: 'Readings' },
              { id: '2', type: 'File', title: 'Week 1 slides', content_id: '900', completion_requirement: { type: 'must_view', completed: false } },
              { id: '3', type: 'Assignment', title: 'Lab 3', content_id: '501', content_details: { due_at: inDays(3) } },
            ],
          },
          { id: '12', name: 'Week 2' },
        ]);
      case 'GET /courses/101/modules/12/items':
        return send(res, 200, [{ id: '4', type: 'Page', title: 'Syllabus', page_url: 'syllabus' }]);
      case 'GET /courses/101/users':
        return send(res, 200, people);
      case 'GET /search/recipients': {
        const q = (url.searchParams.get('search') ?? '').toLowerCase();
        return send(res, 200, people.filter((p) => p.name.toLowerCase().includes(q)).map(({ id, name }) => ({ id, name, type: 'user' })));
      }
      case 'GET /conversations':
        return send(res, 200, [conversation]);
      case 'GET /conversations/601':
        // Reading a conversation must not mark it read behind your back.
        if (url.searchParams.get('auto_mark_as_read') !== 'false') return send(res, 400, { errors: [{ message: 'test: expected auto_mark_as_read=false' }] });
        return send(res, 200, { ...conversation, messages: [{ id: '1', created_at: inDays(-1), body: 'See you in office hours', author_id: '9' }] });
      case 'POST /conversations':
        return send(res, 201, [{ id: '602' }]);
      case 'POST /conversations/601/add_message':
        return send(res, 201, { id: '601' });
      default:
        return notFound();
    }
  });

  sso.on('request', async (req, res) => {
    const url = new URL(req.url ?? '/', ssoUrl);
    mock.requests.push({ host: 'sso', method: req.method ?? 'GET', path: url.pathname + url.search, headers: req.headers });
    const finish = (redirectUri: string, state: string, setCookie: string[] = []) => {
      const code = randomBytes(8).toString('hex');
      codes.add(code);
      const back = new URL(redirectUri);
      back.searchParams.set('code', code);
      back.searchParams.set('state', state);
      return redirect(res, back.toString(), setCookie);
    };

    if (url.pathname === '/authorize') {
      const state = url.searchParams.get('state') ?? '';
      const redirectUri = url.searchParams.get('redirect_uri') ?? '';
      if (ssoSessions.has(cookies(req).sso_session ?? '')) return finish(redirectUri, state);
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return send(
        res,
        200,
        `<!doctype html><html><body><h1>School SSO (mock)</h1>
<form method="post" action="/signin">
<input name="username"><input name="password" type="password">
<input type="hidden" name="state" value="${esc(state)}"><input type="hidden" name="redirect_uri" value="${esc(redirectUri)}">
<button>Sign in</button></form>
${mock.autoSignIn ? `<script>setTimeout(() => { document.querySelector('[name=username]').value = 'student'; document.querySelector('[name=password]').value = 'pw'; document.forms[0].submit(); }, 300);</script>` : ''}
</body></html>`,
      );
    }
    if (url.pathname === '/signin' && req.method === 'POST') {
      const fields = formFields(await readBody(req));
      const s = randomBytes(12).toString('hex');
      ssoSessions.add(s);
      // A session cookie, as SSO servers usually set: gone when the browser closes.
      return finish(String(fields.redirect_uri), String(fields.state), [`sso_session=${s}; path=/; HttpOnly`]);
    }
    if (url.pathname.startsWith('/upload/') && req.method === 'POST') {
      const form = await new Request('http://upload.invalid', {
        method: 'POST',
        headers: { 'content-type': req.headers['content-type'] ?? '' },
        body: Readable.toWeb(req) as unknown as ReadableStream,
        duplex: 'half',
      } as RequestInit).formData();
      const file = form.get('file') as File;
      const bytes = Buffer.from(await file.arrayBuffer());
      const id = String(950 + mock.uploads.length);
      files.set(id, { name: file.name, size: bytes.length, bytes });
      mock.uploads.push({ name: file.name, size: bytes.length, cookie: req.headers.cookie });
      // Like Instructure's file store: where to read the file record back.
      return send(res, 201, { id, location: `${canvasUrl}/api/v1/files/${id}` });
    }
    if (url.pathname.startsWith('/blob/')) {
      const f = files.get(url.pathname.split('/')[2]!);
      if (!f) return send(res, 404, 'missing');
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(f.bytes.length) });
      return res.end(f.bytes);
    }
    return send(res, 404, 'not found');
  });

  return mock;
}
