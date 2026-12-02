import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { confirmAction, contextFor, print, type Ctx } from '../context.js';
import { CanvasHttpError, CliError } from '../errors.js';
import { fields, fmtDate, fmtSize, htmlToMarkdown, table, textToHtml } from '../format.js';
import { courseLabel, myCourses, resolveCourse, resolveTopic, type Course, type Topic } from '../resolve.js';

interface Entry {
  id: string;
  user_id?: string;
  parent_id?: string | null;
  created_at?: string;
  message?: string;
  deleted?: boolean;
  replies?: Entry[];
}

interface TopicView {
  participants?: { id: string; display_name: string }[];
  view?: Entry[];
  unread_entries?: string[];
}

const DAY = 86_400_000;

function topicSummary(t: Topic, course?: Course) {
  return {
    id: String(t.id),
    course_id: course ? String(course.id) : (t.context_code?.replace(/^course_/, '') ?? null),
    course: course ? (course.course_code ?? course.name) : null,
    title: t.title,
    author: t.author?.display_name ?? t.user_name ?? null,
    posted_at: t.posted_at ?? null,
    last_reply_at: t.last_reply_at ?? null,
    replies: t.discussion_subentry_count ?? 0,
    unread: t.unread_count ?? 0,
    read: t.read_state ? t.read_state === 'read' : null,
    html_url: t.html_url ?? null,
  };
}

function topicDetail(t: Topic, course: Course) {
  return {
    ...topicSummary(t, course),
    message_markdown: htmlToMarkdown(t.message),
    locked: !!(t.locked || t.locked_for_user),
    attachments: (t.attachments ?? []).map((a) => ({ id: String(a.id), name: a.display_name, size: a.size ?? null })),
  };
}

