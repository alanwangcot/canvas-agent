// The whole CLI against the mock Canvas and SSO: the browser login, then real
// commands as separate processes, the way a person or an agent runs them.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockCanvas, type MockCanvas } from './mock-canvas.js';

const BROWSER =
  process.env.CANVAS_AGENT_TEST_BROWSER ??
  [
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => existsSync(p));

const ROOT = join(import.meta.dirname, '..');

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

let mock: MockCanvas;
let work: string;
const homes: string[] = [];

/** A fresh, empty CANVAS_AGENT_HOME: no login, no remembered Canvas. */
function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'canvas-agent-home-'));
  homes.push(home);
  return home;
}

/** Runs the built CLI as its own process, the way a person or an agent runs it. */
function cli(home: string, args: string[], opts: { env?: Record<string, string>; input?: string } = {}): Promise<Run> {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.CANVAS_BASE_URL;
  delete env.CANVAS_TOKEN;
  Object.assign(env, { CANVAS_AGENT_HOME: home, CANVAS_AGENT_REFRESH_TIMEOUT_MS: '6000' }, opts.env);
  return new Promise<Run>((resolve) => {
    const child = execFile(process.execPath, [join(ROOT, 'dist/cli.js'), ...args], { cwd: work, timeout: 90_000, env }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }),
    );
    child.stdin?.end(opts.input ?? '');
  });
}

const loginFile = (home: string, kind: 'session' | 'token') =>
  join(home, `${kind}-127.0.0.1_${new URL(mock.canvasUrl).port}.json`);

beforeAll(async () => {
  execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'ignore' });
  mock = await startMockCanvas();
  work = mkdtempSync(join(tmpdir(), 'canvas-agent-work-'));
});

