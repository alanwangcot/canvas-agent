/**
 * Exit codes are part of the interface agents rely on:
 *   0 ok · 1 error · 2 usage · 3 needs confirmation (nothing was sent) · 4 login needed
 */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
    readonly code = 'error',
  ) {
    super(message);
    this.name = 'CliError';
  }
}

export class AuthRequiredError extends CliError {
  constructor(message = 'Not logged in to Canvas, or the session expired. Run: canvas-agent login') {
    super(message, 4, 'auth_required');
    this.name = 'AuthRequiredError';
  }
}

export class NeedsConfirmationError extends CliError {
  constructor(message = 'Nothing was sent. Re-run the same command with --yes to do it.') {
    super(message, 3, 'needs_confirmation');
    this.name = 'NeedsConfirmationError';
  }
}

export class CanvasHttpError extends CliError {
  constructor(
    readonly status: number,
    readonly url: string,
    detail: string,
  ) {
    super(`Canvas returned ${status} for ${new URL(url).pathname}${detail ? `: ${detail}` : ''}`, 1, `http_${status}`);
    this.name = 'CanvasHttpError';
  }
}
