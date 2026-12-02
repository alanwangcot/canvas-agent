import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Command } from 'commander';
import type { CanvasClient, CanvasFile } from '../client.js';
import { contextFor, print } from '../context.js';
import { CanvasHttpError, CliError } from '../errors.js';
import { fmtDate, fmtSize, mapLimit, safeName, table } from '../format.js';
import { resolveCourse, type Course } from '../resolve.js';

interface Folder {
  id: string;
  full_name: string;
}

interface ModuleItem {
  type: string;
  content_id?: string;
}

interface SyncEntry {
  file: CanvasFile;
  /** Where it goes, relative to the sync folder. */
  path: string;
}

/** "course files/Week 1/Lab" → ["Week 1", "Lab"]. */
function folderSegments(fullName: string | undefined): string[] {
  return (fullName ?? '')
    .split('/')
    .slice(1)
    .filter(Boolean)
    .map(safeName);
}

function fileIdFrom(arg: string): string {
  const trimmed = arg.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const m = /\/files\/(\d+)/.exec(trimmed);
  if (m) return m[1]!;
  throw new CliError(`Not a file id or Canvas file link: ${arg}`, 2, 'usage');
}

/** Streams a Canvas file to disk through a temporary file, then gives it Canvas's modified time. */
async function saveFile(client: CanvasClient, file: CanvasFile, target: string): Promise<void> {
  if (!file.url) throw new CliError(file.lock_explanation ? 'locked' : 'Canvas gives no download link for it');
  const res = await client.download(file.url);
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.part`;
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(tmp));
    renameSync(tmp, target);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  const modified = file.modified_at ?? file.updated_at;
  if (modified) {
    const t = new Date(modified);
    if (!Number.isNaN(t.getTime())) utimesSync(target, t, t);
  }
}

function freeName(path: string): string {
  if (!existsSync(path)) return path;
  const ext = extname(path);
  const base = path.slice(0, path.length - ext.length);
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!existsSync(candidate)) return candidate;
  }
}

function upToDate(path: string, file: CanvasFile): boolean {
  if (!existsSync(path)) return false;
  const st = statSync(path);
  if (st.size !== file.size) return false;
  const modified = new Date(file.modified_at ?? file.updated_at ?? 0).getTime();
  return !modified || st.mtimeMs >= modified - 2000;
}

/** Course files by folder, or, when the course hides its Files page, the files its modules link to. */
async function courseFiles(client: CanvasClient, course: Course): Promise<{ entries: SyncEntry[]; via: 'files' | 'modules' }> {
  try {
    const [folders, files] = await Promise.all([
      client.list<Folder>(`/courses/${course.id}/folders`),
      client.list<CanvasFile>(`/courses/${course.id}/files`),
    ]);
    const byId = new Map(folders.map((f) => [String(f.id), f]));
    return {
      via: 'files',
      entries: files.map((file) => ({
        file,
        path: join(...folderSegments(byId.get(String(file.folder_id))?.full_name), safeName(file.display_name)),
      })),
    };
  } catch (error) {
    if (!(error instanceof CanvasHttpError) || ![401, 403, 404].includes(error.status)) throw error;
  }
  const modules = await client.list<{ id: string; name: string; items?: ModuleItem[] }>(`/courses/${course.id}/modules`, {
    'include[]': ['items'],
  });
  const entries: SyncEntry[] = [];
  const seen = new Set<string>();
  for (const m of modules) {
    const items = m.items ?? (await client.list<ModuleItem>(`/courses/${course.id}/modules/${m.id}/items`));
    for (const item of items) {
      if (item.type !== 'File' || !item.content_id || seen.has(String(item.content_id))) continue;
      seen.add(String(item.content_id));
      try {
        const file = await client.get<CanvasFile>(`/files/${item.content_id}`);
        entries.push({ file, path: join(safeName(m.name), safeName(file.display_name)) });
      } catch (error) {
        if (!(error instanceof CanvasHttpError)) throw error;
      }
    }
  }
  return { entries, via: 'modules' };
}

export function registerFiles(program: Command): void {
  const group = program.command('files').description('Course files: list, download, or keep a local copy in sync');

  group
    .command('list <course>', { isDefault: true })
    .description("A course's files")
    .option('--search <text>', 'only files whose name contains this')
    .action(async (courseArg: string, opts: { search?: string }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const { entries, via } = await courseFiles(ctx.client, course);
      const q = opts.search?.toLowerCase();
      const rows = entries
        .filter((e) => !q || e.file.display_name.toLowerCase().includes(q))
        .map((e) => ({
          id: String(e.file.id),
          name: e.file.display_name,
          folder: dirname(e.path) === '.' ? '' : dirname(e.path),
          size: e.file.size,
          updated_at: e.file.modified_at ?? e.file.updated_at ?? null,
          locked: !!e.file.locked_for_user || !e.file.url,
        }));
      print(ctx, rows, () =>
        (via === 'modules' ? "(This course hides its Files page; these are the files its modules link to.)\n" : '') +
        table(rows, [
          { header: 'ID', value: (r) => r.id },
          { header: 'NAME', value: (r) => `${r.name}${r.locked ? ' (locked)' : ''}`, max: 50 },
          { header: 'FOLDER', value: (r) => r.folder, max: 30 },
          { header: 'SIZE', value: (r) => fmtSize(r.size) },
          { header: 'UPDATED', value: (r) => fmtDate(r.updated_at) },
        ]),
      );
    });

  group
    .command('download <files...>')
    .description('Download files by id or Canvas link')
    .option('-o, --out <dir>', 'folder to save into', '.')
    .option('--force', 'overwrite a different local file with the same name')
    .action(async (args: string[], opts: { out: string; force?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const results: { id: string; name?: string; path?: string; status: string; error?: string }[] = [];
      for (const arg of args) {
        const id = fileIdFrom(arg);
        try {
          const file = await ctx.client.get<CanvasFile>(`/files/${id}`);
          let target = join(resolve(opts.out), safeName(file.display_name));
          if (upToDate(target, file)) {
            results.push({ id, name: file.display_name, path: target, status: 'already there' });
            continue;
          }
          if (existsSync(target) && !opts.force) target = freeName(target);
          process.stderr.write(`Downloading ${file.display_name} (${fmtSize(file.size)})…\n`);
          await saveFile(ctx.client, file, target);
          results.push({ id, name: file.display_name, path: target, status: 'downloaded' });
        } catch (error) {
          if (!(error instanceof CliError)) throw error;
          if (error.exitCode === 4) throw error;
          results.push({ id, status: 'failed', error: error.message });
        }
      }
      print(ctx, results, () =>
        results.map((r) => (r.status === 'failed' ? `✗ ${r.id}: ${r.error}` : `${r.status === 'downloaded' ? '✓' : '='} ${r.path}`)).join('\n'),
      );
      if (results.some((r) => r.status === 'failed')) process.exitCode = 1;
    });

  group
    .command('sync <course> [dir]')
    .description("Mirror a course's files into a folder, downloading only what is new or changed")
    .option('--max-size <MB>', 'skip files bigger than this')
    .option('--dry-run', 'only show what would be downloaded')
    .action(async (courseArg: string, dirArg: string | undefined, opts: { maxSize?: string; dryRun?: boolean }, cmd: Command) => {
      const ctx = await contextFor(cmd);
      const course = await resolveCourse(ctx.client, courseArg);
      const root = resolve(dirArg ?? safeName(course.course_code ?? course.name));
      const { entries, via } = await courseFiles(ctx.client, course);
      const maxBytes = opts.maxSize ? Number(opts.maxSize) * 1024 * 1024 : Infinity;
      const summary = { course: course.course_code ?? course.name, folder: root, via, downloaded: [] as string[], unchanged: 0, skipped: [] as { path: string; reason: string }[], failed: [] as { path: string; reason: string }[] };

      await mapLimit(entries, 3, async ({ file, path }) => {
        const target = join(root, path);
        if (relative(root, target).startsWith('..')) return;
        if (upToDate(target, file)) {
          summary.unchanged++;
          return;
        }
        if (!file.url || file.locked_for_user) {
          summary.skipped.push({ path, reason: 'locked' });
          return;
        }
        if (file.size > maxBytes) {
          summary.skipped.push({ path, reason: `larger than ${opts.maxSize} MB (${fmtSize(file.size)})` });
          return;
        }
        if (opts.dryRun) {
          summary.downloaded.push(path);
          return;
        }
        try {
          await saveFile(ctx.client, file, target);
          summary.downloaded.push(path);
          if (!ctx.json) process.stderr.write(`✓ ${path}\n`);
        } catch (error) {
          if (error instanceof CliError && error.exitCode === 4) throw error;
          summary.failed.push({ path, reason: (error as Error).message });
        }
      });
      print(ctx, summary, () =>
        [
          via === 'modules' ? "(This course hides its Files page; synced the files its modules link to.)" : '',
          `${opts.dryRun ? 'Would download' : 'Downloaded'} ${summary.downloaded.length}, unchanged ${summary.unchanged}, skipped ${summary.skipped.length}, failed ${summary.failed.length} → ${root}`,
          ...summary.skipped.map((s) => `  skipped ${s.path}: ${s.reason}`),
          ...summary.failed.map((f) => `  failed ${f.path}: ${f.reason}`),
          ...(opts.dryRun ? summary.downloaded.map((p) => `  ${p}`) : []),
        ]
          .filter(Boolean)
          .join('\n'),
      );
      if (summary.failed.length) process.exitCode = 1;
    });
}
