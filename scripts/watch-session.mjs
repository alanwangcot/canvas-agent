#!/usr/bin/env node
// Measures how long a browser login lasts at your school. Every INTERVAL minutes
// it asks Canvas who you are WITHOUT renewing, and logs the result. When the
// Canvas session dies it tries one silent renewal through your school's sign-in
// (which tells whether that is still alive), then keeps watching the new session.
// It stops when the sign-in wants your password again.
//
//   npm run build && node scripts/watch-session.mjs [minutes]
//
// Log: session-watch.log next to your logins (~/.config/canvas-agent, or
// $CANVAS_AGENT_HOME). Each check is one tiny API call and counts as activity,
// so this measures how long a login lasts with regular use.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBaseUrl, sessionPath, stateDir } from '../dist/config.js';

const baseUrl = findBaseUrl();
if (!baseUrl) {
  console.error('No Canvas yet. Log in first: canvas-agent login <your Canvas address>');
  process.exit(2);
}
const cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
const minutes = Number(process.argv[2] ?? process.env.INTERVAL_MINUTES ?? 10);
const sessionFile = sessionPath(baseUrl);
const logFile = join(stateDir(), 'session-watch.log');

const log = (message) => {
  const line = `${new Date().toISOString()}  ${message}`;
  appendFileSync(logFile, `${line}\n`);
  console.log(line);
};

const savedAt = () => {
  try {
    return JSON.parse(readFileSync(sessionFile, 'utf8')).savedAt;
  } catch {
    return undefined;
  }
};

const age = (since) => {
  const mins = Math.round((Date.now() - new Date(since).getTime()) / 60_000);
  return mins < 120 ? `${mins} min` : `${(mins / 60).toFixed(1)} h`;
};

const run = (args) =>
  new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { timeout: 120_000 }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr }),
    );
  });

let loginAt = savedAt();
log(`watching (every ${minutes} min); current login saved at ${loginAt}`);

for (;;) {
  const now = savedAt();
  if (now && now !== loginAt) {
    log(`login was renewed or redone elsewhere at ${now} (previous one lasted at least ${age(loginAt)})`);
    loginAt = now;
  }
  const check = await run(['whoami', '--json', '--no-auto-login']);
  if (check.code === 0) {
    log(`ok — login alive ${age(loginAt)} after it was made`);
  } else if (check.code === 4) {
    log(`CANVAS SESSION EXPIRED — it lasted about ${age(loginAt)} (between the last ok check and now)`);
    const renew = await run(['whoami', '--json']);
    if (renew.code === 0) {
      log("renewed silently through your school's sign-in (still alive); watching the new login");
      loginAt = savedAt() ?? new Date().toISOString();
    } else {
      log(`SIGN-IN ALSO GONE — silent renewal failed (exit ${renew.code}). Run "canvas-agent login" again.`);
      process.exit(0);
    }
  } else {
    log(`check failed (exit ${check.code}, not a login problem): ${check.stderr.trim().split('\n').pop()}`);
  }
  await new Promise((r) => setTimeout(r, minutes * 60_000));
}