afterAll(async () => {
  await mock?.close();
  for (const dir of [...homes, work]) if (dir) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!BROWSER)('canvas-agent end to end (mock Canvas + SSO, real browser)', () => {
  let home: string;
  const run = (args: string[]) =>
    cli(home, args, { env: { CANVAS_AGENT_BROWSER: BROWSER!, CANVAS_AGENT_HEADLESS_LOGIN: '1' } });
  const sessionFile = () => loginFile(home, 'session');

  beforeAll(() => {
    home = newHome();
  });

  it('asks which Canvas to log in to before anything else (exit 4)', async () => {
    const r = await run(['courses']);
    expect(r.code).toBe(4);
    expect(r.stderr).toMatch(/canvas-agent login <your Canvas address>/);
  });

  it("logs in through the school's SSO in a browser, saves a private session and remembers the Canvas", async () => {
    const r = await run(['login', mock.canvasUrl]);
    expect(r.stderr + r.stdout).toMatch(/Logged in to .* as Test Student/);
    expect(r.code).toBe(0);
    const file = sessionFile();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { cookies: { name: string; domain: string }[] };
    const names = saved.cookies.map((c) => `${c.domain}:${c.name}`);
    expect(names).toContain('127.0.0.1:_normandy_session');
    expect(names).toContain('127.0.0.1:_csrf_token');
    expect(names).toContain('localhost:sso_session');
    expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'))).toEqual({ baseUrl: mock.canvasUrl });
  });

  it('logging in again reuses the saved session without a browser', async () => {
    const before = mock.requests.filter((r) => r.host === 'sso').length;
    const r = await run(['login']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Already logged in/);
    expect(mock.requests.filter((r) => r.host === 'sso').length).toBe(before);
  });

  it('carries on with the Canvas address the sign-in finished at', async () => {
    const aliasHome = newHome();
    const r = await cli(aliasHome, ['login', mock.aliasUrl], { env: { CANVAS_AGENT_BROWSER: BROWSER!, CANVAS_AGENT_HEADLESS_LOGIN: '1' } });
    expect(r.code).toBe(0);
    expect(r.stderr).toContain(`The sign-in finished at ${mock.canvasUrl}`);
    expect(r.stdout).toContain(`Logged in to ${mock.canvasUrl} as Test Student`);
    expect(existsSync(loginFile(aliasHome, 'session'))).toBe(true);
    expect(JSON.parse(readFileSync(join(aliasHome, 'config.json'), 'utf8'))).toEqual({ baseUrl: mock.canvasUrl });
    const who = await cli(aliasHome, ['whoami', '--json']);
    expect(who.code).toBe(0);
    expect(JSON.parse(who.stdout)).toMatchObject({ base_url: mock.canvasUrl });
  });

  it('reads every page of a list', async () => {
    const r = await run(['courses', '--json']);
    expect(r.code).toBe(0);
    // The first command asked Canvas for the profile's time zone and remembered it.
    expect(JSON.parse(readFileSync(join(home, 'config.json'), 'utf8')).timeZones).toEqual({ [mock.canvasUrl]: 'America/Denver' });
    expect((JSON.parse(r.stdout) as { code: string }[]).map((c) => c.code)).toEqual(['CSC201', 'ENG101', 'MAT201']);
  });

  it('finds courses and assignments by name', async () => {
    const r = await run(['assignments', 'show', 'csc201', 'linked lists', '--json']);
    expect(r.code).toBe(0);
    const a = JSON.parse(r.stdout) as { id: string; description_markdown: string };
    expect(a.id).toBe('501');
    expect(a.description_markdown).toBe('Implement a **doubly** linked list.');
  });

  it('without --yes, shows the submission and sends nothing (exit 3)', async () => {
    writeFileSync(join(work, 'lab3.pdf'), '%PDF-1.4 my lab');
    const writesBefore = mock.requests.filter((r) => r.method !== 'GET').length;
    const r = await run(['assignments', 'submit', 'CSC201', '501', '--file', 'lab3.pdf', '--json']);
    expect(r.code).toBe(3);
    expect(r.stderr).toMatch(/About to submit an assignment/);
    expect(JSON.parse(r.stdout)).toMatchObject({ needs_confirmation: true, details: { Files: 'lab3.pdf (15 B)' } });
    expect(mock.requests.filter((r) => r.method !== 'GET').length).toBe(writesBefore);
  });

  it('refuses a file type the assignment does not take', async () => {
    writeFileSync(join(work, 'notes.txt'), 'hi');
    const r = await run(['assignments', 'submit', 'CSC201', '501', '--file', 'notes.txt', '--yes']);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/only takes pdf, zip/);
  });

  it('with --yes, uploads the file (no Canvas cookies to the file store) and submits with the CSRF token', async () => {
    const r = await run(['assignments', 'submit', 'CSC201', '501', '--file', 'lab3.pdf', '--comment', 'Done!', '--yes', '--json']);
    expect(r.stderr).not.toMatch(/error/i);
    expect(r.code).toBe(0);
    expect(mock.uploads).toEqual([{ name: 'lab3.pdf', size: 15, cookie: undefined }]);
    expect(mock.submissions).toHaveLength(1);
    expect(mock.submissions[0]).toMatchObject({
      'submission[submission_type]': 'online_upload',
      'submission[file_ids][]': '950',
      'comment[text_comment]': 'Done!',
    });
    expect(JSON.parse(r.stdout)).toMatchObject({ submitted: true, file_ids: ['950'] });
  });

  it('submits a text entry as HTML', async () => {
    const r = await run(['assignments', 'submit', '101', 'Reflection', '--text', 'Line one\n\nA <b> tag', '-y']);
    expect(r.code).toBe(0);
    expect(mock.submissions.at(-1)).toMatchObject({
      'submission[submission_type]': 'online_text_entry',
      'submission[body]': '<p>Line one</p>\n<p>A &lt;b&gt; tag</p>',
    });
  });

  it('downloads a file through a redirect to another host without sending it Canvas cookies', async () => {
    const r = await run(['files', 'download', `${mock.canvasUrl}/courses/101/files/900`, '-o', 'dl']);
    expect(r.code).toBe(0);
    expect(readFileSync(join(work, 'dl', 'Week 1 slides.pdf'), 'utf8')).toBe('%PDF-fake-1');
    const blob = mock.requests.find((q) => q.path.startsWith('/blob/900'))!;
    expect(blob.headers.cookie).toBeUndefined();
  });

  it.each([
    ['whoami'],
    ['courses', '--all'],
    ['grades'],
    ['grades', 'CSC201'],
    ['people', 'CSC201'],
    ['modules', 'CSC201'],
    ['assignments'],
    ['assignments', 'CSC201', '--all'],
    ['assignments', 'list', '--pending'],
    ['todo'],
    ['announcements'],
    ['announcements', 'show', 'CSC201', 'midterm'],
    ['discussions', 'CSC201'],
    ['discussions', 'show', 'CSC201', '401'],
    ['pages', 'CSC201'],
    ['pages', 'show', 'CSC201', 'front'],
    ['pages', 'show', 'CSC201', 'Syllabus'],
    ['files', 'CSC201'],
    ['files', 'ENG101'],
    ['inbox'],
    ['inbox', 'show', '601'],
    ['api', 'GET', '/courses', '--all'],
  ])('reads, as text and as JSON: %s %s %s %s', async (...args: string[]) => {
    const writes = mock.writes.length;
    for (const extra of [[], ['--json']]) {
      const r = await run([...args, ...extra]);
      expect(r.stderr).toBe('');
      expect(r.code).toBe(0);
      if (extra.length) expect(() => JSON.parse(r.stdout)).not.toThrow();
      else expect(r.stdout.trim()).not.toBe('');
    }
    expect(mock.writes.length).toBe(writes);
  });

  it('shows what text commands are for', async () => {
    expect((await run(['assignments'])).stdout).toMatch(/Lab 3: Linked Lists .*not submitted/);
    expect((await run(['discussions', 'show', 'CSC201', 'week 1'])).stdout).toMatch(/Alex Student.*\n\s+Hi all[\s\S]*Test Student.*\n\s+Hello!/);
    expect((await run(['modules', 'CSC201'])).stdout).toMatch(/\[File\] Week 1 slides.*→ file 900[\s\S]*## Week 2\n.*page syllabus/);
    expect((await run(['files', 'ENG101'])).stdout).toMatch(/hides its Files page/);
    expect((await run(['grades'])).stdout).toMatch(/CSC201 – Data Structures\s+88.5%\s+A-/);
  });

  it('marks to-dos and adds notes without asking: private and undoable', async () => {
    const r = await run(['todo', 'done', 'assignment:501']);
    expect(r.code).toBe(0);
    expect(mock.writes.at(-1)).toMatchObject({ method: 'POST', path: '/planner/overrides', fields: { plannable_id: '501', marked_complete: 'true' } });
    const n = await run(['todo', 'add', 'Buy notebook', '--date', '2026-12-10', '--course', 'CSC201']);
    expect(n.code).toBe(0);
    expect(mock.writes.at(-1)).toMatchObject({
      path: '/planner_notes',
      fields: { title: 'Buy notebook', course_id: '101', todo_date: '2026-12-11T06:59:00.000Z' },
    });
    expect((await run(['todo', 'add', 'Bad day', '--date', '2026-02-30'])).code).toBe(2);
    expect((await run(['todo', 'done', 'bogus'])).code).toBe(2);
  });

  it.each([
    [['discussions', 'reply', 'CSC201', 'week 1', 'Hi, I am Test.'], 'POST', '/courses/101/discussion_topics/401/entries', { message: '<p>Hi, I am Test.</p>' }],
    [['discussions', 'reply', 'CSC201', '401', 'Agreed', '--entry', '1'], 'POST', '/courses/101/discussion_topics/401/entries/1/replies', { message: '<p>Agreed</p>' }],
    [['assignments', 'comment', 'CSC201', '501', 'Uploaded the right file now'], 'PUT', '/courses/101/assignments/501/submissions/self', { 'comment[text_comment]': 'Uploaded the right file now' }],
    [['inbox', 'send', '--to', 'smith', '--subject', 'Lab 3', '--body', 'Can I get an extension?', '--course', 'CSC201'], 'POST', '/conversations', { 'recipients[]': '9', subject: 'Lab 3', context_code: 'course_101' }],
    [['inbox', 'reply', '601', 'Thanks!'], 'POST', '/conversations/601/add_message', { body: 'Thanks!' }],
    [['api', 'PUT', '/courses/101/discussion_topics/401/read_all'], 'PUT', '/courses/101/discussion_topics/401/read_all', {}],
  ])('asks before changes others can see, then makes them: %s', async (args, method, path, fields) => {
    const writes = mock.writes.length;
    const dry = await run(args as string[]);
    expect(dry.code).toBe(3);
    expect(dry.stderr).toMatch(/About to/);
    expect(mock.writes.length).toBe(writes);
    const real = await run([...(args as string[]), '--yes']);
    expect(real.stderr).not.toMatch(/canvas-agent:/);
    expect(real.code).toBe(0);
    expect(mock.writes.at(-1)).toMatchObject({ method, path, fields });
  });

  it('refuses an ambiguous name and lists the choices (exit 2)', async () => {
    const r = await run(['inbox', 'send', '--to', 'student', '--subject', 'x', '--body', 'y']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/matches 2 people[\s\S]*7\s+Alex Student[\s\S]*8\s+Sam Student/);
  });

  it('syncs course files into folders and skips what is already there', async () => {
    const first = await run(['files', 'sync', 'CSC201', 'cs', '--json']);
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ downloaded: [join('Week 1', 'Week 1 slides.pdf')], unchanged: 0 });
    expect(readFileSync(join(work, 'cs', 'Week 1', 'Week 1 slides.pdf'), 'utf8')).toBe('%PDF-fake-1');
    const second = await run(['files', 'sync', 'CSC201', 'cs', '--json']);
    expect(JSON.parse(second.stdout)).toMatchObject({ downloaded: [], unchanged: 1 });
    // A course that hides its Files page: the files its modules link to, by module.
    const hidden = await run(['files', 'sync', 'ENG101', 'en', '--json']);
    expect(JSON.parse(hidden.stdout)).toMatchObject({ via: 'modules', downloaded: [join('Unit 1', 'Week 1 slides.pdf')] });
  });

  it('renews an expired Canvas session in a hidden browser while the SSO remembers you', async () => {
    mock.expireCanvasSessions();
    const r = await run(['whoami', '--json']);
    expect(r.stderr).toMatch(/renewing/);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ name: 'Test Student' });
    // The renewed session was saved, so the next command needs no browser.
    const again = await run(['whoami']);
    expect(again.code).toBe(0);
    expect(again.stderr).not.toMatch(/renewing/);
  });

  it('says to log in again (exit 4) once the SSO wants a password', async () => {
    mock.expireCanvasSessions();
    mock.expireSsoSessions();
    mock.autoSignIn = false;
    const r = await run(['whoami']);
    expect(r.code).toBe(4);
    expect(r.stderr).toMatch(/canvas-agent login/);
    const quick = await run(['whoami', '--no-auto-login']);
    expect(quick.code).toBe(4);
    expect(quick.stderr).not.toMatch(/renewing/);
  });
});

