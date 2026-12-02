#!/usr/bin/env node
import { Command, CommanderError } from 'commander';
import { registerApi } from './commands/api.js';
import { registerAssignments } from './commands/assignments.js';
import { registerAuth } from './commands/auth.js';
import { registerCourses } from './commands/courses.js';
import { registerDiscussions } from './commands/discussions.js';
import { registerFiles } from './commands/files.js';
import { registerInbox } from './commands/inbox.js';
import { registerPages } from './commands/pages.js';
import { registerTodo } from './commands/todo.js';
import { CLI, VERSION } from './config.js';
import { saveLogins } from './context.js';
import { CliError, NeedsConfirmationError } from './errors.js';

const program = new Command(CLI)
  .description(`Canvas LMS from the command line and from AI agents. Start with: ${CLI} login <your Canvas address>`)
  .version(VERSION)
  .option('--json', 'print JSON (for scripts and AI agents)')
  .option('--base-url <url>', 'which Canvas (default: the one you last logged in to, or CANVAS_BASE_URL)')
  .option('--no-auto-login', "don't renew an expired browser session in a hidden browser")
  .showHelpAfterError('(add --help for usage)')
  .exitOverride();

registerAuth(program);
registerCourses(program);
registerAssignments(program);
registerTodo(program);
registerDiscussions(program);
registerPages(program);
registerFiles(program);
registerInbox(program);
registerApi(program);

program.addHelpText(
  'after',
  `
Courses, assignments and topics can be given by id or by (part of) their code or name.

Examples:
  canvas-agent login canvas.school.edu                sign in with your school's login (opens a browser)
  canvas-agent login canvas.school.edu --token        or with a Canvas access token
  canvas-agent assignments                            what's due in the next 14 days
  canvas-agent assignments show CSC201 "Lab 3"
  canvas-agent assignments submit CSC201 "Lab 3" --file lab3.pdf
  canvas-agent files sync CSC201 ~/courses/CSC201
  canvas-agent announcements --unread

Changes other people can see (submitting, commenting, posting, messaging, and
non-GET api calls) show what they will send and ask first; pass --yes to skip
the question. Without a terminal they stop with exit code 3 instead of asking.

Exit codes: 0 ok · 1 error · 2 usage · 3 needs --yes (nothing sent) · 4 login needed`,
);

// `canvas-agent … | head` closes the pipe early; that isn't an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

async function main(): Promise<void> {
  const json = process.argv.includes('--json');
  try {
    await program.parseAsync(process.argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode === 0 ? 0 : 2;
      return;
    }
    if (error instanceof CliError) {
      process.stderr.write(`${CLI}: ${error.message}\n`);
      if (json && !(error instanceof NeedsConfirmationError)) {
        process.stdout.write(`${JSON.stringify({ error: { code: error.code, message: error.message } }, null, 2)}\n`);
      }
      process.exitCode = error.exitCode;
      return;
    }
    process.stderr.write(`${CLI}: unexpected error: ${(error as Error)?.stack ?? String(error)}\n`);
    process.exitCode = 1;
  } finally {
    saveLogins();
  }
}

await main();