function topicText(d: ReturnType<typeof topicDetail>, course: Course): string {
  return [
    `# ${d.title}`,
    fields([
      ['Course', courseLabel(course)],
      ['From', d.author],
      ['Posted', fmtDate(d.posted_at)],
      ['Link', d.html_url],
    ]),
    d.message_markdown ? `\n${d.message_markdown}` : '',
    d.attachments.length
      ? `\nAttachments (download with: canvas-agent files download <id>):\n${d.attachments
          .map((a) => `  ${a.id}  ${a.name}  ${fmtSize(a.size)}`)
          .join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function markRead(ctx: Ctx, courseId: string, topicId: string): Promise<void> {
  await ctx.client.put(`/courses/${courseId}/discussion_topics/${topicId}/read`);
}

function renderEntries(entries: Entry[], names: Map<string, string>, depth = 0): string[] {
  const lines: string[] = [];
  for (const e of entries) {
    const indent = '  '.repeat(depth);
    if (e.deleted) lines.push(`${indent}- (deleted) [${e.id}]`);
    else {
      const who = names.get(String(e.user_id)) ?? `user ${e.user_id}`;
      const body = htmlToMarkdown(e.message).replace(/\n/g, `\n${indent}  `);
      lines.push(`${indent}- ${who}, ${fmtDate(e.created_at)} [entry ${e.id}]:\n${indent}  ${body}`);
    }
    if (e.replies?.length) lines.push(...renderEntries(e.replies, names, depth + 1));
  }
  return lines;
}

function simplifyEntries(entries: Entry[], names: Map<string, string>): unknown[] {
  return entries.map((e) => ({
    id: String(e.id),
    author: e.deleted ? null : (names.get(String(e.user_id)) ?? null),
    author_id: e.user_id ? String(e.user_id) : null,
    created_at: e.created_at ?? null,
    deleted: !!e.deleted,
    message_markdown: e.deleted ? '' : htmlToMarkdown(e.message),
    replies: simplifyEntries(e.replies ?? [], names),
  }));
}

export function registerDiscussions(program: Command): void {
  const ann = program.command('announcements').description('Course announcements');

  ann
    .command('list [course]', { isDefault: true })
    .description('Recent announcements from your courses (or one course)')
    .option('--days <n>', 'how many days back', '14')
    .option('--unread', 'only ones you have not read')
    .action(async (courseArg: string | undefined, opts: { days: string; unread?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const courses = courseArg ? [await resolveCourse(ctx.client, courseArg)] : await myCourses(ctx.client);
      if (!courses.length) return print(ctx, [], () => '(no courses)');
      const byCode = new Map(courses.map((c) => [`course_${c.id}`, c]));
      const end = new Date(Date.now() + DAY);
      const start = new Date(Date.now() - (Number(opts.days) || 14) * DAY);
      let topics = await ctx.client.list<Topic>('/announcements', {
        'context_codes[]': courses.map((c) => `course_${c.id}`),
        start_date: start.toISOString(),
        end_date: end.toISOString(),
      });
      if (opts.unread) topics = topics.filter((t) => t.read_state !== 'read');
      const rows = topics
        .map((t) => topicSummary(t, byCode.get(t.context_code ?? '')))
        .sort((a, b) => (b.posted_at ?? '').localeCompare(a.posted_at ?? ''));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'POSTED', value: (r) => fmtDate(r.posted_at) },
          { header: 'COURSE', value: (r) => r.course ?? '', max: 16 },
          { header: 'ID', value: (r) => r.id },
          { header: '', value: (r) => (r.read === false ? '•' : '') },
          { header: 'TITLE', value: (r) => r.title, max: 60 },
        ]),
      );
    });

  ann
    .command('show <course> <announcement>')
    .description('Read an announcement')
    .option('--mark-read', 'mark it read in Canvas')
    .action(async (courseArg: string, topicArg: string, opts: { markRead?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const topic = await resolveTopic(ctx.client, course.id, topicArg, true);
      if (opts.markRead) await markRead(ctx, course.id, topic.id);
      const d = topicDetail(topic, course);
      print(ctx, d, () => topicText(d, course));
    });

  const disc = program.command('discussions').description('Course discussion boards');

  disc
    .command('list <course>', { isDefault: true })
    .description("A course's discussion topics")
    .action(async (courseArg: string, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const topics = await ctx.client.list<Topic>(`/courses/${course.id}/discussion_topics`);
      const rows = topics.map((t) => topicSummary(t, course));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'ID', value: (r) => r.id },
          { header: 'TITLE', value: (r) => r.title, max: 50 },
          { header: 'REPLIES', value: (r) => r.replies },
          { header: 'UNREAD', value: (r) => r.unread || '' },
          { header: 'LAST REPLY', value: (r) => fmtDate(r.last_reply_at) },
        ]),
      );
    });

  disc
    .command('show <course> <topic>')
    .description('Read a discussion with all its replies')
    .option('--mark-read', 'mark the topic and its replies read in Canvas')
    .action(async (courseArg: string, topicArg: string, opts: { markRead?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const topic = await resolveTopic(ctx.client, course.id, topicArg);
      let view: TopicView = {};
      let note = '';
      try {
        view = await ctx.client.get<TopicView>(`/courses/${course.id}/discussion_topics/${topic.id}/view`);
      } catch (error) {
        if (!(error instanceof CanvasHttpError) || ![401, 403].includes(error.status)) throw error;
        note = topic.require_initial_post
          ? 'Replies are hidden until you post your own reply.'
          : "Canvas didn't let you see the replies.";
      }
      if (opts.markRead) await ctx.client.put(`/courses/${course.id}/discussion_topics/${topic.id}/read_all`);
      const names = new Map((view.participants ?? []).map((p) => [String(p.id), p.display_name]));
      const d = { ...topicDetail(topic, course), note: note || null, entries: simplifyEntries(view.view ?? [], names) };
      print(ctx, d, () =>
        [
          topicText(d, course),
          note ? `\n(${note})` : '',
          view.view?.length ? `\n## Replies\n${renderEntries(view.view, names).join('\n')}` : note ? '' : '\n(no replies yet)',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    });

  disc
    .command('reply <course> <topic> [message]')
    .description('Post a reply to a discussion, or to one reply in it with --entry (everyone in the course sees it)')
    .option('--message-file <path>', 'read the message from a file')
    .option('--entry <id>', 'reply to this entry instead of the topic')
    .option('--html', 'the message is HTML')
    .option('-y, --yes', 'really post it')
    .action(
      async (
        courseArg: string,
        topicArg: string,
        message: string | undefined,
        opts: { messageFile?: string; entry?: string; html?: boolean; yes?: boolean },
        cmd: Command,
      ) => {
        const ctx = await contextFor(cmd);
        const raw = opts.messageFile ? readFileSync(resolve(opts.messageFile), 'utf8') : (message ?? '');
        if (!raw.trim()) throw new CliError('The message is empty.', 2, 'usage');
        const course = await resolveCourse(ctx.client, courseArg);
        const topic = await resolveTopic(ctx.client, course.id, topicArg);
        if (topic.locked || topic.locked_for_user) throw new CliError(`"${topic.title}" is closed for replies.`);
        const html = opts.html ? raw : textToHtml(raw);
        await confirmAction(ctx, opts.yes, 'post a discussion reply', [
          ['Course', courseLabel(course)],
          ['Discussion', `${topic.title} (id ${topic.id})`],
          ['In reply to', opts.entry ? `entry ${opts.entry}` : 'the topic'],
          ['Message', htmlToMarkdown(html)],
        ]);
        const path = opts.entry
          ? `/courses/${course.id}/discussion_topics/${topic.id}/entries/${opts.entry}/replies`
          : `/courses/${course.id}/discussion_topics/${topic.id}/entries`;
        const entry = await ctx.client.post<Entry>(path, { form: { message: html } });
        print(ctx, { posted: true, topic_id: topic.id, entry }, () => `Posted to "${topic.title}" (entry ${entry?.id}).`);
      },
    );
}
