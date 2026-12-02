import type { Command } from 'commander';
import { contextFor, print } from '../context.js';
import { fmtDate, table } from '../format.js';
import { courseLabel, myCourses, resolveCourse, submissionStatus, type Assignment } from '../resolve.js';

interface Enrollment {
  course_id: string;
  type: string;
  enrollment_state?: string;
  grades?: {
    current_score?: number | null;
    current_grade?: string | null;
    final_score?: number | null;
    final_grade?: string | null;
  };
}

interface ModuleItem {
  id: string;
  type: string;
  title: string;
  indent?: number;
  content_id?: string;
  page_url?: string;
  html_url?: string;
  external_url?: string;
  completion_requirement?: { type: string; completed?: boolean };
  content_details?: { due_at?: string | null; points_possible?: number | null; locked_for_user?: boolean };
}

interface Module {
  id: string;
  name: string;
  position?: number;
  state?: string;
  unlock_at?: string | null;
  items?: ModuleItem[];
  items_count?: number;
}

const ROLE: Record<string, string> = {
  StudentEnrollment: 'student',
  TeacherEnrollment: 'teacher',
  TaEnrollment: 'TA',
  DesignerEnrollment: 'designer',
  ObserverEnrollment: 'observer',
  student: 'student',
  teacher: 'teacher',
  ta: 'TA',
  designer: 'designer',
  observer: 'observer',
};

/** How to open a module item with this CLI. */
function itemRef(item: ModuleItem): string {
  switch (item.type) {
    case 'File':
      return `file ${item.content_id}`;
    case 'Page':
      return `page ${item.page_url}`;
    case 'Assignment':
      return `assignment ${item.content_id}`;
    case 'Discussion':
      return `discussion ${item.content_id}`;
    case 'Quiz':
      return `quiz ${item.content_id}`;
    case 'ExternalUrl':
    case 'ExternalTool':
      return item.external_url ?? item.html_url ?? '';
    default:
      return '';
  }
}