describe('canvas-agent with an access token (no browser)', () => {
  let home: string;
  const run = (args: string[], input?: string) => cli(home, args, { input });

  beforeAll(() => {
    home = newHome();
  });

  it('explains where a token can come from when there is no terminal to ask at', async () => {
    const r = await run(['login', mock.canvasUrl, '--token']);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/--token-file/);
  });

  it("refuses a token Canvas doesn't accept, and saves nothing", async () => {
    const r = await run(['login', mock.canvasUrl, '--token-file', '-'], 'not-the-token\n');
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/didn't accept that token/);
    expect(existsSync(loginFile(home, 'token'))).toBe(false);
  });

  it('logs in with a token from a file and saves it privately', async () => {
    writeFileSync(join(work, 'token.txt'), `${mock.apiToken}\n`);
    const r = await run(['login', mock.canvasUrl, '--token-file', 'token.txt']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/as Test Student with an access token/);
    const file = loginFile(home, 'token');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ token: mock.apiToken, user: { id: '42' } });
  });

  it('uses the token for reads and writes, with no cookies or CSRF token', async () => {
    const who = await run(['whoami', '--json']);
    expect(who.code).toBe(0);
    expect(JSON.parse(who.stdout)).toMatchObject({ name: 'Test Student', login_method: 'token' });
    const r = await run(['discussions', 'reply', 'CSC201', '401', 'Sent with a token', '--yes']);
    expect(r.code).toBe(0);
    expect(mock.writes.at(-1)).toMatchObject({ method: 'POST', path: '/courses/101/discussion_topics/401/entries' });
    const sent = mock.requests.filter((q) => q.method === 'POST' && q.path.endsWith('/discussion_topics/401/entries')).at(-1)!;
    expect(sent.headers.authorization).toBe(`Bearer ${mock.apiToken}`);
    expect(sent.headers.cookie).toBeUndefined();
    expect(sent.headers['x-csrf-token']).toBeUndefined();
  });

  it('logs in with a token from stdin or from CANVAS_TOKEN', async () => {
    const piped = newHome();
    expect((await cli(piped, ['login', mock.canvasUrl, '--token-file', '-'], { input: `${mock.apiToken}\n` })).code).toBe(0);
    expect(existsSync(loginFile(piped, 'token'))).toBe(true);
    const fromEnv = newHome();
    expect((await cli(fromEnv, ['login', mock.canvasUrl, '--token'], { env: { CANVAS_TOKEN: mock.apiToken } })).code).toBe(0);
    expect(existsSync(loginFile(fromEnv, 'token'))).toBe(true);
  });

  it('takes CANVAS_TOKEN and CANVAS_BASE_URL instead of a saved login', async () => {
    const r = await cli(newHome(), ['courses', '--json'], { env: { CANVAS_BASE_URL: mock.canvasUrl, CANVAS_TOKEN: mock.apiToken } });
    expect(r.code).toBe(0);
    expect((JSON.parse(r.stdout) as unknown[]).length).toBe(3);
  });

  it('logout forgets the token', async () => {
    expect((await run(['logout'])).code).toBe(0);
    expect(existsSync(loginFile(home, 'token'))).toBe(false);
    expect((await run(['whoami'])).code).toBe(4);
  });
});
