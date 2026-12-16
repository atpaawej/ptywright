import { existsSync, unlinkSync } from 'node:fs';
import net from 'node:net';
import { SessionManager } from '../core/session.js';
import type {
  OpenOptions,
  ScreenshotOptions,
  SendOptions,
  SnapshotOptions,
  WaitForOptions,
} from '../core/types.js';
import { defaultSocketPath, type DaemonRequest, type DaemonResponse } from './protocol.js';

export interface DaemonServerHandle {
  socketPath: string;
  close: () => Promise<void>;
}

/**
 * Start the Unix-socket JSON-RPC daemon owning live PtySessions.
 */
export async function startDaemonServer(
  socketPath = defaultSocketPath(),
): Promise<DaemonServerHandle> {
  if (existsSync(socketPath)) {
    unlinkSync(socketPath);
  }

  const manager = new SessionManager();

  const dispatch = async (req: DaemonRequest): Promise<unknown> => {
    const p = (req.params ?? {}) as Record<string, unknown>;
    switch (req.method) {
      case 'ping':
        return { ok: true, pid: process.pid };
      case 'open':
        return manager.open(p as OpenOptions);
      case 'send': {
        const session = manager.get(String(p.sessionId));
        return session.send(p as unknown as SendOptions);
      }
      case 'snapshot': {
        const session = manager.get(String(p.sessionId));
        return session.snapshot(p as SnapshotOptions);
      }
      case 'screenshot': {
        const session = manager.get(String(p.sessionId));
        const png = await session.screenshot(p as ScreenshotOptions);
        const snapshot = await session.snapshot();
        return { screenshotBase64: png.toString('base64'), snapshot };
      }
      case 'wait_for': {
        const session = manager.get(String(p.sessionId));
        return session.waitFor(p as WaitForOptions);
      }
      case 'resize': {
        const session = manager.get(String(p.sessionId));
        return session.resize(Number(p.cols), Number(p.rows), {
          settle: p.settle as SendOptions['settle'],
          screenshot: Boolean(p.screenshot),
          ruler: Boolean(p.ruler),
        });
      }
      case 'list':
        return { sessions: manager.list() };
      case 'close':
        await manager.close(
          String(p.sessionId),
          (p.signal as 'SIGTERM' | 'SIGKILL') ?? 'SIGTERM',
        );
        return { closed: true };
      case 'shutdown':
        setImmediate(() => {
          void shutdown().then(() => process.exit(0));
        });
        return { ok: true };
      default:
        throw new Error(`Unknown daemon method: ${req.method}`);
    }
  };

  const server = net.createServer((socket) => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let newlineIdx: number;
      while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line) continue;

        void (async () => {
          let id: number | string = 0;
          try {
            const req = JSON.parse(line) as DaemonRequest;
            id = req.id;
            const result = await dispatch(req);
            const res: DaemonResponse = { id, result };
            socket.write(JSON.stringify(res) + '\n');
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            const res: DaemonResponse = { id, error: { message } };
            socket.write(JSON.stringify(res) + '\n');
          }
        })();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const shutdown = async () => {
    await manager.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (existsSync(socketPath)) {
      try {
        unlinkSync(socketPath);
      } catch {
        // ignore
      }
    }
  };

  return { socketPath, close: shutdown };
}
