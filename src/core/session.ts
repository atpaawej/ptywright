import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import pty, { type IPty } from 'node-pty';
import xtermHeadless from '@xterm/headless';
import type { Terminal as TerminalType } from '@xterm/headless';
const { Terminal } = xtermHeadless;
import { encodeKey, encodePointer, encodeText, type KeyEncodeMode } from './keys.js';
import { renderTerminalToPng } from './renderer.js';
import { extractSnapshot } from './snapshot.js';
import type {
  ActionResult,
  Delta,
  OpenOptions,
  ScreenshotOptions,
  SendOptions,
  SessionStatus,
  SessionSummary,
  SettleOptions,
  Snapshot,
  SnapshotOptions,
  WaitForOptions,
} from './types.js';

const DEFAULT_COLS = 100;
const DEFAULT_ROWS = 30;
const DEFAULT_QUIET_MS = 150;
const DEFAULT_MAX_WAIT_MS = 1500;
const DEFAULT_IDLE_TTL_MS = 20 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Read foreground process name via Linux /proc/<pid>/stat -> tpgid -> comm. */
function readForegroundProcess(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    if (closeParen === -1) return null;
    const afterComm = stat.slice(closeParen + 2).trim().split(/\s+/);
    // Index 0 = state, 1 = ppid, 2 = pgrp, 3 = session, 4 = tty_nr, 5 = tpgid
    const tpgid = Number(afterComm[5]);
    if (!Number.isFinite(tpgid) || tpgid <= 0) return null;
    return readFileSync(`/proc/${tpgid}/comm`, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export class PtySession extends EventEmitter {
  readonly sessionId: string;
  readonly command: string;
  readonly createdAt: string;
  readonly idleTtlMs: number;

  private readonly ptyProcess: IPty;
  private readonly terminal: TerminalType;
  private exited = false;
  private exitCode: number | null = null;
  private cursorVisible = true;
  private syncUpdateActive = false;
  private lastDataAt = Date.now();
  private lastActivityAt = Date.now();
  private pendingWrites = 0;
  private writeWaiters: Array<() => void> = [];

  private prevSnapshotKey = '';
  private prevViewportLines: string[] = [];
  private prevNormalBaseY = 0;

  constructor(sessionId: string, options: OpenOptions = {}) {
    super();
    this.sessionId = sessionId;
    this.createdAt = new Date().toISOString();
    this.idleTtlMs = options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS;

    const cols = options.cols ?? DEFAULT_COLS;
    const rows = options.rows ?? DEFAULT_ROWS;
    const shell = options.cmd ?? process.env.SHELL ?? '/bin/bash';
    const args = options.args ?? [];
    this.command = [shell, ...args].join(' ');

    this.terminal = new Terminal({
      cols,
      rows,
      scrollback: 5000,
      allowProposedApi: true,
    });

    this.registerDecModeHooks();

    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) env[k] = v;
    }
    if (options.env) {
      Object.assign(env, options.env);
    }
    env.TERM = env.TERM || 'xterm-256color';
    env.COLORTERM = env.COLORTERM || 'truecolor';

    this.ptyProcess = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: options.cwd ?? process.cwd(),
      env,
    });

    this.ptyProcess.onData((chunk) => {
      this.lastDataAt = Date.now();
      this.pendingWrites++;
      this.terminal.write(chunk, () => {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
        if (this.pendingWrites === 0) {
          const waiters = this.writeWaiters.splice(0);
          for (const w of waiters) w();
        }
        this.emit('render');
      });
    });

    this.ptyProcess.onExit(({ exitCode }) => {
      this.exited = true;
      this.exitCode = exitCode;
      this.emit('exit', exitCode);
    });
  }

  get pid(): number {
    return this.ptyProcess.pid;
  }

  get lastActiveTimestamp(): number {
    return this.lastActivityAt;
  }

  get isExited(): boolean {
    return this.exited;
  }

  private touch(): void {
    this.lastActivityAt = Date.now();
  }

  private registerDecModeHooks(): void {
    // Track DECTCEM (?25h / ?25l) cursor visibility & DECSET 2026 synchronized output
    this.terminal.parser.registerCsiHandler({ prefix: '?', final: 'h' }, (params) => {
      for (const p of params) {
        if (p === 25) this.cursorVisible = true;
        if (p === 2026) this.syncUpdateActive = true;
      }
      return false;
    });
    this.terminal.parser.registerCsiHandler({ prefix: '?', final: 'l' }, (params) => {
      for (const p of params) {
        if (p === 25) this.cursorVisible = false;
        if (p === 2026) {
          this.syncUpdateActive = false;
          this.emit('syncEnd');
        }
      }
      return false;
    });
  }

  private async flushWrites(): Promise<void> {
    if (this.pendingWrites === 0) return;
    await new Promise<void>((resolve) => {
      this.writeWaiters.push(resolve);
    });
  }

  /**
   * Wait until terminal output settles (quiet window + no active DECSET 2026 frame)
   * or the maxWaitMs ceiling is reached.
   */
  async settle(
    options: SettleOptions = {},
    since = Date.now(),
    minResponseMs?: number,
  ): Promise<SessionStatus> {
    const quietMs = options.quietMs ?? DEFAULT_QUIET_MS;
    const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    const responseGraceMs = minResponseMs ?? Math.min(quietMs, 80);
    const deadline = Date.now() + maxWaitMs;

    while (true) {
      await this.flushWrites();

      if (this.exited) {
        return 'exited';
      }

      const now = Date.now();
      const gotNewData = this.lastDataAt >= since;
      const quietElapsed = now - this.lastDataAt;
      const sinceElapsed = now - since;

      if (!this.syncUpdateActive) {
        if (gotNewData && quietElapsed >= quietMs) {
          return 'idle';
        }
        if (!gotNewData && sinceElapsed >= responseGraceMs) {
          return 'idle';
        }
      }

      if (now >= deadline) {
        return 'streaming';
      }

      const waitTarget = gotNewData
        ? Math.max(10, quietMs - quietElapsed)
        : Math.max(10, responseGraceMs - sinceElapsed);
      const remainingToDeadline = Math.max(10, deadline - now);
      await sleep(Math.min(waitTarget, remainingToDeadline, 40));
    }
  }

  private currentEncodeMode(): KeyEncodeMode {
    return {
      applicationCursorKeys: this.terminal.modes.applicationCursorKeysMode,
      bracketedPaste: this.terminal.modes.bracketedPasteMode,
    };
  }

  async send(options: SendOptions): Promise<ActionResult> {
    this.touch();
    if (this.exited) {
      throw new Error(`Session "${this.sessionId}" has already exited (code ${this.exitCode})`);
    }

    const actionAt = Date.now();
    const mode = this.currentEncodeMode();
    const { input } = options;

    if (input.text !== undefined && input.text.length > 0) {
      this.ptyProcess.write(encodeText(input.text, Boolean(input.paste), mode));
    }

    if (input.keys && input.keys.length > 0) {
      const hasEsc = input.keys.some((k) => k.trim().toLowerCase().startsWith('esc'));
      const keyDelay = input.keyDelayMs ?? (input.keys.length > 1 || hasEsc ? 15 : 0);

      for (let i = 0; i < input.keys.length; i++) {
        if (i > 0 && keyDelay > 0) {
          await sleep(keyDelay);
        }
        const encoded = encodeKey(input.keys[i]!, mode);
        this.ptyProcess.write(encoded);
      }
    }

    if (input.pointer) {
      this.ptyProcess.write(encodePointer(input.pointer));
    }

    const status = await this.settle(options.settle, actionAt);
    return this.buildActionResult(status, {
      includeStyles: options.includeStyles,
      includeScrollback: options.includeScrollback,
      screenshot: options.screenshot,
      ruler: options.ruler,
    });
  }

  async snapshot(options: SnapshotOptions = {}): Promise<Snapshot> {
    this.touch();
    await this.flushWrites();
    const status: SessionStatus = this.exited
      ? 'exited'
      : Date.now() - this.lastDataAt < DEFAULT_QUIET_MS
        ? 'streaming'
        : 'idle';
    return this.captureSnapshot(status, options);
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<Buffer> {
    this.touch();
    await this.flushWrites();
    return renderTerminalToPng(this.terminal, {
      ruler: options.ruler,
      fontSize: options.fontSize,
      cursorVisible: this.exited ? false : this.cursorVisible,
    });
  }

  async resize(
    cols: number,
    rows: number,
    options: { settle?: SettleOptions; screenshot?: boolean; ruler?: boolean } = {},
  ): Promise<ActionResult> {
    this.touch();
    const actionAt = Date.now();
    if (!this.exited) {
      this.ptyProcess.resize(cols, rows);
    }
    this.terminal.resize(cols, rows);
    const status = await this.settle(options.settle, actionAt);
    return this.buildActionResult(status, {
      screenshot: options.screenshot,
      ruler: options.ruler,
    });
  }

  async waitFor(options: WaitForOptions): Promise<ActionResult> {
    this.touch();
    const timeoutMs = options.timeoutMs ?? 10_000;
    const deadline = Date.now() + timeoutMs;

    const matcher = options.pattern
      ? options.regex
        ? new RegExp(options.pattern, 'm')
        : null
      : null;

    const matchesViewport = (): boolean => {
      if (!options.pattern) return false;
      const text = this.readPlainViewportText();
      const found = matcher ? matcher.test(text) : text.includes(options.pattern);
      return options.absent ? !found : found;
    };

    while (true) {
      await this.flushWrites();

      if (options.exit) {
        if (this.exited) {
          return this.buildActionResult('exited', options);
        }
      } else if (options.idle) {
        if (this.exited) {
          return this.buildActionResult('exited', options);
        }
        const quietMs = options.settle?.quietMs ?? DEFAULT_QUIET_MS;
        if (Date.now() - this.lastDataAt >= quietMs && !this.syncUpdateActive) {
          return this.buildActionResult('idle', options);
        }
      } else if (options.pattern) {
        if (matchesViewport()) {
          const status = await this.settle({
            quietMs: options.settle?.quietMs ?? 60,
            maxWaitMs: options.settle?.maxWaitMs ?? 300,
          });
          return this.buildActionResult(status, options);
        }
        if (this.exited) {
          throw new Error(
            `Session "${this.sessionId}" exited (code ${this.exitCode}) before pattern ${JSON.stringify(options.pattern)} matched.\nLast viewport:\n${this.readPlainViewportText()}`,
          );
        }
      } else {
        throw new Error('waitFor requires one of: pattern, exit, or idle');
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out after ${timeoutMs}ms waiting in session "${this.sessionId}".\nLast viewport:\n${this.readPlainViewportText()}`,
        );
      }

      await this.waitForNextEvent(Math.min(100, Math.max(10, deadline - Date.now())));
    }
  }

  summary(): SessionSummary {
    const buffer = this.terminal.buffer.active;
    return {
      sessionId: this.sessionId,
      pid: this.ptyProcess.pid,
      command: this.command,
      cols: this.terminal.cols,
      rows: this.terminal.rows,
      status: this.exited
        ? 'exited'
        : Date.now() - this.lastDataAt < DEFAULT_QUIET_MS
          ? 'streaming'
          : 'idle',
      exitCode: this.exitCode,
      screenMode: buffer.type === 'alternate' ? 'alternate' : 'primary',
      foregroundProcess: this.exited ? null : readForegroundProcess(this.ptyProcess.pid),
      createdAt: this.createdAt,
      lastActiveAt: new Date(this.lastActivityAt).toISOString(),
    };
  }

  async close(signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    if (!this.exited) {
      this.ptyProcess.kill(signal);
      const deadline = Date.now() + 800;
      while (!this.exited && Date.now() < deadline) {
        await sleep(25);
      }
      if (!this.exited) {
        this.ptyProcess.kill('SIGKILL');
      }
    }
    this.terminal.dispose();
    this.removeAllListeners();
  }

  private waitForNextEvent(maxMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, maxMs);
      const onEvent = () => {
        cleanup();
        resolve();
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.off('render', onEvent);
        this.off('exit', onEvent);
      };
      this.once('render', onEvent);
      this.once('exit', onEvent);
    });
  }

  private readPlainViewportText(): string {
    const buf = this.terminal.buffer.active;
    const lines: string[] = [];
    for (let i = 0; i < this.terminal.rows; i++) {
      const line = buf.getLine(buf.baseY + i);
      lines.push(line ? line.translateToString(true) : '');
    }
    return lines.join('\n');
  }

  private computeDelta(snapshot: Snapshot): Delta {
    const lines = snapshot.viewport.lines;
    const key = JSON.stringify([
      snapshot.viewport.screenMode,
      snapshot.cursor.row,
      snapshot.cursor.col,
      lines,
    ]);
    const changed = key !== this.prevSnapshotKey;

    const newLines: string[] = [];
    if (snapshot.viewport.screenMode === 'primary') {
      const normalBuf = this.terminal.buffer.normal;
      if (normalBuf.baseY > this.prevNormalBaseY) {
        for (let i = this.prevNormalBaseY; i < normalBuf.baseY; i++) {
          const line = normalBuf.getLine(i);
          if (line) {
            const text = line.translateToString(true);
            if (text.length > 0) newLines.push(text);
          }
        }
      }
      this.prevNormalBaseY = normalBuf.baseY;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line !== (this.prevViewportLines[i] ?? '') && line.length > 0) {
        newLines.push(line);
      }
    }

    this.prevSnapshotKey = key;
    this.prevViewportLines = lines;

    return { changed, newLines };
  }

  private captureSnapshot(status: SessionStatus, options: SnapshotOptions): Snapshot {
    const base = extractSnapshot({
      sessionId: this.sessionId,
      terminal: this.terminal,
      status,
      exitCode: this.exitCode,
      foregroundProcess: this.exited ? null : readForegroundProcess(this.ptyProcess.pid),
      cursorVisible: this.exited ? false : this.cursorVisible,
      includeStyles: options.includeStyles,
      includeScrollback: options.includeScrollback,
      delta: { changed: false, newLines: [] },
    });
    base.delta = this.computeDelta(base);
    return base;
  }

  async buildActionResult(
    status: SessionStatus,
    options: SnapshotOptions & { screenshot?: boolean; ruler?: boolean },
  ): Promise<ActionResult> {
    const snapshot = this.captureSnapshot(status, options);
    if (!options.screenshot) {
      return { snapshot };
    }
    const png = renderTerminalToPng(this.terminal, {
      ruler: options.ruler,
      cursorVisible: this.exited ? false : this.cursorVisible,
    });
    return {
      snapshot,
      screenshotBase64: png.toString('base64'),
    };
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, PtySession>();
  private nextId = 1;
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(reaperIntervalMs = 60_000) {
    this.reaperTimer = setInterval(() => {
      void this.reapIdle();
    }, reaperIntervalMs);
    this.reaperTimer.unref();
  }

  async open(options: OpenOptions = {}): Promise<ActionResult> {
    const sessionId = `s_${this.nextId++}`;
    const openedAt = Date.now();
    const session = new PtySession(sessionId, options);
    this.sessions.set(sessionId, session);

    const status = await session.settle(
      options.settle,
      openedAt,
      Math.min(options.settle?.maxWaitMs ?? DEFAULT_MAX_WAIT_MS, 500),
    );
    return session.buildActionResult(status, {
      screenshot: options.screenshot,
      ruler: options.ruler,
    });
  }

  get(sessionId: string): PtySession {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Unknown session "${sessionId}". Call list() to inspect active sessions.`);
    }
    return session;
  }

  list(): SessionSummary[] {
    return Array.from(this.sessions.values()).map((s) => s.summary());
  }

  async close(sessionId: string, signal: 'SIGTERM' | 'SIGKILL' = 'SIGTERM'): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    await session.close(signal);
  }

  async closeAll(): Promise<void> {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    await Promise.all(
      Array.from(this.sessions.keys()).map((id) => this.close(id)),
    );
  }

  private async reapIdle(): Promise<void> {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.lastActiveTimestamp > session.idleTtlMs) {
        await this.close(id);
      }
    }
  }
}
