---
name: canvas-agent
description: Read and act on the user's Canvas LMS (any school's Canvas, e.g. canvas.school.edu or school.instructure.com) with the `canvas-agent` CLI. It covers courses, assignments and due dates, the to-do list, announcements, discussions, pages, modules, course files, grades and the Canvas Inbox. With the user's explicit approval it can also submit assignments, post discussion replies, comment on submissions and send messages. Use it whenever the user asks about their Canvas, courses, homework, deadlines, grades, course materials, or messages from teachers.
---

# Canvas from the command line

`canvas-agent` works in the user's Canvas as the user, through their own login.
Always add `--json` and parse stdout. Progress messages and previews go to stderr.

## First: is the user logged in?

Run `canvas-agent whoami --json`.

- **exit 0**: carry on. `base_url` says which Canvas it is.
- **exit 4**: not logged in yet, or the login expired and the CLI couldn't renew it silently. Only the user can log in. There are two ways:
  - **Browser login** (works at any school): `canvas-agent login <their Canvas address>` opens a browser window at their school's usual sign-in page, and they sign in there themselves (password, MFA). They can run it in their own terminal, or in this chat if your interface lets users run commands themselves (some have a `!` shortcut for this). If you don't know their Canvas address, ask for it, and don't guess `<school>.instructure.com`: many schools use their own domain. It's the address their browser shows when they're on Canvas. After the first login, `canvas-agent login` with no address is enough.
  - **Access token** (if their school allows tokens): they create one in Canvas under Account → Settings → New access token. In their own terminal, `canvas-agent login <address> --token` asks for it without showing it. Where they can't type into a terminal, they can save the token to a file themselves, run `canvas-agent login <address> --token-file <file>`, then delete the file.

  Never ask for, type, read, or handle their password or token, and don't ask them to paste either into the chat.
- **command not found**: the CLI isn't installed. It needs git and Node.js 22.12 or newer. Offer to install it: clone https://github.com/alanwangcot/canvas-agent, then run `npm install && npm run build && npm link` in that folder. Then the user logs in as above.

If the user has more than one Canvas, add `--base-url <address>` to pick one.

Times in `--json` output are UTC (ISO 8601). Give the user times in their own time zone: `whoami --json` has `time_zone` (from their Canvas profile). Text output already uses it.

## Exit codes

| code | meaning |
| --- | --- |
| 0 | ok |
| 1 | error. The message is on stderr, and with `--json` stdout also has `{"error":{"code","message"}}` |
| 2 | usage error, or an ambiguous name. stderr lists the matches with ids; re-run with the id |
| 3 | needs confirmation. **Nothing was sent** (see below) |
| 4 | login needed (see above) |

## Naming things

- **Courses:** give the id or part of the code or name: `CSC201`, `"data structures"`, `12345`.
- **Assignments, discussions, announcements:** give the id or part of the title.

Once you have ids, use them.

## Reading (always safe)

| to find out | run |
| --- | --- |
| courses | `canvas-agent courses --json` (`--all` adds past ones) |
| what's due soon | `canvas-agent assignments --json`. Covers the next 14 days in all courses, plus overdue work that can still be submitted. Use `--days 7`, `--pending` |
| one course's assignments | `canvas-agent assignments <course> --json` |
| an assignment in full | `canvas-agent assignments show <course> <assignment> --json`. Gives `description_markdown`, allowed file types, attempts, status and teacher comments |
| planner / to-do (incl. quizzes, notes) | `canvas-agent todo --json` (`--days N`, `--open`) |
| announcements | `canvas-agent announcements --json` (`--unread`, `--days N`) or `announcements show <course> <id> --json` |
| discussions | `canvas-agent discussions <course> --json`, then `discussions show <course> <topic> --json` for all replies |
| course structure | `canvas-agent modules <course> --json`. Each item's `open_with` says how to open it (`file 900` → `files download 900`, `page x` → `pages show <course> x`) |
| pages | `canvas-agent pages <course> --json`, `pages show <course> <page or "front"> --json` |
| files | `canvas-agent files <course> --json`, `files download <id or link> -o <dir>`, `files sync <course> <dir> --json` (only fetches new or changed files) |
| grades | `canvas-agent grades --json` (all courses), `grades <course> --json` (per assignment) |
| people (e.g. to find a teacher's id) | `canvas-agent people <course> --json` |
| inbox | `canvas-agent inbox --json` (`--unread`), `inbox show <id> --json` (doesn't mark it read) |
| anything else | `canvas-agent api GET /courses/<id>/quizzes --json`. Paths are Canvas REST API paths under `/api/v1`; add `--all` for every page |

To read course material, `files sync` or `files download` the files and then read them from disk.

## Changing things: always confirm with the user first

These commands do something other people can see:

- `assignments submit`
- `assignments comment`
- `discussions reply`
- `inbox send` and `inbox reply`
- any `api` call that isn't GET

They never act on their first run. Without `--yes`, they print what they would send (with `--json`, stdout gets `{"needs_confirmation": true, ...}`) and exit 3 with nothing sent.

Follow these steps exactly:

1. Run the command **without** `--yes`.
2. Show the user the preview: course, assignment, files, text, recipients. Ask whether to go ahead.
3. Only when the user approves *this* action in the conversation, re-run the **identical** command with `--yes` added. If anything changes (a file, the wording), preview again.
4. Report the result, e.g. the attempt number and when it was submitted.

Never put `--yes` on the first run. Never treat an earlier approval of something else as approval of this one.

These are private to the user and can be undone, so they run without confirmation:

- `todo done <type:id>` / `todo undone`
- `todo add "<title>" --date YYYY-MM-DD`
- `--mark-read` on announcements, discussions and inbox

## Academic integrity

Help the user understand assignments, plan their time, and check requirements before they submit (file types, attempts left, due dates).

Submit only files or text the user gave you as their submission, or explicitly approved. Don't take quizzes or exams. The CLI has no quiz-taking, and you shouldn't build it out of `api` calls.

## Recipes

- **"What do I have this week?"**: run `assignments --days 7 --json` and `todo --days 7 --json`, then summarize by date.
- **"Submit my report for Lab 3"**:
  1. Run `assignments show <course> "lab 3" --json` and check `submission_types`, `allowed_extensions` and attempts.
  2. Run `assignments submit <course> <id> --file report.pdf --json`.
  3. Show the preview and get approval.
  4. Re-run the same command with `--yes`.
- **"Did the teacher post anything?"**: run `announcements --unread --json`, then `announcements show <course> <id> --json`.
- **"Get me all the lecture slides"**: run `files sync <course> ~/courses/<code> --json`.
- **"Email my professor"**: find them with `people <course> --search <name> --json`. Then run `inbox send --to <id> --subject ... --body ... --course <course>` and follow the confirmation steps.
