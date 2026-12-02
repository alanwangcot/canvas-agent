import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import type { Command } from 'commander';
import { confirmAction, contextFor, print } from '../context.js';
import { CliError } from '../errors.js';
import { fields, fmtDate, fmtDue, fmtSize, htmlToMarkdown, mapLimit, table, textToHtml } from '../format.js';
import {
  courseLabel,
  myCourses,
  resolveAssignment,
  resolveCourse,
  submissionStatus,
  type Assignment,
  type Course,
  type Submission,
} from '../resolve.js';

const ONLINE = ['online_upload', 'online_text_entry', 'online_url'];
const TYPE_LABEL: Record<string, string> = {
  online_upload: 'file upload',
  online_text_entry: 'text entry',
  online_url: 'website URL',
  media_recording: 'media recording',
  online_quiz: 'quiz',
  discussion_topic: 'discussion post',
  external_tool: 'external tool',
  on_paper: 'on paper',
  none: 'no submission',
  student_annotation: 'annotation',
};
const DAY = 86_400_000;

const submittable = (a: Assignment) =>
  (a.submission_types ?? []).some((t) => !['none', 'on_paper', 'not_graded'].includes(t));
const done = (a: Assignment) =>
  !!(a.submission?.submitted_at || a.submission?.excused || a.submission?.workflow_state === 'graded');
const stillOpen = (a: Assignment, now: number) => !a.lock_at || new Date(a.lock_at).getTime() > now;

function row(course: Course, a: Assignment) {
  return {
    course_id: String(course.id),
    course_code: course.course_code ?? course.name,
    id: String(a.id),
    name: a.name,
    due_at: a.due_at ?? null,
    lock_at: a.lock_at ?? null,
    points_possible: a.points_possible ?? null,
    submission_types: a.submission_types ?? [],
    status: submissionStatus(a),
    submitted_at: a.submission?.submitted_at ?? null,
    score: a.submission?.score ?? null,
    grade: a.submission?.grade ?? null,
    html_url: a.html_url ?? null,
  };
}

