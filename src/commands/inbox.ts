import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import type { CanvasClient } from '../client.js';
import { confirmAction, contextFor, print } from '../context.js';
import { CliError } from '../errors.js';
import { fmtDate, table } from '../format.js';
import { courseLabel, resolveCourse, type Course } from '../resolve.js';

interface Participant {
  id: string;
  name: string;
}

interface Conversation {
  id: string;
  subject?: string | null;
  workflow_state?: string;
  last_message?: string | null;
  last_message_at?: string | null;
  last_authored_message_at?: string | null;
  message_count?: number;
  participants?: Participant[];
  context_name?: string;
  context_code?: string;
  messages?: { id: string; created_at: string; body: string; author_id: string; attachments?: { id: string; display_name: string }[] }[];
}

interface Recipient {
  id: string;
  name: string;
  type?: string;
  common_courses?: Record<string, string[]>;
}

/** Canvas's own recipient strings, e.g. course_123_teachers, pass through untouched. */
const RAW_RECIPIENT = /^(\d+|(course|group|section)_\d+(_[a-z_]+)?)$/;

async function resolveRecipients(client: CanvasClient, names: string[], course?: Course): Promise<{ id: string; label: string }[]> {
  const out: { id: string; label: string }[] = [];
  for (const name of names) {
    if (RAW_RECIPIENT.test(name)) {
      out.push({ id: name, label: name });
      continue;
    }
    const hits = await client.list<Recipient>(
      '/search/recipients',
      { search: name, type: 'user', context: course ? `course_${course.id}` : undefined },
      20,
    );
    if (hits.length === 1) out.push({ id: String(hits[0]!.id), label: `${hits[0]!.name} (${hits[0]!.id})` });
    else if (!hits.length) throw new CliError(`Nobody you can message matches "${name}".`, 2, 'not_found');
    else
      throw new CliError(
        `"${name}" matches ${hits.length} people; use an id:\n${hits.map((h) => `  ${h.id}  ${h.name}`).join('\n')}`,
        2,
        'ambiguous',
      );
  }
  return out;
}

const others = (c: Conversation, me?: string) =>
  (c.participants ?? [])
    .filter((p) => String(p.id) !== me)
    .map((p) => p.name)
    .join(', ');

