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

[Quick start](#-quick-start) · [With an AI agent](#-use-it-with-an-ai-agent) · [Commands](#-commands) · [How it works](#-how-it-works) · [FAQ](#-faq) · [简体中文](#简体中文)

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

---

# 简体中文

**用终端或 AI 助手访问学校的 Canvas。**

你可以在命令行里查看作业截止时间、下载课件、查询成绩和消息，也可以直接请 AI 助手帮你提交作业。

[快速开始](#-快速开始) · [配合 AI 助手使用](#-配合-ai-助手使用) · [命令速查](#-命令速查) · [工作原理](#-工作原理) · [常见问题](#-常见问题) · [English](#canvas-agent)

下面的终端示例先列出各门课即将截止的作业，再把 `lab3.pdf` 提交给 CSC201 的第三次实验。输入 `y` 确认后，文件才会开始上传。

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

## ✨ 主要功能

- **使用学校账号登录。** 你可以沿用学校的单点登录（SSO）和多因素认证（MFA），也可以使用 Canvas 访问令牌。学校管理员无须另外配置。
- **支持 AI 助手和脚本。** 每条命令都支持 `--json` 输出，并用退出码标明执行结果。仓库也附带了供 AI 助手使用的技能文件。
- **发送前可以核对内容。** 提交作业、发表评论、回复讨论或发送消息时，工具会先展示待发送的内容，等你确认后才发送。
- **可以查阅日常学习资料。** 你可以查看截止时间、待办事项、公告、讨论、课程页面、模块、文件、成绩和收件箱，也可以直接调用其他 Canvas API 接口。
- **可以按课程同步文件。** `files sync` 会按课程原有的文件夹结构保存文件。再次同步时，它只会下载新增或有变动的文件。
- **登录凭据保存在本机。** 只有你的本机账户可以读取凭据，工具只会把凭据发送给你登录的 Canvas。

## 🚀 快速开始

### 让 AI 助手安装

你可以把下面这段话发给你的 AI 编程助手。

```text
请帮我安装 canvas-agent。请克隆下面的仓库，按 README 安装命令行工具和配套的 AI 助手技能，然后指导我登录。
https://github.com/alanwangcot/canvas-agent
```

### 手动安装

安装前请准备好 Git 和 22.12 或更新版本的 Node.js。运行以下命令后，就可以在终端里直接使用 `canvas-agent`。[Git 下载](https://git-scm.com) · [Node.js 下载](https://nodejs.org)

```bash
git clone https://github.com/alanwangcot/canvas-agent.git
cd canvas-agent
npm install && npm run build && npm link
```

### 登录

先在浏览器里打开学校的 Canvas，再用地址栏里的域名替换下面的 `canvas.school.edu`。有些学校使用 `school.instructure.com` 这样的域名。

```bash
canvas-agent login canvas.school.edu
```

工具会打开学校平时使用的登录页。按平时的方式登录即可。Canvas 加载完成后，窗口会自动关闭，之后的命令会沿用这次登录的 Canvas 地址。浏览器登录可以使用 Google Chrome 或 Microsoft Edge。如果两者都没有安装，请先在 `canvas-agent` 目录里运行一次 `npm run browser:install`。

<details>
<summary><b>怎样用访问令牌登录？</b></summary>

<br>

如果学校允许使用访问令牌，可以在 Canvas 的「账户 → 设置 → 新建访问令牌」（Account → Settings → New access token）中创建令牌，然后任选一种方式登录。

```bash
canvas-agent login canvas.school.edu --token                 # 按提示输入令牌，输入内容不会显示在屏幕上
canvas-agent login canvas.school.edu --token-file token.txt  # 从文件读取令牌。用 - 代替文件名可从标准输入读取
```

在服务器或持续集成（CI）环境中，可以直接设置 `CANVAS_TOKEN` 和 `CANVAS_BASE_URL` 两个环境变量，无须保存登录信息。

</details>

## 🤖 配合 AI 助手使用

仓库里的 `skills/canvas-agent` 目录包含一份 `SKILL.md`，里面写明了助手怎样调用命令行工具，以及哪些操作要先征求你的同意。如果你用了上面的安装提示词，助手在安装时就会配置好这项技能。[查看技能文件](skills/canvas-agent/SKILL.md)

手动安装时，请按助手文档找到它读取技能的目录，然后把整个 `skills/canvas-agent` 文件夹复制或链接进去。Windows 用户请直接复制文件夹。如果只想在一个项目中使用，可以把它放进该项目的技能目录。如果助手不支持加载技能，可以在它的指令文件中写明 `SKILL.md` 的路径，让它读取这份说明。

配置完成后，新开一个助手会话就可以直接提问。

> **你：** 这周有哪些作业到期？
>
> **助手：** 有两项。CSC201 的 *Lab 3: Linked Lists* 周五 23:59 截止，你还没有提交。MAT201 的 *Problem Set 6* 周一 09:00 截止，你已经提交了。
>
> **你：** 帮我把 `~/labs/lab3.pdf` 交到第三次实验。
>
> **助手：** 我准备把 `lab3.pdf`（182 KB）提交到 CSC201 的 *Lab 3: Linked Lists*。这是第一次提交，目前还在截止时间内。确认提交吗？

这份技能文件对助手有三项要求。

- **发送前必须征得你的同意。** 每次提交作业、回复讨论或发送消息时，助手都会先展示内容，等你确认后再发送。
- **登录由你本人完成。** 需要登录时，助手会请你自行运行 `canvas-agent login`。你可以直接在登录页输入密码，或在终端输入令牌，助手不会接触这些凭据。
- **提交作业须遵守学术诚信要求。** 助手只能提交你提供或明确认可的作业，不能代做测验或考试。

## 📖 命令速查

下表中的命令都接在 `canvas-agent` 后面，例如 `canvas-agent courses`。

| 命令 | 用途 |
| --- | --- |
| `courses` | 列出你的课程。加上 `--all` 可包含已结束的课程。 |
| `assignments [course]` | 默认列出各门课未来 14 天内到期的作业，以及近期已逾期但仍可补交的作业。指定课程后会列出该课程的全部作业。 |
| `assignments show <course> <assignment>` | 查看作业要求、允许的文件类型、提交次数、自己的提交记录和教师反馈。 |
| `assignments submit <course> <assignment>` | 提交文件（`--file`）、文本（`--text`）或链接（`--url`）。 |
| `assignments comment <course> <assignment> <text>` | 在自己提交的作业下留言。 |
| `todo` | 查看待办事项。用 `todo done <item>` 标为完成，`todo undone <item>` 撤销完成标记，或用 `todo add <title> --date <day>` 添加待办。 |
| `announcements [course]` | 查看近期公告，可用 `--unread` 筛选未读公告，用 `announcements show` 阅读全文。 |
| `discussions <course>` | 列出讨论主题。用 `discussions show` 查看主题和全部回复，用 `discussions reply` 发表回复。 |
| `modules <course>` | 查看课程模块、模块中的条目及其打开方式。 |
| `pages <course>` | 列出课程页面。用 `pages show <course> <page>` 阅读指定页面，把 `<page>` 换成 `front` 可以阅读首页。 |
| `files <course>` | 列出课程文件。用 `files download <id or link>` 下载文件，用 `files sync <course> [dir]` 同步课程文件夹。 |
| `grades [course]` | 查看各门课的当前成绩，或指定课程查看各项作业的成绩。 |
| `people <course>` | 列出教师、助教和同学，可用 `--search <name>` 按姓名搜索。 |
| `inbox` | 查看收件箱，可用 `--unread` 筛选未读消息。`inbox show`、`inbox send` 和 `inbox reply` 分别用于阅读、发送和回复消息。 |
| `api <method> <path>` | 调用任意 Canvas REST API 接口，例如 `api GET /courses/123/quizzes`。 |
| `login` · `logout` · `whoami` | 登录、退出登录或查看当前登录身份。 |

指定课程、作业或讨论主题时，可以输入 ID，也可以输入代码、名称或标题中的一部分，例如 `CSC201`、`"data structures"` 或 `"lab 3"`。如果同时匹配到多项，工具会列出各项的名称和 ID，你可以用 ID 指定其中一项。运行 `canvas-agent <command> --help` 可以查看该命令的全部选项。

<details>
<summary><b>更多命令示例</b></summary>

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

### 通用选项

| 选项 | 用途 |
| --- | --- |
| `--json` | 输出 JSON，供脚本和 AI 助手读取。 |
| `--base-url <address>` | 指定本次命令要访问的 Canvas 地址，适合有多个 Canvas 账户的用户。 |
| `--no-auto-login` | 浏览器登录会话过期后，禁止工具在后台自动续期。 |

### 操作前的确认

提交作业、给作业留言、回复讨论和发送消息时，其他人都能看到你发送的内容。工具会先展示操作详情，请你在终端确认。通过 `api` 发起 GET 以外的请求时也会要求确认。

脚本或 AI 助手在没有交互式终端的环境中运行这些命令时，工具会以退出码 `3` 结束，此时尚未发送任何内容。核对并同意后，可以给原命令加上 `--yes` 再次运行。

只有你自己能看到且可以撤销的操作会立即生效，例如标记或取消标记已完成的待办事项、添加个人待办笔记，以及使用 `--mark-read` 标记为已读。

<details>
<summary><b>退出码</b></summary>

<br>

| 退出码 | 含义 |
| --- | --- |
| `0` | 执行成功。 |
| `1` | 执行出错。错误信息会写入标准错误流（stderr）。使用 `--json` 时，标准输出流（stdout）也会包含错误信息。 |
| `2` | 命令用法有误，或输入的名称匹配到多个结果。 |
| `3` | 操作需要确认，本次没有发送任何内容。确认后可加上 `--yes` 重试。 |
| `4` | 需要登录。 |

</details>

## 🧩 工作原理

```mermaid
flowchart LR
    you(["你或你的 AI 助手"]) --> cli["canvas-agent 命令"]
    cli --> client["Canvas 客户端"]
    client --> api[("学校的 Canvas<br/>REST API")]
    client -. "通过接口完成身份验证" .-> auth{{"CanvasAuth"}}
    auth --- browser["浏览器登录<br/>Cookie 和 CSRF 令牌"]
    auth --- token["访问令牌<br/>Bearer 请求头"]
```

两种登录方式都实现了同一个 `CanvasAuth` 接口。命令和 Canvas 客户端通过这个接口完成身份验证，无须直接读取 Cookie 或令牌。要支持新的登录方式，可以在 `src/auth/` 中实现这个接口。[认证实现](src/auth) · [CanvasAuth 接口定义](src/auth/types.ts)

- **浏览器登录。** Playwright 会用独立的浏览器配置打开 Canvas 的 `/login` 页面，然后由 Canvas 跳转到学校的登录页。登录成功并跳回 Canvas 后，工具会保存会话 Cookie。之后，工具会像 Canvas 网页一样通过 HTTPS 调用 REST API，请求会携带会话 Cookie，写入时也会带上 `X-CSRF-Token` 请求头。会话过期后，只要学校的登录系统仍记得你的身份，工具就可以在后台打开浏览器并自动续期。
- **访问令牌登录。** 每次请求都会通过 `Authorization: Bearer <token>` 请求头携带访问令牌。

这两种登录方式遵循相同的规则。

- 工具只会把登录凭据发送给你登录的 Canvas。上传或下载文件时，如果请求被重定向到 Instructure 的文件存储服务，发往该服务的请求不会携带 Canvas 登录凭据。
- 如果服务器在写入时返回错误，工具不会自动重试，以免重复提交。
- 日期和时间会按你在 Canvas 个人资料中设置的时区显示，与 Canvas 网页一致。
- 登录信息保存在 `~/.config/canvas-agent/` 中，只有你的本机账户可以读取。**请像保管密码一样保管这些文件**，避免将它们同步到云端或提交到代码仓库。运行 `canvas-agent logout --all` 会清除所有已保存的登录信息和登录专用的浏览器配置。

## 🔧 配置

| 环境变量 | 用途 |
| --- | --- |
| `CANVAS_BASE_URL` | 指定要使用的 Canvas 地址，覆盖上次登录的地址。 |
| `CANVAS_TOKEN` | 使用指定的访问令牌登录，优先于本机保存的登录信息。 |
| `CANVAS_AGENT_HOME` | 指定保存登录信息和设置的目录，默认为 `~/.config/canvas-agent`。 |
| `CANVAS_AGENT_BROWSER` | 指定浏览器登录使用的 Chrome 或 Chromium 可执行文件路径。 |
| `CANVAS_AGENT_NO_REFRESH=1` | 禁用后台自动续期，等同于 `--no-auto-login`。 |

## ❓ 常见问题

<details>
<summary><b>我所在的学校可以用吗？</b></summary>

<br>

只要学校使用 Canvas，通常就可以使用这个工具。浏览器会打开 Canvas 自己的登录页，因此单点登录、多因素认证和 Canvas 密码登录都可以按平时的方式操作。如果登录完成后跳转到同一套 Canvas 的另一个地址，工具会自动识别并使用新地址。遇到学校登录流程不兼容的情况，欢迎在 GitHub 上反馈。[提交问题](https://github.com/alanwangcot/canvas-agent/issues)

</details>

<details>
<summary><b>学校不允许使用访问令牌，怎么办？</b></summary>

<br>

可以使用浏览器登录。你只需在学校的登录页完成身份验证，无须创建令牌，也无须请学校管理员修改设置。

</details>

<details>
<summary><b>登录一次可以用多久？</b></summary>

<br>

Canvas 会话过期后，只要学校的登录系统仍认可这次登录，工具就会在后台续期。如果学校要求重新输入密码，命令会以退出码 `4` 结束，并提示你再次运行 `canvas-agent login`。访问令牌在到期前有效，也可以提前在 Canvas 中删除。运行 `canvas-agent whoami` 可以查看当前账号和登录方式。

</details>

<details>
<summary><b>助手可以替我参加测验吗？</b></summary>

<br>

不可以。canvas-agent 没有作答测验的命令。配套技能也明确禁止助手代做测验或考试，包括通过组合 `api` 调用来作答。你可以请助手查看课程安排和截止时间。

</details>

<details>
<summary><b>怎样更新或卸载？</b></summary>

<br>

要更新工具，请在 `canvas-agent` 目录中运行以下命令。

```bash
git pull && npm install && npm run build
```

要卸载工具，请先清除登录信息并卸载命令行程序。

```bash
canvas-agent logout --all && npm uninstall -g canvas-agent
```

然后可以删除本地的 `canvas-agent` 仓库目录，以及助手技能目录中的链接或副本。

</details>

## 💻 开发

```bash
npm run verify             # 检查类型、构建项目并运行全部测试
npm run dev -- courses     # 直接从源码运行 courses 命令
```

测试会运行实际的命令行程序，让它连接到模拟的 Canvas 服务。另一个主机上的服务模拟学校的单点登录流程，浏览器登录测试会启动真正的无界面 Chromium。测试覆盖首次登录、会话续期、令牌登录、Cookie 和 CSRF 令牌处理、文件上传、跨主机下载、发送前确认及所有命令。如果 Chrome 或 Chromium 装在非标准位置，可以通过 `CANVAS_AGENT_TEST_BROWSER` 指定路径。找不到浏览器时，测试会跳过浏览器登录用例。

`scripts/watch-session.mjs` 可以记录从浏览器登录成功到学校再次要求输入密码之间经过了多久。

欢迎提交 issue 或 pull request，尤其欢迎反馈你所在学校的 Canvas 登录情况。

## 🙏 致谢

canvas-agent 借鉴了两个开源项目的设计和代码，它们均采用 MIT 许可证。[solomonneas/canvas-cli](https://github.com/solomonneas/canvas-cli) · [jasp-nerd/canvas-course-downloader](https://github.com/jasp-nerd/canvas-course-downloader)

canvas-agent 是独立的非官方项目，与 Instructure 或任何学校均无隶属关系。

## 📄 许可证

[MIT 许可证](LICENSE)
