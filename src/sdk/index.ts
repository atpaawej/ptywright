import { SessionManager, type PtySession } from '../core/session.js';
import type {
  ActionResult,
  InputSpec,
  OpenOptions,
  PointerAction,
  ScreenshotOptions,
  SessionSummary,
  SettleOptions,
  Snapshot,
  SnapshotOptions,
  WaitForOptions,
} from '../core/types.js';
import { DaemonClient } from '../daemon/client.js';

export * from '../core/types.js';

/** High-level handle for interacting with a single Session in tests or scripts. */
export class TerminalSession {
  constructor(
    readonly sessionId: string,
    private readonly backend: SessionBackend,
  ) {}

  openSnapshot?: Snapshot;

  send(
    input: InputSpec,
    options: {
      settle?: SettleOptions;
      includeStyles?: boolean;
      includeScrollback?: number;
      screenshot?: boolean;
      ruler?: boolean;
    } = {},
  ): Promise<ActionResult> {
    return this.backend.send(this.sessionId, { input, ...options });
  }

  type(text: string, options?: { paste?: boolean; screenshot?: boolean }): Promise<ActionResult> {
    return this.send({ text, paste: options?.paste }, { screenshot: options?.screenshot });
  }

  press(keys: string | string[], options?: { screenshot?: boolean }): Promise<ActionResult> {
    const list = Array.isArray(keys) ? keys : [keys];
    return this.send({ keys: list }, { screenshot: options?.screenshot });
  }

  click(col: number, row: number, button: PointerAction['button'] = 'left'): Promise<ActionResult> {
    return this.send({ pointer: { action: 'click', col, row, button } });
  }

  snapshot(options: SnapshotOptions = {}): Promise<Snapshot> {
    return this.backend.snapshot(this.sessionId, options);
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    const res = await this.backend.screenshot(this.sessionId, options);
    return Buffer.from(res.screenshotBase64, 'base64');
  }

  waitFor(options: WaitForOptions): Promise<ActionResult> {
    return this.backend.waitFor(this.sessionId, options);
  }

  resize(
    cols: number,
    rows: number,
    options: { settle?: SettleOptions; screenshot?: boolean; ruler?: boolean } = {},
  ): Promise<ActionResult> {
    return this.backend.resize(this.sessionId, cols, rows, options);
  }

  close(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    return this.backend.close(this.sessionId, signal);
  }

  /** Assert that pattern appears in the current Viewport (waiting up to timeoutMs). */
  async expectText(pattern: string, options: { regex?: boolean; timeoutMs?: number } = {}): Promise<ActionResult> {
    return this.waitFor({
      pattern,
      regex: options.regex,
      timeoutMs: options.timeoutMs ?? 5000,
    });
  }
}

interface SessionBackend {
  open(options?: OpenOptions): Promise<ActionResult>;
  send(sessionId: string, options: Record<string, unknown>): Promise<ActionResult>;
  snapshot(sessionId: string, options?: SnapshotOptions): Promise<Snapshot>;
  screenshot(
    sessionId: string,
    options?: ScreenshotOptions,
  ): Promise<{ screenshotBase64: string; snapshot: Snapshot }>;
  waitFor(sessionId: string, options: WaitForOptions): Promise<ActionResult>;
  resize(
    sessionId: string,
    cols: number,
    rows: number,
    options?: { settle?: SettleOptions; screenshot?: boolean; ruler?: boolean },
  ): Promise<ActionResult>;
  list(): Promise<SessionSummary[]>;
  close(sessionId: string, signal?: 'SIGTERM' | 'SIGKILL'): Promise<void>;
  dispose(): Promise<void>;
}

class InProcessBackend implements SessionBackend {
  private readonly manager = new SessionManager();

  open(options?: OpenOptions): Promise<ActionResult> {
    return this.manager.open(options);
  }

  send(sessionId: string, options: Record<string, unknown>): Promise<ActionResult> {
    const s: PtySession = this.manager.get(sessionId);
    return s.send(options as unknown as Parameters<PtySession['send']>[0]);
  }

