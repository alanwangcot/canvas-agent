// Lets every command take a course, assignment or topic by id or by (part of) its
// code or name: "CSC201", "csc201", "data structures" or "12345".
import type { CanvasClient } from './client.js';
import { CliError } from './errors.js';

export interface Course {
  id: string;
  name: string;
  original_name?: string;
  course_code?: string;
  term?: { name?: string } | null;
  enrollments?: { type: string; role?: string; computed_current_score?: number | null }[];
  workflow_state?: string;
  access_restricted_by_date?: boolean;
}

export interface Submission {
  id?: string;
  workflow_state?: string;
  submitted_at?: string | null;
  graded_at?: string | null;
  score?: number | null;
  grade?: string | null;
  late?: boolean;
  missing?: boolean;
  excused?: boolean | null;
  attempt?: number | null;
  submission_type?: string | null;
  preview_url?: string;
  submission_comments?: { author_name?: string; comment?: string; created_at?: string }[];
}

export interface Assignment {
  id: string;
  course_id: string;
  name: string;
  description?: string | null;
  due_at?: string | null;
  lock_at?: string | null;
  unlock_at?: string | null;
  points_possible?: number | null;
  grading_type?: string;
  submission_types?: string[];
  allowed_extensions?: string[];
  allowed_attempts?: number | null;
  locked_for_user?: boolean;
  lock_explanation?: string;
  html_url?: string;
  published?: boolean;
  submission?: Submission;
  has_submitted_submissions?: boolean;
  is_quiz_assignment?: boolean;
  quiz_id?: string;
}

export interface Topic {
  id: string;
  title: string;
  message?: string | null;
  posted_at?: string | null;
  last_reply_at?: string | null;
  user_name?: string;
  author?: { display_name?: string };
  read_state?: string;
  unread_count?: number;
  discussion_subentry_count?: number;
  html_url?: string;
  locked?: boolean;
  locked_for_user?: boolean;
  require_initial_post?: boolean;
  attachments?: { id: string; display_name: string; url?: string; size?: number }[];
  context_code?: string;
}

const norm = (s?: string | null) => (s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const isId = (s: string) => /^\d+$/.test(s.trim());

const courseCache = new Map<string, Course[]>();

export async function myCourses(client: CanvasClient, which: 'active' | 'all' = 'active'): Promise<Course[]> {
  const cached = courseCache.get(which);
  if (cached) return cached;
  const query =
    which === 'active'
      ? { enrollment_state: 'active', 'include[]': ['term'] }
      : { 'state[]': ['available', 'completed'], 'include[]': ['term'] };
  const courses = (await client.list<Course>('/courses', query)).filter((c) => c.name && !c.access_restricted_by_date);
  courses.sort((a, b) => (a.course_code ?? a.name).localeCompare(b.course_code ?? b.name));
  courseCache.set(which, courses);
  return courses;
}

function pick<T>(items: T[], query: string, keys: ((item: T) => string | undefined | null)[]): T[] {
  const q = norm(query);
  if (!q) return [];
  for (const test of [
    (v: string) => v === q,
    (v: string) => v.startsWith(q),
    (v: string) => v.includes(q),
  ]) {
    for (const key of keys) {
      const hits = items.filter((item) => test(norm(key(item))));
      if (hits.length) return hits;
    }
  }
  return [];
}

function ambiguous<T>(what: string, query: string, hits: T[], label: (t: T) => string): CliError {
  return new CliError(
    `"${query}" matches ${hits.length} ${what}s; use the id or a longer name:\n${hits.map((h) => `  ${label(h)}`).join('\n')}`,
    2,
    'ambiguous',
  );
}

export async function resolveCourse(client: CanvasClient, arg: string): Promise<Course> {
  if (isId(arg)) return client.get<Course>(`/courses/${arg.trim()}`, { 'include[]': ['term'] });
  for (const which of ['active', 'all'] as const) {
    const hits = pick(await myCourses(client, which), arg, [
      (c) => c.course_code,
      (c) => c.name,
      (c) => c.original_name,
    ]);
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw ambiguous('course', arg, hits, (c) => `${c.id}  ${c.course_code ?? ''}  ${c.name}`);
  }
  throw new CliError(`No course of yours matches "${arg}". See: canvas-agent courses --all`, 2, 'not_found');
}

export async function resolveAssignment(client: CanvasClient, courseId: string, arg: string): Promise<Assignment> {
  const include = { 'include[]': ['submission'] };
  if (isId(arg)) return client.get<Assignment>(`/courses/${courseId}/assignments/${arg.trim()}`, include);
  const all = await client.list<Assignment>(`/courses/${courseId}/assignments`, include);
  const hits = pick(all, arg, [(a) => a.name]);
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) throw ambiguous('assignment', arg, hits, (a) => `${a.id}  ${a.name}`);
  throw new CliError(`No assignment in this course matches "${arg}".`, 2, 'not_found');
}

export async function resolveTopic(
  client: CanvasClient,
  courseId: string,
  arg: string,
  announcements = false,
): Promise<Topic> {
  if (isId(arg)) return client.get<Topic>(`/courses/${courseId}/discussion_topics/${arg.trim()}`);
  const all = await client.list<Topic>(`/courses/${courseId}/discussion_topics`, announcements ? { only_announcements: true } : {});
  const hits = pick(all, arg, [(t) => t.title]);
  if (hits.length === 1) return hits[0]!;
  if (hits.length > 1) throw ambiguous(announcements ? 'announcement' : 'discussion', arg, hits, (t) => `${t.id}  ${t.title}`);
  throw new CliError(`No ${announcements ? 'announcement' : 'discussion'} in this course matches "${arg}".`, 2, 'not_found');
}

export function courseLabel(c: Pick<Course, 'course_code' | 'name'>): string {
  return c.course_code && c.course_code !== c.name ? `${c.course_code} – ${c.name}` : c.name;
}

/** What a student sees as the state of their work on an assignment. */
export function submissionStatus(a: Assignment): string {
  const s = a.submission;
  const types = a.submission_types ?? [];
  if (types.length && types.every((t) => t === 'none' || t === 'on_paper' || t === 'not_graded'))
    return types.includes('on_paper') ? 'on paper' : 'no submission';
  if (!s) return 'not submitted';
  if (s.excused) return 'excused';
  if (s.workflow_state === 'graded' && (s.score != null || s.grade)) {
    if (s.score != null && a.points_possible) return `graded ${s.score}/${a.points_possible}`;
    return `graded ${s.grade}`;
  }
  if (s.submitted_at) return s.late ? 'submitted late' : 'submitted';
  if (s.missing) return 'missing';
  return 'not submitted';
}
