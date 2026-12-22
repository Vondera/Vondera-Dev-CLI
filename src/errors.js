/**
 * Exit codes are a stable contract for scripts and agents (see README → "Scripting and AI agents").
 * 0 ok · 1 generic · 2 usage · 3 not logged in · 4 not approved / not allowed · 5 check failed.
 */
export const EXIT = { OK: 0, GENERIC: 1, USAGE: 2, NOT_LOGGED_IN: 3, FORBIDDEN: 4, CHECK_FAILED: 5 };

/** A message meant for the person at the terminal (no stack trace). `exitCode`/`code` pin the contract. */
export class CliError extends Error {
  constructor(message, { exitCode, code, details } = {}) {
    super(message);
    this.exitCode = exitCode;
    this.cliCode = code;
    this.details = details; // extra JSON merged into the --json error document
  }
}

/** Wrong command, option or missing argument; also "re-run with --yes". */
export class UsageError extends CliError {
  constructor(message, code = 'USAGE') {
    super(message, { exitCode: EXIT.USAGE, code });
  }
}

export const FORBIDDEN_CODES = new Set(['DEVELOPER_NOT_APPROVED', 'CLI_ACTION_NOT_ALLOWED', 'MFA_ENABLE_REQUIRED', 'NOT_TEAM_MEMBER', 'TEAM_ROLE_NOT_ALLOWED']);

/** Any thrown value → `{ exit, code, message }` for the exit status and the --json error document. */
export function classify(error) {
  const server = typeof error?.code === 'string' ? error.code : undefined; // set by api.js from the response
  const status = error?.status;
  let exit = error?.exitCode;
  if (exit === undefined) {
    if (FORBIDDEN_CODES.has(server) || status === 403) exit = EXIT.FORBIDDEN;
    else if (server === 'MFA_REQUIRED' || status === 401) exit = EXIT.NOT_LOGGED_IN;
    else if (error?.data?.check) exit = EXIT.CHECK_FAILED;
    else exit = EXIT.GENERIC;
  }
  const fallback = error instanceof CliError || server || status ? undefined : 'INTERNAL';
  const code = error?.cliCode ?? server ?? (status ? `HTTP_${status}` : fallback ?? 'ERROR');
  return { exit, code, message: error?.message ?? String(error) };
}
