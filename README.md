<div align="center">

# canvas-agent

**Canvas LMS from your terminal, and from your AI agent.**

Check deadlines, download course files, read grades and messages, and hand in work,<br>
from the command line or just by asking your AI agent.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![Agent skill](https://img.shields.io/badge/agent%20skill-included-8A2BE2)](skills/canvas-agent/SKILL.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#-development)

[Quick start](#-quick-start) · [With an AI agent](#-use-it-with-an-ai-agent) · [Commands](#-commands) · [How it works](#-how-it-works) · [FAQ](#-faq)

</div>

<br>

```console
$ canvas-agent assignments
COURSE  ID   ASSIGNMENT           DUE                       STATUS
CSC201  501  Lab 3: Linked Lists  Fri 04 Dec 23:59 (in 2d)  not submitted
MAT201  733  Problem Set 6        Mon 07 Dec 09:00 (in 5d)  submitted
ENG101  612  Essay Draft          Thu 10 Dec 23:59 (in 8d)  not submitted

$ canvas-agent assignments submit CSC201 "lab 3" --file lab3.pdf
About to submit an assignment:
  Course:     CSC201 – Data Structures
  Assignment: Lab 3: Linked Lists (id 501)
  Due:        Fri 04 Dec 23:59 (in 2d)
  Attempt:    1
  Files:      lab3.pdf (182 KB)
Go ahead? [y/N] y
Uploading lab3.pdf…
Submitted "Lab 3: Linked Lists" (attempt 1, Wed 02 Dec 21:14).
```

## ✨ Features

- **Works with any school's Canvas.** Sign in through your school's usual login page (SSO, MFA and all), or with a Canvas access token. No admin setup needed.
- **Made for AI agents.** Every command has `--json` output and clear exit codes, and the repo ships a ready-made agent skill.
- **Asks before it acts.** Submissions, replies and messages show exactly what will be sent, and only go out once you say yes.
- **Covers a student's whole Canvas.** Deadlines, to-dos, announcements, discussions, pages, modules, files, grades and the Inbox, plus any other Canvas API endpoint.
- **Keeps course files in sync.** `files sync` mirrors a course into folders and only downloads what's new or changed.
- **Careful with your login.** It stays on your computer, readable only by you, and is only ever sent to your Canvas.

## 🚀 Quick start

### Let your agent install it

Paste this into your AI coding agent:

```text
Install canvas-agent for me from https://github.com/alanwangcot/canvas-agent: clone it, install the CLI and its agent skill as the README says, then help me log in.
```

### Or install it yourself

You need [git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/alanwangcot/canvas-agent.git
cd canvas-agent
npm install && npm run build && npm link    # npm link puts `canvas-agent` on your PATH
```

### Log in

Give the address your browser shows when you're on your school's Canvas. Many schools use their own domain (like `canvas.school.edu`), others `school.instructure.com`.

```bash
canvas-agent login canvas.school.edu
```

A browser window opens at your school's usual sign-in page. Sign in as you always do. The window closes by itself once Canvas has loaded, and canvas-agent remembers this Canvas for later commands. The browser login needs Google Chrome or Microsoft Edge; without either, run `npm run browser:install` once in the `canvas-agent` folder.

<details>
<summary><b>Prefer an access token?</b></summary>

<br>

If your school allows them, create one in Canvas under **Account → Settings → New access token**, then:

```bash
canvas-agent login canvas.school.edu --token                 # asks for it without showing it
canvas-agent login canvas.school.edu --token-file token.txt  # or reads it from a file (- for stdin)
```

On a server or in CI, you can skip saving a login entirely: set `CANVAS_TOKEN` and `CANVAS_BASE_URL`.

</details>

## 🤖 Use it with an AI agent

The [`skills/canvas-agent`](skills/canvas-agent/SKILL.md) folder is an agent skill: a `SKILL.md` that teaches your AI agent how to use the CLI safely. If you used the install prompt above, your agent has already set it up. Otherwise, link or copy it into the folder your agent loads skills from (your agent's docs say where). Agents without skill support can still use it: point them at `SKILL.md` from their instructions file.

Then start a new session with your agent and just ask:

> **You:** what's due this week?
>
> **Agent:** You have two things due. *Lab 3: Linked Lists* (CSC201) is due Friday at 23:59 and isn't submitted yet. *Problem Set 6* (MAT201) is due Monday at 09:00, and you've already submitted it.
>
> **You:** submit ~/labs/lab3.pdf for lab 3
>
> **Agent:** Here's what I'd submit: `lab3.pdf` (182 KB) to *Lab 3: Linked Lists* in CSC201, as attempt 1, before the deadline. Should I go ahead?

The skill sets three ground rules for the agent:

- **Nothing goes out without your OK.** The agent shows you every submission, reply or message and waits for your approval.
- **You do the login.** The agent never sees or handles your password or token. When you need to log in, it asks you to run `canvas-agent login` yourself.
- **Academic integrity.** It submits only work you gave it or approved, and never takes quizzes or exams.

To use the skill in one project only, put it in that project's skills folder instead. On Windows, copy the folder rather than linking it.

## 📖 Commands

| Command | What it does |
| --- | --- |
| `courses` | Your courses (`--all` adds past ones) |
| `assignments [course]` | What's due in the next 14 days, plus overdue work you can still submit; or every assignment in one course |
| `assignments show <course> <assignment>` | Instructions, file types, attempts, your submission and feedback |
| `assignments submit <course> <assignment>` | Hand in files (`--file`), text (`--text`) or a link (`--url`) |
| `assignments comment <course> <assignment> <text>` | Comment on your submission |
| `todo` | Your planner. Also `todo done <item>`, `todo undone <item>` and `todo add <title> --date <day>` |
| `announcements [course]` | Recent announcements (`--unread`); `announcements show` reads one |
| `discussions <course>` | Discussion topics; `discussions show` reads one with every reply, `discussions reply` posts |
| `modules <course>` | A course's modules, with the command that opens each item |
| `pages <course>` | A course's pages; `pages show <course> <page>` reads one (or `front`) |
| `files <course>` | A course's files; `files download <id or link>` and `files sync <course> [dir]` |
| `grades [course]` | Your grade in each course, or every graded item in one |
| `people <course>` | Teachers, TAs and classmates (`--search <name>`) |
| `inbox` | Your messages (`--unread`); `inbox show`, `inbox send` and `inbox reply` |
| `api <method> <path>` | Any Canvas REST API endpoint, e.g. `api GET /courses/123/quizzes` |
| `login` · `logout` · `whoami` | Manage your login |

Give courses, assignments and topics by id, or by any part of their code, name or title: `CSC201`, `"data structures"` and `"lab 3"` all work. If a name matches more than one thing, the command lists the matches with their ids. Run `canvas-agent <command> --help` for every option.

<details>
<summary><b>More examples</b></summary>

<br>

```bash
canvas-agent assignments CSC201 --all
canvas-agent assignments submit CSC201 reflection --text-file reflection.txt
canvas-agent assignments comment CSC201 "lab 3" "Re-uploaded with the missing page"
canvas-agent todo --days 7
canvas-agent todo done assignment:501
canvas-agent todo add "Book a study room" --date 2026-12-10
canvas-agent announcements show CSC201 "midterm" --mark-read
canvas-agent discussions reply CSC201 "week 1" "Hi, I'm …"
canvas-agent files download 900 -o ~/Downloads
canvas-agent files sync CSC201 ~/courses/CSC201
canvas-agent people CSC201 --search smith
canvas-agent inbox send --to "Dr Smith" --course CSC201 --subject "Lab 3" --body "…"
canvas-agent api GET /courses/101/quizzes --all
```

</details>

### Options for every command

| Option | What it does |
| --- | --- |
| `--json` | Machine-readable output, for scripts and agents |
| `--base-url <address>` | Use another Canvas, if you have more than one |
| `--no-auto-login` | Don't renew an expired browser login in the background |

### Asking before changes

Anything other people can see asks first: submitting, commenting, discussion replies, messages, and `api` calls other than GET. The command shows exactly what it will send, then asks at a terminal. Without a terminal (a script or an agent), it stops with exit code 3 and sends nothing; run the same command again with `--yes` to go ahead.

Private changes you can undo happen straight away: marking to-dos done or undone, planner notes, and `--mark-read`.

<details>
<summary><b>Exit codes</b></summary>

<br>

| Code | Meaning |
| --- | --- |
| `0` | OK |
| `1` | Error (the message is on stderr; with `--json`, also on stdout) |
| `2` | Usage error, or a name that matches more than one thing |
| `3` | Needs `--yes`; nothing was sent |
| `4` | Login needed |

</details>

## 🧩 How it works

```mermaid
flowchart LR
    you(["You or your agent"]) --> cli["canvas-agent commands"]
    cli --> client["Canvas client"]
    client --> api[("Your Canvas<br/>REST API")]
    client -. "credentials from" .-> auth{{"CanvasAuth"}}
    auth --- browser["Browser login<br/>cookies + CSRF token"]
    auth --- token["Access token<br/>Bearer header"]
```

Each way of logging in lives in [`src/auth/`](src/auth), behind one small interface, [`CanvasAuth`](src/auth/types.ts). The commands and the Canvas client never see cookies or tokens; to add another kind of login, implement that interface.

- **Browser login.** Playwright opens Chrome with its own profile (not your everyday one) at Canvas's `/login`, and Canvas sends it to your school's sign-in. Once the window is back on Canvas, canvas-agent saves the browser's cookies. Later commands are plain HTTPS calls to Canvas's REST API, made the way Canvas's own pages make them: session cookies, plus the `X-CSRF-Token` header on writes. When the session expires, a hidden browser renews it for as long as your school's sign-in remembers you.
- **Access token.** Each request carries `Authorization: Bearer <token>`.

Either way:

- Credentials only ever go to your Canvas. File downloads and uploads that redirect to Instructure's file storage get none.
- A write that fails with a server error is never retried automatically, so nothing gets submitted twice.
- Dates are shown in the time zone of your Canvas profile, as on Canvas's own pages.
- Logins are saved in `~/.config/canvas-agent/`, readable only by you. **Treat them like a password:** don't sync or commit them. `canvas-agent logout --all` removes them, along with the login browser's profile.

## 🔧 Configuration

| Variable | What it does |
| --- | --- |
| `CANVAS_BASE_URL` | Which Canvas to use, instead of the one you last logged in to |
| `CANVAS_TOKEN` | An access token to use instead of a saved login |
| `CANVAS_AGENT_HOME` | Where logins and settings are kept (default `~/.config/canvas-agent`) |
| `CANVAS_AGENT_BROWSER` | A Chrome or Chromium executable for the browser login |
| `CANVAS_AGENT_NO_REFRESH=1` | Same as `--no-auto-login` |

## ❓ FAQ

<details>
<summary><b>Will it work at my school?</b></summary>

<br>

It should work with any Canvas. The browser login just opens Canvas's own sign-in page, so whatever your school uses (SSO, MFA, a Canvas password) works the same way it does in your browser. If the sign-in finishes on a different address of the same Canvas, canvas-agent notices and uses that address. If something doesn't work at your school, please [open an issue](https://github.com/alanwangcot/canvas-agent/issues).

</details>

<details>
<summary><b>My school doesn't allow access tokens.</b></summary>

<br>

That's fine: use the browser login. It needs no token and no setup by your school.

</details>

<details>
<summary><b>How long does a login last?</b></summary>

<br>

A browser login lasts as long as your school allows. When the Canvas session expires, canvas-agent renews it in the background, until your school's sign-in asks for your password again; then commands exit with code 4 and ask you to run `canvas-agent login`. An access token lasts until it expires or you delete it in Canvas. `canvas-agent whoami` shows who you're logged in as, and how.

</details>

<details>
<summary><b>Can my agent do my quizzes?</b></summary>

<br>

No. canvas-agent has no quiz commands, and the skill tells the agent not to take quizzes or exams, or to build that out of `api` calls. It's meant to help you keep track of your coursework, not do it for you.

</details>

<details>
<summary><b>How do I update or uninstall it?</b></summary>

<br>

To update, run this in the `canvas-agent` folder:

```bash
git pull && npm install && npm run build
```

To uninstall:

```bash
canvas-agent logout --all && npm uninstall -g canvas-agent
```

Then delete the folder, and the skill's link or copy in your agent's skills folder.

</details>

## 💻 Development

```bash
npm run verify             # typecheck, build and run every test
npm run dev -- courses     # run from source
```

The tests run the real CLI against a mock Canvas and a mock single sign-on server on a second host, with a real headless Chromium for the browser login. They cover the login handshake and renewal, token login, cookie, CSRF and token handling, uploads and cross-host downloads, the confirmation gate, and every command. Set `CANVAS_AGENT_TEST_BROWSER` if Chrome or Chromium isn't in a standard place; without a browser, the browser-login tests are skipped.

`scripts/watch-session.mjs` logs how long a browser login lasts at your school before it asks for your password again.

Issues and pull requests are welcome, especially reports of how the login works at your school.

## 🙏 Credits

canvas-agent is based on ideas and code from [solomonneas/canvas-cli](https://github.com/solomonneas/canvas-cli) and [jasp-nerd/canvas-course-downloader](https://github.com/jasp-nerd/canvas-course-downloader). Both are MIT-licensed.

canvas-agent is an unofficial project, not affiliated with Instructure or any school.

## 📄 License

[MIT](LICENSE) 
