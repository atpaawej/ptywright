import os from 'node:os';
import path from 'node:path';

export interface DaemonRequest {
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface DaemonResponse {
  id: number | string;
  result?: unknown;
  error?: { message: string };
}

export function defaultSocketPath(): string {
  if (process.env.PTYWRIGHT_SOCKET) {
    return process.env.PTYWRIGHT_SOCKET;
  }
  const runtimeDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
  return path.join(runtimeDir, `ptywright-${uid}.sock`);
}