export function registerCourses(program: Command): void {
  program
    .command('courses')
    .description('List your courses')
    .option('--all', 'include past (completed) courses')
    .action(async (opts: { all?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const courses = await myCourses(ctx.client, opts.all ? 'all' : 'active');
      const rows = courses.map((c) => ({
        id: c.id,
        code: c.course_code ?? '',
        name: c.name,
        term: c.term?.name ?? '',
        role: [...new Set((c.enrollments ?? []).map((e) => ROLE[e.type] ?? e.type))].join(', '),
      }));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'ID', value: (r) => r.id },
          { header: 'CODE', value: (r) => r.code, max: 24 },
          { header: 'NAME', value: (r) => r.name, max: 50 },
          { header: 'TERM', value: (r) => r.term, max: 24 },
        ]),
      );
    });

  program
    .command('grades [course]')
    .description('Your current grade in each course, or every graded item in one course')
    .action(async (courseArg: string | undefined, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const enrollments = await ctx.client.list<Enrollment>('/users/self/enrollments', {
        'type[]': ['StudentEnrollment'],
      });
      if (!courseArg) {
        const names = new Map((await myCourses(ctx.client, 'all')).map((c) => [c.id, c]));
        const rows = enrollments
          .filter((e) => names.has(String(e.course_id)))
          .map((e) => {
            const c = names.get(String(e.course_id))!;
            return {
              course_id: String(e.course_id),
              code: c.course_code ?? '',
              name: c.name,
              current_score: e.grades?.current_score ?? null,
              current_grade: e.grades?.current_grade ?? null,
            };
          });
        print(ctx, rows, () =>
          table(rows, [
            { header: 'ID', value: (r) => r.course_id },
            { header: 'COURSE', value: (r) => courseLabel({ course_code: r.code, name: r.name }), max: 56 },
            { header: 'SCORE', value: (r) => (r.current_score == null ? 'hidden/none' : `${r.current_score}%`) },
            { header: 'GRADE', value: (r) => r.current_grade ?? '' },
          ]),
        );
        return;
      }
      const course = await resolveCourse(ctx.client, courseArg);
      const assignments = await ctx.client.list<Assignment>(`/courses/${course.id}/assignments`, {
        'include[]': ['submission'],
        order_by: 'due_at',
      });
      const total = enrollments.find((e) => String(e.course_id) === String(course.id))?.grades;
      const rows = assignments.map((a) => ({
        id: a.id,
        name: a.name,
        due_at: a.due_at ?? null,
        points_possible: a.points_possible ?? null,
        score: a.submission?.score ?? null,
        grade: a.submission?.grade ?? null,
        status: submissionStatus(a),
      }));
      const data = {
        course: { id: course.id, code: course.course_code, name: course.name },
        current_score: total?.current_score ?? null,
        current_grade: total?.current_grade ?? null,
        assignments: rows,
      };
      print(ctx, data, () =>
        [
          `${courseLabel(course)}: ${total?.current_score != null ? `${total.current_score}%` : 'total hidden or not yet graded'}${total?.current_grade ? ` (${total.current_grade})` : ''}`,
          '',
          table(rows, [
            { header: 'ID', value: (r) => r.id },
            { header: 'ASSIGNMENT', value: (r) => r.name, max: 48 },
            { header: 'DUE', value: (r) => fmtDate(r.due_at) },
            { header: 'SCORE', value: (r) => (r.score != null ? `${r.score}/${r.points_possible ?? '?'}` : (r.grade ?? '')) },
            { header: 'STATUS', value: (r) => r.status },
          ]),
        ].join('\n'),
      );
    });

  program
    .command('people <course>')
    .description("List a course's teachers, TAs and classmates (e.g. to find someone to message)")
    .option('--search <text>', 'only people whose name matches')
    .action(async (courseArg: string, opts: { search?: string }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const users = await ctx.client.list<{ id: string; name: string; enrollments?: { type: string; role?: string }[] }>(
        `/courses/${course.id}/users`,
        { 'include[]': ['enrollments'], search_term: opts.search && opts.search.length >= 2 ? opts.search : undefined },
      );
      const rows = users.map((u) => ({
        id: u.id,
        name: u.name,
        roles: [...new Set((u.enrollments ?? []).map((e) => ROLE[e.type] ?? e.role ?? e.type))].join(', '),
      }));
      const order = (r: { roles: string }) => (/teacher/.test(r.roles) ? 0 : /TA/.test(r.roles) ? 1 : 2);
      rows.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'ID', value: (r) => r.id },
          { header: 'NAME', value: (r) => r.name, max: 40 },
          { header: 'ROLE', value: (r) => r.roles },
        ]),
      );
    });

  program
    .command('modules <course>')
    .description("A course's modules and what's in them, with the command to open each item")
    .action(async (courseArg: string, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const modules = await ctx.client.list<Module>(`/courses/${course.id}/modules`, {
        'include[]': ['items', 'content_details'],
      });
      for (const m of modules) {
        // Canvas leaves items out of the list when a module has many.
        if (!m.items) {
          m.items = await ctx.client.list<ModuleItem>(`/courses/${course.id}/modules/${m.id}/items`, {
            'include[]': ['content_details'],
          });
        }
      }
      const data = modules.map((m) => ({
        id: m.id,
        name: m.name,
        state: m.state ?? null,
        unlock_at: m.unlock_at ?? null,
        items: (m.items ?? []).map((i) => ({
          id: i.id,
          type: i.type,
          title: i.title,
          content_id: i.content_id ?? null,
          page_url: i.page_url ?? null,
          external_url: i.external_url ?? null,
          due_at: i.content_details?.due_at ?? null,
          completed: i.completion_requirement?.completed ?? null,
          locked: i.content_details?.locked_for_user ?? false,
          open_with: itemRef(i),
        })),
      }));
      print(ctx, data, () =>
        data
          .map((m) =>
            [
              `## ${m.name}${m.state === 'locked' ? ' (locked)' : ''}`,
              ...m.items.map((i) => {
                if (i.type === 'SubHeader') return `  ${i.title}`;
                const done = i.completed === true ? '✓ ' : i.completed === false ? '○ ' : '  ';
                const due = i.due_at ? `  due ${fmtDate(i.due_at)}` : '';
                return `  ${done}[${i.type}] ${i.title}${due}${i.open_with ? `  → ${i.open_with}` : ''}`;
              }),
            ].join('\n'),
          )
          .join('\n\n') || '(no modules)',
      );
    });
}
