// Login with a Canvas API access token (Account → Settings → New access token, if
// your school allows it). The token goes in an Authorization header to the Canvas
// host only; Canvas needs no CSRF token alongside it, and there is nothing to renew.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tokenPath, writePrivateJson } from '../config.js';
import type { CanvasAuth, CanvasUser } from './types.js';

export interface SavedToken {
  version: 1;
  baseUrl: string;
  savedAt: string;
  user?: CanvasUser;
  token: string;
}

export class TokenAuth implements CanvasAuth {
  readonly method = 'token';

  constructor(
    private readonly token: string,
    readonly user?: CanvasUser,
    readonly savedAt?: string,
  ) {}

  headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}` };
  }

  absorb(): void {}

  async renew(): Promise<boolean> {
    return false;
  }

  save(): void {}
}

export function loadToken(baseUrl: string): SavedToken | null {
  const file = tokenPath(baseUrl);
  if (!existsSync(file)) return null;
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as SavedToken;
    return data?.version === 1 && typeof data.token === 'string' && data.token ? data : null;
  } catch {
    return null;
  }
}

export function saveToken(saved: SavedToken): void {
  writePrivateJson(tokenPath(saved.baseUrl), saved);
}

export function deleteToken(baseUrl: string): boolean {
  const file = tokenPath(baseUrl);
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}