export function registerAssignments(program: Command): void {
  const group = program.command('assignments').description('List, read and submit assignments');

  group
    .command('list [course]', { isDefault: true })
    .description(
      'Without a course: what is due in the next 14 days across your courses, plus recent overdue work you can still submit. With a course: all its assignments.',
    )
    .option('--days <n>', 'look this many days ahead')
    .option('--pending', 'only work you still need to submit')
    .option('--all', 'no date filter')
    .action(async (courseArg: string | undefined, opts: { days?: string; pending?: boolean; all?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const courses = courseArg ? [await resolveCourse(ctx.client, courseArg)] : await myCourses(ctx.client);
      const lists = await mapLimit(courses, 4, async (course) =>
        (
          await ctx.client.list<Assignment>(`/courses/${course.id}/assignments`, {
            'include[]': ['submission'],
            order_by: 'due_at',
          })
        ).map((a) => ({ course, a })),
      );
      const now = Date.now();
      const days = opts.days !== undefined ? Number(opts.days) : courseArg ? undefined : 14;
      let items = lists.flat();
      if (!opts.all && days !== undefined && Number.isFinite(days)) {
        const horizon = now + days * DAY;
        items = items.filter(({ a }) => {
          if (!a.due_at) return false;
          const due = new Date(a.due_at).getTime();
          if (due >= now) return due <= horizon;
          return due > now - 30 * DAY && !done(a) && submittable(a) && stillOpen(a, now);
        });
      }
      if (opts.pending) items = items.filter(({ a }) => !done(a) && submittable(a) && stillOpen(a, now));
      items.sort((x, y) => (x.a.due_at ?? '9999').localeCompare(y.a.due_at ?? '9999'));
      const rows = items.map(({ course, a }) => row(course, a));
      print(ctx, rows, () =>
        table(rows, [
          ...(courseArg ? [] : [{ header: 'COURSE', value: (r: (typeof rows)[number]) => r.course_code, max: 16 }]),
          { header: 'ID', value: (r) => r.id },
          { header: 'ASSIGNMENT', value: (r) => r.name, max: 44 },
          { header: 'DUE', value: (r) => (r.due_at ? fmtDue(r.due_at) : '') },
          { header: 'STATUS', value: (r) => r.status },
        ]),
      );
    });

  group
    .command('show <course> <assignment>')
    .description('An assignment in full: instructions, rules for submitting, your submission and feedback')
    .action(async (courseArg: string, assignmentArg: string, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const a = await resolveAssignment(ctx.client, course.id, assignmentArg);
      const sub = await ctx.client
        .get<Submission>(`/courses/${course.id}/assignments/${a.id}/submissions/self`, {
          'include[]': ['submission_comments'],
        })
        .catch(() => a.submission);
      const description = htmlToMarkdown(a.description);
      const comments = (sub?.submission_comments ?? []).map((c) => ({
        author: c.author_name ?? '',
        at: c.created_at ?? null,
        comment: c.comment ?? '',
      }));
      const data = {
        ...row(course, { ...a, submission: sub ?? a.submission }),
        course: courseLabel(course),
        unlock_at: a.unlock_at ?? null,
        allowed_extensions: a.allowed_extensions ?? [],
        allowed_attempts: a.allowed_attempts ?? null,
        attempts_used: sub?.attempt ?? 0,
        locked_for_user: !!a.locked_for_user,
        lock_explanation: a.lock_explanation ?? null,
        is_quiz: !!a.is_quiz_assignment || (a.submission_types ?? []).includes('online_quiz'),
        description_markdown: description,
        submission: sub ?? null,
        comments,
      };
      print(ctx, data, () =>
        [
          `# ${a.name}`,
          fields([
            ['Course', courseLabel(course)],
            ['Due', fmtDue(a.due_at)],
            ['Available', a.unlock_at || a.lock_at ? `${fmtDate(a.unlock_at) || 'now'} → ${fmtDate(a.lock_at) || 'no end'}` : ''],
            ['Points', a.points_possible ?? ''],
            ['Submit as', (a.submission_types ?? []).map((t) => TYPE_LABEL[t] ?? t).join(', ')],
            ['File types', (a.allowed_extensions ?? []).join(', ')],
            ['Attempts', a.allowed_attempts && a.allowed_attempts > 0 ? `${sub?.attempt ?? 0} of ${a.allowed_attempts} used` : ''],
            ['Status', data.status],
            ['Submitted', fmtDate(sub?.submitted_at)],
            ['Locked', a.locked_for_user ? (a.lock_explanation ? htmlToMarkdown(a.lock_explanation) : 'yes') : ''],
            ['Link', a.html_url],
          ]),
          description ? `\n${description}` : '',
          comments.length
            ? `\n## Comments\n${comments.map((c) => `- ${c.author} (${fmtDate(c.at)}): ${c.comment}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    });

  group
    .command('submit <course> <assignment>')
    .description('Submit files, text or a link to an assignment (shows what it would submit unless --yes)')
    .option('--file <paths...>', 'file(s) to upload')
    .option('--text <text>', 'a text entry (plain text unless --html)')
    .option('--text-file <path>', 'read the text entry from a file')
    .option('--html', 'the text entry is HTML')
    .option('--url <url>', 'a website URL')
    .option('--comment <text>', 'a comment for your teacher with the submission')
    .option('-y, --yes', 'really submit')
    .action(
      async (
        courseArg: string,
        assignmentArg: string,
        opts: { file?: string[]; text?: string; textFile?: string; html?: boolean; url?: string; comment?: string; yes?: boolean },
        cmd: Command,
      ) => {
        const ctx = await contextFor(cmd);
        const given = [
          opts.file?.length ? 'online_upload' : null,
          opts.text !== undefined || opts.textFile ? 'online_text_entry' : null,
          opts.url ? 'online_url' : null,
        ].filter((t): t is string => !!t);
        if (given.length !== 1) throw new CliError('Give exactly one of --file, --text/--text-file or --url.', 2, 'usage');
        const type = given[0]!;

        const course = await resolveCourse(ctx.client, courseArg);
        const a = await resolveAssignment(ctx.client, course.id, assignmentArg);
        const accepts = a.submission_types ?? [];
        if (!accepts.includes(type)) {
          const online = accepts.filter((t) => ONLINE.includes(t));
          throw new CliError(
            `"${a.name}" doesn't take a ${TYPE_LABEL[type]}. It takes: ${accepts.map((t) => TYPE_LABEL[t] ?? t).join(', ') || 'nothing'}.` +
              (online.length ? '' : ' Submit it in Canvas instead.'),
          );
        }
        if (a.locked_for_user) {
          throw new CliError(`"${a.name}" is locked: ${htmlToMarkdown(a.lock_explanation) || 'not open for submissions'}`);
        }
        const used = a.submission?.attempt ?? 0;
        if (a.allowed_attempts && a.allowed_attempts > 0 && used >= a.allowed_attempts) {
          throw new CliError(`All ${a.allowed_attempts} attempts for "${a.name}" are used.`);
        }

        const files = (opts.file ?? []).map((p) => {
          const path = resolve(p);
          let size: number;
          try {
            const st = statSync(path);
            if (!st.isFile()) throw new Error('not a file');
            size = st.size;
          } catch {
            throw new CliError(`Can't read file: ${p}`, 2, 'usage');
          }
          const ext = extname(path).slice(1).toLowerCase();
          const allowed = (a.allowed_extensions ?? []).map((e) => e.toLowerCase().replace(/^\./, ''));
          if (allowed.length && !allowed.includes(ext)) {
            throw new CliError(`"${a.name}" only takes ${allowed.join(', ')} files, not ${basename(path)}.`);
          }
          return { path, size };
        });
        let body: string | undefined;
        if (type === 'online_text_entry') {
          const raw = opts.textFile ? readFileSync(resolve(opts.textFile), 'utf8') : (opts.text ?? '');
          if (!raw.trim()) throw new CliError('The text entry is empty.', 2, 'usage');
          body = opts.html ? raw : textToHtml(raw);
        }

        const dueNote = a.due_at && new Date(a.due_at).getTime() < Date.now() ? ' — past due, will be marked late' : '';
        await confirmAction(ctx, opts.yes, 'submit an assignment', [
          ['Course', courseLabel(course)],
          ['Assignment', `${a.name} (id ${a.id})`],
          ['Due', `${fmtDue(a.due_at)}${dueNote}`],
          ['Attempt', `${used + 1}${a.allowed_attempts && a.allowed_attempts > 0 ? ` of ${a.allowed_attempts}` : ''}`],
          ['Replaces', a.submission?.submitted_at ? `your submission from ${fmtDate(a.submission.submitted_at)}` : null],
          ['Files', files.length ? files.map((f) => `${basename(f.path)} (${fmtSize(f.size)})`).join(', ') : null],
          ['Text', body !== undefined ? htmlToMarkdown(body).slice(0, 400) : null],
          ['URL', opts.url],
          ['Comment', opts.comment],
        ]);

        const fileIds: string[] = [];
        for (const f of files) {
          process.stderr.write(`Uploading ${basename(f.path)}…\n`);
          const uploaded = await ctx.client.uploadFile(
            `/courses/${course.id}/assignments/${a.id}/submissions/self/files`,
            f.path,
          );
          fileIds.push(String(uploaded.id));
        }
        const result = await ctx.client.post<Submission>(`/courses/${course.id}/assignments/${a.id}/submissions`, {
          form: {
            'submission[submission_type]': type,
            'submission[file_ids][]': fileIds.length ? fileIds : undefined,
            'submission[body]': body,
            'submission[url]': opts.url,
            'comment[text_comment]': opts.comment,
          },
        });
        print(ctx, { submitted: true, assignment_id: a.id, file_ids: fileIds, submission: result }, () =>
          `Submitted "${a.name}" (attempt ${result?.attempt ?? used + 1}, ${fmtDate(result?.submitted_at) || 'just now'}).`,
        );
      },
    );

  group
    .command('comment <course> <assignment> <text>')
    .description('Add a comment to your submission (your teacher sees it)')
    .option('-y, --yes', 'really post it')
    .action(async (courseArg: string, assignmentArg: string, text: string, opts: { yes?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      if (!text.trim()) throw new CliError('The comment is empty.', 2, 'usage');
      const course = await resolveCourse(ctx.client, courseArg);
      const a = await resolveAssignment(ctx.client, course.id, assignmentArg);
      await confirmAction(ctx, opts.yes, 'comment on your submission', [
        ['Course', courseLabel(course)],
        ['Assignment', `${a.name} (id ${a.id})`],
        ['Comment', text],
      ]);
      const result = await ctx.client.put<Submission>(`/courses/${course.id}/assignments/${a.id}/submissions/self`, {
        form: { 'comment[text_comment]': text },
      });
      print(ctx, { commented: true, assignment_id: a.id, submission: result }, () => `Comment added to "${a.name}".`);
    });
}