export function registerInbox(program: Command): void {
  const group = program.command('inbox').description('Canvas Inbox: read and send messages');

  group
    .command('list', { isDefault: true })
    .description('Your conversations, newest first')
    .option('--unread', 'only unread ones')
    .option('--sent', 'ones you sent')
    .option('--limit <n>', 'at most this many', '30')
    .action(async (opts: { unread?: boolean; sent?: boolean; limit: string }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const scope = opts.unread ? 'unread' : opts.sent ? 'sent' : undefined;
      const convos = await ctx.client.list<Conversation>('/conversations', { scope }, Number(opts.limit) || 30);
      const me = await ctx.myId();
      const rows = convos.map((c) => ({
        id: String(c.id),
        subject: c.subject ?? '',
        with: others(c, me),
        unread: c.workflow_state === 'unread',
        last_message_at: c.last_message_at ?? c.last_authored_message_at ?? null,
        last_message: c.last_message ?? '',
        course: c.context_name ?? null,
        messages: c.message_count ?? null,
      }));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'ID', value: (r) => r.id },
          { header: '', value: (r) => (r.unread ? '•' : '') },
          { header: 'WHEN', value: (r) => fmtDate(r.last_message_at) },
          { header: 'WITH', value: (r) => r.with, max: 28 },
          { header: 'SUBJECT', value: (r) => r.subject || r.last_message, max: 50 },
        ]),
      );
    });

  group
    .command('show <conversation>')
    .description('Read a conversation (does not mark it read unless --mark-read)')
    .option('--mark-read', 'mark it read in Canvas')
    .action(async (id: string, opts: { markRead?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const c = await ctx.client.get<Conversation>(`/conversations/${id}`, { auto_mark_as_read: false });
      if (opts.markRead) await ctx.client.put(`/conversations/${id}`, { form: { 'conversation[workflow_state]': 'read' } });
      const names = new Map((c.participants ?? []).map((p) => [String(p.id), p.name]));
      const messages = [...(c.messages ?? [])].reverse().map((m) => ({
        id: String(m.id),
        from: names.get(String(m.author_id)) ?? `user ${m.author_id}`,
        at: m.created_at,
        body: m.body,
        attachments: (m.attachments ?? []).map((a) => ({ id: String(a.id), name: a.display_name })),
      }));
      const data = { id: String(c.id), subject: c.subject ?? '', course: c.context_name ?? null, participants: c.participants ?? [], messages };
      const me = await ctx.myId();
      print(ctx, data, () =>
        [
          `# ${c.subject || '(no subject)'}`,
          `With: ${others(c, me)}${c.context_name ? `  ·  ${c.context_name}` : ''}`,
          ...messages.map(
            (m) =>
              `\n— ${m.from}, ${fmtDate(m.at)}:\n${m.body}${m.attachments.length ? `\n[attachments: ${m.attachments.map((a) => `${a.name} (file ${a.id})`).join(', ')}]` : ''}`,
          ),
        ].join('\n'),
      );
    });

  group
    .command('send')
    .description('Send a new message (to people by name or id, or e.g. course_123_teachers)')
    .requiredOption('--to <people...>', 'names or user ids')
    .requiredOption('--subject <text>', 'subject line')
    .option('--body <text>', 'the message')
    .option('--body-file <path>', 'read the message from a file')
    .option('--course <course>', 'send within this course (also narrows the name search)')
    .option('-y, --yes', 'really send it')
    .action(
      async (
        opts: { to: string[]; subject: string; body?: string; bodyFile?: string; course?: string; yes?: boolean },
        cmd: Command,
      ) => {
        const ctx = await contextFor(cmd);
        const body = opts.bodyFile ? readFileSync(resolve(opts.bodyFile), 'utf8') : (opts.body ?? '');
        if (!body.trim()) throw new CliError('The message is empty (use --body or --body-file).', 2, 'usage');
        const course = opts.course ? await resolveCourse(ctx.client, opts.course) : undefined;
        const recipients = await resolveRecipients(ctx.client, opts.to, course);
        await confirmAction(ctx, opts.yes, 'send a Canvas message', [
          ['To', recipients.map((r) => r.label).join(', ')],
          ['Course', course ? courseLabel(course) : null],
          ['Subject', opts.subject],
          ['Message', body],
        ]);
        const created = await ctx.client.post<Conversation[]>('/conversations', {
          form: {
            'recipients[]': recipients.map((r) => r.id),
            subject: opts.subject,
            body,
            context_code: course ? `course_${course.id}` : undefined,
            group_conversation: true,
          },
        });
        const ids = (Array.isArray(created) ? created : []).map((c) => String(c.id));
        print(ctx, { sent: true, conversation_ids: ids }, () => `Sent (conversation ${ids.join(', ') || '?'}).`);
      },
    );

  group
    .command('reply <conversation> [message]')
    .description('Reply in an existing conversation')
    .option('--body-file <path>', 'read the message from a file')
    .option('-y, --yes', 'really send it')
    .action(async (id: string, message: string | undefined, opts: { bodyFile?: string; yes?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const body = opts.bodyFile ? readFileSync(resolve(opts.bodyFile), 'utf8') : (message ?? '');
      if (!body.trim()) throw new CliError('The message is empty.', 2, 'usage');
      const c = await ctx.client.get<Conversation>(`/conversations/${id}`, { auto_mark_as_read: false });
      await confirmAction(ctx, opts.yes, 'reply to a Canvas conversation', [
        ['Conversation', `${c.subject || '(no subject)'} (id ${c.id})`],
        ['To', others(c, await ctx.myId())],
        ['Message', body],
      ]);
      const updated = await ctx.client.post<Conversation>(`/conversations/${id}/add_message`, { form: { body } });
      print(ctx, { sent: true, conversation_id: String(updated?.id ?? id) }, () => 'Reply sent.');
    });
}
