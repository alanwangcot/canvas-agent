import type { Command } from 'commander';
import { contextFor, print } from '../context.js';
import { CliError } from '../errors.js';
import { fmtDate, startOfToday, table, zonedTime } from '../format.js';
import { courseLabel, resolveCourse } from '../resolve.js';

interface PlannerItem {
  plannable_type: string;
  plannable_id: string;
  plannable_date?: string;
  course_id?: string;
  context_name?: string;
  html_url?: string;
  new_activity?: boolean;
  plannable: { id: string; title?: string; due_at?: string | null; todo_date?: string | null; points_possible?: number | null; details?: string };
  planner_override?: { id: string; marked_complete?: boolean; dismissed?: boolean } | null;
  submissions?: { submitted?: boolean; graded?: boolean; missing?: boolean; late?: boolean; excused?: boolean } | false;
}

interface Override {
  id: string;
  plannable_type: string;
  plannable_id: string;
  marked_complete: boolean;
}

const TYPES = [
  'assignment',
  'quiz',
  'discussion_topic',
  'wiki_page',
  'planner_note',
  'calendar_event',
  'announcement',
  'assessment_request',
];
const DAY = 86_400_000;

function status(item: PlannerItem): string {
  const s = item.submissions || undefined;
  if (item.planner_override?.marked_complete) return 'done';
  if (s?.excused) return 'excused';
  if (s?.graded) return 'graded';
  if (s?.submitted) return s.late ? 'submitted late' : 'submitted';
  if (s?.missing) return 'missing';
  return '';
}

function parseItem(ref: string): { type: string; id: string } {
  const m = /^([a-z_]+):(\d+)$/.exec(ref.trim());
  if (!m || !TYPES.includes(m[1]!)) {
    throw new CliError(`Give the item as TYPE:ID from \`canvas-agent todo\`, e.g. assignment:12345 (types: ${TYPES.join(', ')}).`, 2, 'usage');
  }
  return { type: m[1]!, id: m[2]! };
}

export function registerTodo(program: Command): void {
  const group = program.command('todo').description('Your Canvas to-do list / planner: what is due, notes, marking things done');

  group
    .command('list', { isDefault: true })
    .description('Everything on your planner from today on')
    .option('--days <n>', 'how many days ahead', '14')
    .option('--past <n>', 'also include this many days back', '0')
    .option('--open', 'leave out things that are done, submitted or graded')
    .action(async (opts: { days: string; past: string; open?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const start = startOfToday();
      const from = new Date(start.getTime() - (Number(opts.past) || 0) * DAY);
      const to = new Date(start.getTime() + ((Number(opts.days) || 14) + 1) * DAY);
      let items = await ctx.client.list<PlannerItem>('/planner/items', {
        start_date: from.toISOString(),
        end_date: to.toISOString(),
      });
      if (opts.open) items = items.filter((i) => !status(i));
      const rows = items.map((i) => ({
        item: `${i.plannable_type}:${i.plannable_id}`,
        type: i.plannable_type,
        id: String(i.plannable_id),
        title: i.plannable?.title ?? '',
        date: i.plannable_date ?? i.plannable?.due_at ?? i.plannable?.todo_date ?? null,
        course_id: i.course_id ? String(i.course_id) : null,
        course: i.context_name ?? null,
        status: status(i),
        new_activity: !!i.new_activity,
        html_url: i.html_url ?? null,
      }));
      rows.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'WHEN', value: (r) => fmtDate(r.date) },
          { header: 'COURSE', value: (r) => r.course ?? '', max: 24 },
          { header: 'TITLE', value: (r) => r.title, max: 44 },
          { header: 'STATUS', value: (r) => r.status },
          { header: 'ITEM', value: (r) => r.item },
        ]),
      );
    });

  const setDone = (complete: boolean) => async (ref: string, _opts: unknown, cmd: Command) => {
    const ctx = await contextFor(cmd);
    const { type, id } = parseItem(ref);
    // Private to you and undoable, so no confirmation.
    const overrides = await ctx.client.list<Override>('/planner/overrides');
    const existing = overrides.find((o) => o.plannable_type === type && String(o.plannable_id) === id);
    const result = existing
      ? await ctx.client.put<Override>(`/planner/overrides/${existing.id}`, { form: { marked_complete: complete } })
      : await ctx.client.post<Override>('/planner/overrides', {
          form: { plannable_type: type, plannable_id: id, marked_complete: complete },
        });
    print(ctx, { item: ref, marked_complete: complete, override: result }, () =>
      `Marked ${ref} as ${complete ? 'done' : 'not done'}.`,
    );
  };

  group.command('done <item>').description('Mark a planner item done, e.g. assignment:12345 (only you see this)').action(setDone(true));
  group.command('undone <item>').description('Mark a planner item not done').action(setDone(false));

  group
    .command('add <title>')
    .description('Add a private to-do note to your planner')
    .requiredOption('--date <YYYY-MM-DD>', 'the day it is for')
    .option('--time <HH:MM>', 'time of day', '23:59')
    .option('--course <course>', 'file it under a course')
    .option('--details <text>', 'more text')
    .action(async (title: string, opts: { date: string; time: string; course?: string; details?: string }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date) || !/^\d{1,2}:\d{2}$/.test(opts.time)) {
        throw new CliError('Use --date YYYY-MM-DD and --time HH:MM.', 2, 'usage');
      }
      const when = zonedTime(opts.date, opts.time);
      const real = new Date(`${opts.date}T00:00:00Z`);
      if (Number.isNaN(when.getTime()) || Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== opts.date) {
        throw new CliError(`Not a date: ${opts.date} ${opts.time}`, 2, 'usage');
      }
      const course = opts.course ? await resolveCourse(ctx.client, opts.course) : undefined;
      const note = await ctx.client.post<{ id: string; title: string; todo_date: string }>('/planner_notes', {
        form: { title, details: opts.details, todo_date: when.toISOString(), course_id: course?.id },
      });
      print(ctx, { created: true, note }, () =>
        `Added "${note.title}" for ${fmtDate(note.todo_date)}${course ? ` in ${courseLabel(course)}` : ''} (planner_note:${note.id}).`,
      );
    });
}
