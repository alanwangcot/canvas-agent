import type { Command } from 'commander';
import { contextFor, print } from '../context.js';
import { CanvasHttpError, CliError } from '../errors.js';
import { fields, fmtDate, htmlToMarkdown, table } from '../format.js';
import { courseLabel, resolveCourse } from '../resolve.js';

interface Page {
  page_id?: string;
  url: string;
  title: string;
  body?: string | null;
  updated_at?: string;
  front_page?: boolean;
  html_url?: string;
  locked_for_user?: boolean;
  lock_explanation?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function registerPages(program: Command): void {
  const group = program.command('pages').description('Course pages (wiki pages)');

  group
    .command('list <course>', { isDefault: true })
    .description("A course's pages")
    .action(async (courseArg: string, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const pages = await ctx.client.list<Page>(`/courses/${course.id}/pages`, { sort: 'title' });
      const rows = pages.map((p) => ({
        url: p.url,
        title: p.title,
        updated_at: p.updated_at ?? null,
        front_page: !!p.front_page,
      }));
      print(ctx, rows, () =>
        table(rows, [
          { header: 'PAGE', value: (r) => r.url, max: 40 },
          { header: 'TITLE', value: (r) => `${r.title}${r.front_page ? ' (front page)' : ''}`, max: 50 },
          { header: 'UPDATED', value: (r) => fmtDate(r.updated_at) },
        ]),
      );
    });

  group
    .command('show <course> <page>')
    .description('Read a page, by its PAGE name from `pages list`, its title, or "front"')
    .action(async (courseArg: string, pageArg: string, _opts: unknown, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      let page: Page | undefined;
      if (pageArg === 'front') page = await ctx.client.get<Page>(`/courses/${course.id}/front_page`);
      else {
        try {
          page = await ctx.client.get<Page>(`/courses/${course.id}/pages/${encodeURIComponent(pageArg)}`);
        } catch (error) {
          if (!(error instanceof CanvasHttpError) || error.status !== 404) throw error;
        }
      }
      if (!page) {
        const pages = await ctx.client.list<Page>(`/courses/${course.id}/pages`, { sort: 'title' });
        const q = norm(pageArg);
        const hits = pages.filter((p) => norm(p.title).includes(q));
        if (hits.length !== 1) {
          throw new CliError(
            hits.length
              ? `"${pageArg}" matches several pages:\n${hits.map((p) => `  ${p.url}  ${p.title}`).join('\n')}`
              : `No page in this course matches "${pageArg}".`,
            2,
            hits.length ? 'ambiguous' : 'not_found',
          );
        }
        page = await ctx.client.get<Page>(`/courses/${course.id}/pages/${encodeURIComponent(hits[0]!.url)}`);
      }
      const markdown = page.locked_for_user ? '' : htmlToMarkdown(page.body);
      const data = {
        url: page.url,
        title: page.title,
        updated_at: page.updated_at ?? null,
        html_url: page.html_url ?? null,
        locked: !!page.locked_for_user,
        body_markdown: markdown,
      };
      print(ctx, data, () =>
        [
          `# ${page.title}`,
          fields([
            ['Course', courseLabel(course)],
            ['Updated', fmtDate(page.updated_at)],
            ['Link', page.html_url],
            ['Locked', page.locked_for_user ? htmlToMarkdown(page.lock_explanation) || 'yes' : ''],
          ]),
          markdown ? `\n${markdown}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );
    });
}