  snapshot(sessionId: string, options?: SnapshotOptions): Promise<Snapshot> {
    return this.manager.get(sessionId).snapshot(options);
  }

  async screenshot(
    sessionId: string,
    options?: ScreenshotOptions,
  ): Promise<{ screenshotBase64: string; snapshot: Snapshot }> {
    const session = this.manager.get(sessionId);
    const png = await session.screenshot(options);
    const snapshot = await session.snapshot();
    return { screenshotBase64: png.toString('base64'), snapshot };
  }

  waitFor(sessionId: string, options: WaitForOptions): Promise<ActionResult> {
    return this.manager.get(sessionId).waitFor(options);
  }

  resize(
    sessionId: string,
    cols: number,
    rows: number,
    options?: { settle?: SettleOptions; screenshot?: boolean; ruler?: boolean },
  ): Promise<ActionResult> {
    return this.manager.get(sessionId).resize(cols, rows, options);
  }

  async list(): Promise<SessionSummary[]> {
    return this.manager.list();
  }

  close(sessionId: string, signal?: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    return this.manager.close(sessionId, signal);
  }

  dispose(): Promise<void> {
    return this.manager.closeAll();
  }
}

class SocketBackend implements SessionBackend {
  private readonly client: DaemonClient;

  constructor(socketPath?: string) {
    this.client = new DaemonClient(socketPath);
  }

  open(options?: OpenOptions): Promise<ActionResult> {
    return this.client.call('open', (options ?? {}) as Record<string, unknown>);
  }

  send(sessionId: string, options: Record<string, unknown>): Promise<ActionResult> {
    return this.client.call('send', { sessionId, ...options });
  }

  snapshot(sessionId: string, options?: SnapshotOptions): Promise<Snapshot> {
    return this.client.call('snapshot', { sessionId, ...(options ?? {}) });
  }

  screenshot(
    sessionId: string,
    options?: ScreenshotOptions,
  ): Promise<{ screenshotBase64: string; snapshot: Snapshot }> {
    return this.client.call('screenshot', { sessionId, ...(options ?? {}) });
  }

  waitFor(sessionId: string, options: WaitForOptions): Promise<ActionResult> {
    return this.client.call('wait_for', { sessionId, ...options });
  }

  resize(
    sessionId: string,
    cols: number,
    rows: number,
    options?: { settle?: SettleOptions; screenshot?: boolean; ruler?: boolean },
  ): Promise<ActionResult> {
    return this.client.call('resize', { sessionId, cols, rows, ...(options ?? {}) });
  }

  async list(): Promise<SessionSummary[]> {
    const res = await this.client.call<{ sessions: SessionSummary[] }>('list', {});
    return res.sessions;
  }

  async close(sessionId: string, signal?: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    await this.client.call('close', { sessionId, signal });
  }

  async dispose(): Promise<void> {
    // Daemon persists across client instances unless explicitly shut down.
  }
}

export interface PtywrightOptions {
  /** Use an in-process SessionManager (ideal for isolated tests) or connect to the daemon. */
  mode?: 'in-process' | 'daemon';
  socketPath?: string;
}

/** Main SDK entry point for launching and controlling terminal Sessions. */
export class Ptywright {
  private readonly backend: SessionBackend;

  constructor(options: PtywrightOptions = {}) {
    this.backend =
      options.mode === 'daemon'
        ? new SocketBackend(options.socketPath)
        : new InProcessBackend();
  }

  async open(options: OpenOptions = {}): Promise<TerminalSession> {
    const res = await this.backend.open(options);
    const session = new TerminalSession(res.snapshot.sessionId, this.backend);
    session.openSnapshot = res.snapshot;
    return session;
  }

  attach(sessionId: string): TerminalSession {
    return new TerminalSession(sessionId, this.backend);
  }

  list(): Promise<SessionSummary[]> {
    return this.backend.list();
  }

  close(sessionId: string, signal?: 'SIGTERM' | 'SIGKILL'): Promise<void> {
    return this.backend.close(sessionId, signal);
  }

  dispose(): Promise<void> {
    return this.backend.dispose();
  }
}
