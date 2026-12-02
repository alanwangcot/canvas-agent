import { afterEach, describe, expect, it } from 'vitest';
import { displayWidth, fmtDate, htmlToMarkdown, safeName, setTimeZone, startOfToday, table, textToHtml, zonedTime } from '../src/format.js';
import { submissionStatus, type Assignment } from '../src/resolve.js';

describe('formatting', () => {
  it('counts emoji and full-width letters as two columns', () => {
    expect(displayWidth('📚 Data')).toBe(7);
    expect(displayWidth('ＡＢ')).toBe(4);
  });

  it('lines up columns that contain emoji', () => {
    const out = table(
      [
        { code: 'ENG101', name: '📚 Academic Writing' },
        { code: 'CSC201', name: 'Data Structures' },
      ],
      [
        { header: 'NAME', value: (r) => r.name },
        { header: 'CODE', value: (r) => r.code },
      ],
    ).split('\n');
    const widths = out.map((l) => displayWidth(l.slice(0, l.lastIndexOf(' ') + 1)));
    expect(widths).toEqual([21, 21, 21]);
  });

  it('escapes text and keeps paragraphs when turning it into HTML', () => {
    expect(textToHtml('a < b\nnext\n\n\nsecond')).toBe('<p>a &lt; b<br>next</p>\n<p>second</p>');
  });

  it('turns Canvas HTML into Markdown, keeping tables and embed links', () => {
    const md = htmlToMarkdown(
      '<h2>Rubric</h2><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><iframe src="https://v.example/1" title="Lecture 1"></iframe>',
    );
    expect(md).toContain('## Rubric');
    expect(md).toMatch(/^\| A +\| B +\|\n\| -+ \| -+ \|\n\| 1 +\| 2 +\|$/m);
    expect(md).toContain('[Lecture 1](https://v.example/1)');
  });

  it('makes names safe as file names', () => {
    expect(safeName('Week 1: Intro/Overview?.pdf')).toBe('Week 1_ Intro_Overview_.pdf');
    expect(safeName('..')).toBe('_');
  });
});

describe('time zones', () => {
  afterEach(() => setTimeZone(undefined));

  it('shows dates in the Canvas profile time zone', () => {
    setTimeZone('America/New_York');
    expect(fmtDate('2026-12-13T15:59:59Z')).toMatch(/^Sun 13 Dec (2026 )?10:59$/);
    setTimeZone('UTC');
    expect(fmtDate('2026-12-13T15:59:59Z')).toMatch(/^Sun 13 Dec (2026 )?15:59$/);
  });

  it('turns a date and time in that zone into the right instant, across daylight saving', () => {
    setTimeZone('America/New_York');
    expect(zonedTime('2026-12-10', '23:59').toISOString()).toBe('2026-12-11T04:59:00.000Z');
    expect(zonedTime('2026-07-01', '12:00').toISOString()).toBe('2026-07-01T16:00:00.000Z');
    expect(startOfToday(new Date('2026-12-02T03:00:00Z')).toISOString()).toBe('2026-12-01T05:00:00.000Z');
  });

  it("ignores a zone it doesn't know", () => {
    setTimeZone('Not/A_Zone');
    expect(fmtDate('2026-12-13T15:59:59Z')).not.toBe('');
  });
});

describe('submission status', () => {
  const base: Assignment = { id: '1', course_id: '1', name: 'A', points_possible: 10, submission_types: ['online_upload'] };
  it.each([
    [{ workflow_state: 'graded', score: 8, grade: '8' }, 'graded 8/10'],
    [{ workflow_state: 'submitted', submitted_at: '2026-11-01T00:00:00Z', late: true }, 'submitted late'],
    [{ workflow_state: 'unsubmitted', missing: true }, 'missing'],
    [{ workflow_state: 'unsubmitted' }, 'not submitted'],
  ])('%o → %s', (submission, expected) => {
    expect(submissionStatus({ ...base, submission })).toBe(expected);
  });
  it('knows paper-only assignments need nothing online', () => {
    expect(submissionStatus({ ...base, submission_types: ['on_paper'] })).toBe('on paper');
  });
});
