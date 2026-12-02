import { gfm } from '@joplin/turndown-plugin-gfm';
import TurndownService from 'turndown';

let turndown: TurndownService | undefined;

/** Canvas rich text (assignment descriptions, pages, posts) as Markdown. */
export function htmlToMarkdown(html?: string | null): string {
  if (!html) return '';
  if (!turndown) {
    turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
    turndown.use(gfm);
    turndown.remove(['script', 'style']);
    turndown.addRule('embeds', {
      filter: ['iframe', 'video', 'audio'],
      replacement: (_content, node) => {
        const el = node as unknown as { getAttribute(name: string): string | null; nodeName: string };
        const src = el.getAttribute('src');
        if (!src) return '';
        const label = el.getAttribute('title') || (el.nodeName === 'IFRAME' ? 'Embedded content' : 'Media');
        return `\n\n[${label}](${src})\n\n`;
      },
    });
  }
  return turndown.turndown(html).trim();
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Plain text as the HTML Canvas stores: blank lines make paragraphs, newlines make <br>. */
export function textToHtml(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

/** The IANA time zone dates are shown in; undefined means this computer's. */
let timeZone: string | undefined;

/** Shows dates in this time zone (the one in your Canvas profile, as Canvas's own pages do). */
export function setTimeZone(zone?: string | null): void {
  timeZone = undefined;
  if (!zone) return;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    timeZone = zone;
  } catch {
    /* unknown zone: keep this computer's */
  }
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** What a clock in the display time zone shows at this instant. */
function wallClock(d: Date): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** The instant a clock in the display time zone shows this date (YYYY-MM-DD) and time (HH:MM). */
export function zonedTime(date: string, time = '00:00'): Date {
  const [y = NaN, m = NaN, d = NaN] = date.split('-').map(Number);
  const [hh = NaN, mm = NaN] = time.split(':').map(Number);
  const wanted = Date.UTC(y, m - 1, d, hh, mm);
  const offset = (t: number) => {
    const c = wallClock(new Date(t));
    return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) - t;
  };
  // Twice, so a daylight-saving change between the guess and the answer is accounted for.
  const first = wanted - offset(wanted);
  return new Date(wanted - offset(first));
}

/** Midnight today, in the display time zone. */
export function startOfToday(now = new Date()): Date {
  const c = wallClock(now);
  return zonedTime(`${c.year}-${c.month}-${c.day}`);
}

export function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameYear = wallClock(d).year === wallClock(new Date()).year;
  const day = d.toLocaleDateString('en-GB', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
  const time = d.toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} ${time}`;
}

/** "in 3d", "in 5h", "2d ago". */
export function relative(iso?: string | null, now = Date.now()): string {
  if (!iso) return '';
  const diff = new Date(iso).getTime() - now;
  if (Number.isNaN(diff)) return '';
  const abs = Math.abs(diff);
  const unit =
    abs >= 86_400_000 ? `${Math.round(abs / 86_400_000)}d` : abs >= 3_600_000 ? `${Math.round(abs / 3_600_000)}h` : `${Math.max(1, Math.round(abs / 60_000))}m`;
  return diff >= 0 ? `in ${unit}` : `${unit} ago`;
}

export function fmtDue(iso?: string | null): string {
  return iso ? `${fmtDate(iso)} (${relative(iso)})` : 'no due date';
}

export function fmtSize(bytes?: number | null): string {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

// Chinese, Japanese and Korean characters take two columns in a terminal.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

export function displayWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) || (ch.codePointAt(0) ?? 0) > 0xffff ? 2 : 1;
  return w;
}

function truncate(s: string, max: number): string {
  if (displayWidth(s) <= max) return s;
  let out = '';
  let w = 0;
  for (const ch of s) {
    const cw = displayWidth(ch);
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

const pad = (s: string, width: number) => s + ' '.repeat(Math.max(0, width - displayWidth(s)));

export interface Column<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
  max?: number;
}

export function table<T>(rows: T[], columns: Column<T>[]): string {
  if (rows.length === 0) return '(none)';
  const cells = rows.map((row) =>
    columns.map((c) => truncate(String(c.value(row) ?? '').replace(/\s+/g, ' ').trim(), c.max ?? 60)),
  );
  const widths = columns.map((c, i) => Math.max(displayWidth(c.header), ...cells.map((r) => displayWidth(r[i]!))));
  const line = (values: string[]) =>
    values
      .map((v, i) => (i === values.length - 1 ? v : pad(v, widths[i]!)))
      .join('  ')
      .trimEnd();
  return [line(columns.map((c) => c.header)), ...cells.map(line)].join('\n');
}

/** "key: value" lines, skipping empty values. */
export function fields(pairs: [string, string | number | null | undefined][]): string {
  const shown = pairs.filter(([, v]) => v !== undefined && v !== null && v !== '');
  const width = Math.max(...shown.map(([k]) => displayWidth(k)));
  return shown.map(([k, v]) => `${pad(`${k}:`, width + 1)} ${v}`).join('\n');
}

/** Runs `fn` over items, `limit` at a time, keeping order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A name that is safe as one path segment on macOS, Windows and Linux. */
export function safeName(name: string): string {
  const cleaned = name
    .replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 180);
  return cleaned || '_';
}
