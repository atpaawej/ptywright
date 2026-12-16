import { spawn } from 'node:child_process';
import { existsSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { defaultSocketPath, type DaemonRequest, type DaemonResponse } from './protocol.js';

export class DaemonClient {
  private readonly socketPath: string;
  private nextId = 1;

  constructor(socketPath = defaultSocketPath()) {
    this.socketPath = socketPath;
  }

  async call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    autoStart = true,
  ): Promise<T> {
    if (autoStart && method !== 'ping') {
      await this.ensureDaemon();
    }
    return this.rawCall<T>(method, params);
  }

  private rawCall<T>(method: string, params: Record<string, unknown>): Promise<T> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.socketPath);
      const id = this.nextId++;
      let buffer = '';

      socket.setEncoding('utf8');
      socket.on('connect', () => {
        const req: DaemonRequest = { id, method, params };
        socket.write(JSON.stringify(req) + '\n');
      });

      socket.on('data', (chunk) => {
        buffer += chunk;
        const idx = buffer.indexOf('\n');
        if (idx === -1) return;
        const line = buffer.slice(0, idx).trim();
        socket.end();
        try {
          const res = JSON.parse(line) as DaemonResponse;
          if (res.error) {
            reject(new Error(res.error.message));
          } else {
            resolve(res.result as T);
          }
        } catch (err) {
          reject(err);
        }
      });

      socket.on('error', (err) => reject(err));
    });
  }

  async ensureDaemon(): Promise<void> {
    try {
      await this.rawCall('ping', {});
      return;
    } catch {
      // Stale socket or not started yet
      if (existsSync(this.socketPath)) {
        try {
          unlinkSync(this.socketPath);
        } catch {
          // ignore
        }
      }
    }

    const thisFile = fileURLToPath(import.meta.url);
    const isTs = thisFile.endsWith('.ts');
    const entryFile = fileURLToPath(
      new URL(isTs ? './entry.ts' : './entry.js', import.meta.url),
    );

    const args = isTs
      ? ['--import', 'tsx', entryFile, this.socketPath]
      : [entryFile, this.socketPath];

    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PTYWRIGHT_SOCKET: this.socketPath },
    });
    child.unref();

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      try {
        await this.rawCall('ping', {});
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }

    throw new Error(`Timed out starting ptywright daemon at ${this.socketPath}`);
  }
}
