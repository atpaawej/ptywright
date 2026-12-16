#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { ActionResult, SessionSummary, Snapshot } from '../core/types.js';
import { DaemonClient } from '../daemon/client.js';
import { defaultSocketPath } from '../daemon/protocol.js';
import { startDaemonServer } from '../daemon/server.js';
import { createMcpServer } from '../mcp/index.js';

function printUsage(): void {
  console.log(`ptywright — interactive virtual terminal for AI agents

Commands:
  open [--cmd <bin>] [--cols N] [--rows N] [--screenshot <file>] [--ruler] [--json] [-- <args...>]
  send <sessionId> [--text <str>] [--paste] [--keys k1,k2] [--click col,row] [--screenshot <file>] [--ruler] [--json]
  snapshot <sessionId> [--styles] [--scrollback N] [--json]
  screenshot <sessionId> [--out <file>] [--ruler] [--font-size N]
  wait-for <sessionId> [--pattern <str>] [--regex] [--absent] [--exit] [--idle] [--timeout N] [--screenshot <file>] [--json]
  resize <sessionId> <cols> <rows> [--screenshot <file>] [--ruler] [--json]
  list [--json]
  close <sessionId>
  mcp
  daemon <start|stop|status>`);
}

function renderSnapshotHuman(s: Snapshot): string {
  const meta = [
    `session=${s.sessionId}`,
    `status=${s.status}`,
    `mode=${s.viewport.screenMode}`,
    `size=${s.viewport.cols}x${s.viewport.rows}`,
    `cursor=${s.cursor.row}:${s.cursor.col}`,
    s.foregroundProcess ? `fg=${s.foregroundProcess}` : null,
    s.exitCode !== null ? `exit=${s.exitCode}` : null,
  ]
    .filter(Boolean)
    .join(' ');
  return `[${meta}]\n${s.viewport.lines.join('\n')}`;
}

function saveScreenshotIfRequested(
  result: ActionResult,
  screenshotPath?: string,
): void {
  if (screenshotPath && result.screenshotBase64) {
    writeFileSync(screenshotPath, Buffer.from(result.screenshotBase64, 'base64'));
  }
}

async function main(): Promise<void> {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    return;
  }

  if (cmd === 'mcp') {
    const server = createMcpServer();
    await server.connect(new StdioServerTransport());
    return;
  }

  const daemon = new DaemonClient();

  if (cmd === 'daemon') {
    const sub = rest[0] ?? 'status';
    if (sub === 'start') {
      const handle = await startDaemonServer(defaultSocketPath());
      console.log(`Daemon listening on ${handle.socketPath}`);
      return;
    }
    if (sub === 'stop') {
      await daemon.call('shutdown', {}, false);
      console.log('Daemon stopped.');
      return;
    }
    if (sub === 'status') {
      try {
        const res = await daemon.call<{ ok: boolean; pid: number }>('ping', {}, false);
        console.log(`Daemon running (pid=${res.pid}, socket=${defaultSocketPath()})`);
      } catch {
        console.log(`Daemon not running (socket=${defaultSocketPath()})`);
      }
      return;
    }
    throw new Error(`Unknown daemon subcommand: ${sub}`);
  }

  switch (cmd) {
    case 'open': {
      const dashIdx = rest.indexOf('--');
      const flagArgs = dashIdx === -1 ? rest : rest.slice(0, dashIdx);
      const extraArgs = dashIdx === -1 ? [] : rest.slice(dashIdx + 1);
      const { values } = parseArgs({
        args: flagArgs,
        options: {
          cmd: { type: 'string' },
          cwd: { type: 'string' },
          cols: { type: 'string' },
          rows: { type: 'string' },
          screenshot: { type: 'string' },
          ruler: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
      });
      const result = await daemon.call<ActionResult>('open', {
        ...(values.cmd ? { cmd: values.cmd } : {}),
        ...(extraArgs.length > 0 ? { args: extraArgs } : {}),
        ...(values.cwd ? { cwd: values.cwd } : {}),
        ...(values.cols ? { cols: Number(values.cols) } : {}),
        ...(values.rows ? { rows: Number(values.rows) } : {}),
        screenshot: Boolean(values.screenshot),
        ruler: Boolean(values.ruler),
      });
      saveScreenshotIfRequested(result, values.screenshot);
      if (values.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(renderSnapshotHuman(result.snapshot));
      }
      break;
    }

    case 'send': {
      const sessionId = rest[0];
      if (!sessionId) throw new Error('send requires <sessionId>');
      const { values } = parseArgs({
        args: rest.slice(1),
        options: {
          text: { type: 'string' },
          paste: { type: 'boolean', default: false },
          keys: { type: 'string' },
          click: { type: 'string' },
          styles: { type: 'boolean', default: false },
          scrollback: { type: 'string' },
          screenshot: { type: 'string' },
          ruler: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
      });

      let pointer: Record<string, unknown> | undefined;
      if (values.click) {
        const [colStr, rowStr] = values.click.split(',');
        pointer = { action: 'click', col: Number(colStr), row: Number(rowStr) };
      }

      const result = await daemon.call<ActionResult>('send', {
        sessionId,
        input: {
          ...(values.text !== undefined ? { text: values.text } : {}),
          paste: Boolean(values.paste),
          ...(values.keys ? { keys: values.keys.split(',').map((k) => k.trim()) } : {}),
          ...(pointer ? { pointer } : {}),
        },
        includeStyles: Boolean(values.styles),
        ...(values.scrollback ? { includeScrollback: Number(values.scrollback) } : {}),
        screenshot: Boolean(values.screenshot),
        ruler: Boolean(values.ruler),
      });
      saveScreenshotIfRequested(result, values.screenshot);
      if (values.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(renderSnapshotHuman(result.snapshot));
      }
      break;
    }

    case 'snapshot': {
      const sessionId = rest[0];
      if (!sessionId) throw new Error('snapshot requires <sessionId>');
      const { values } = parseArgs({
        args: rest.slice(1),
        options: {
          styles: { type: 'boolean', default: false },
          scrollback: { type: 'string' },
          json: { type: 'boolean', default: false },
        },
      });
      const snapshot = await daemon.call<Snapshot>('snapshot', {
        sessionId,
        includeStyles: Boolean(values.styles),
        ...(values.scrollback ? { includeScrollback: Number(values.scrollback) } : {}),
      });
      if (values.json) {
        console.log(JSON.stringify(snapshot, null, 2));
      } else {
        console.log(renderSnapshotHuman(snapshot));
      }
      break;
    }

    case 'screenshot': {
      const sessionId = rest[0];
      if (!sessionId) throw new Error('screenshot requires <sessionId>');
      const { values } = parseArgs({
        args: rest.slice(1),
        options: {
          out: { type: 'string', default: `${sessionId}.png` },
          ruler: { type: 'boolean', default: false },
          'font-size': { type: 'string' },
        },
      });
      const res = await daemon.call<{ screenshotBase64: string; snapshot: Snapshot }>(
        'screenshot',
        {
          sessionId,
          ruler: Boolean(values.ruler),
          ...(values['font-size'] ? { fontSize: Number(values['font-size']) } : {}),
        },
      );
      const outFile = values.out!;
      writeFileSync(outFile, Buffer.from(res.screenshotBase64, 'base64'));
      console.log(`Saved screenshot to ${outFile}`);
      break;
    }

    case 'wait-for': {
      const sessionId = rest[0];
      if (!sessionId) throw new Error('wait-for requires <sessionId>');
      const { values } = parseArgs({
        args: rest.slice(1),
        options: {
          pattern: { type: 'string' },
          regex: { type: 'boolean', default: false },
          absent: { type: 'boolean', default: false },
          exit: { type: 'boolean', default: false },
          idle: { type: 'boolean', default: false },
          timeout: { type: 'string' },
          screenshot: { type: 'string' },
          ruler: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
      });
      const result = await daemon.call<ActionResult>('wait_for', {
        sessionId,
        ...(values.pattern ? { pattern: values.pattern } : {}),
        regex: Boolean(values.regex),
        absent: Boolean(values.absent),
        exit: Boolean(values.exit),
        idle: Boolean(values.idle),
        ...(values.timeout ? { timeoutMs: Number(values.timeout) } : {}),
        screenshot: Boolean(values.screenshot),
        ruler: Boolean(values.ruler),
      });
      saveScreenshotIfRequested(result, values.screenshot);
      if (values.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(renderSnapshotHuman(result.snapshot));
      }
      break;
    }

    case 'resize': {
      const [sessionId, colsStr, rowsStr, ...flags] = rest;
      if (!sessionId || !colsStr || !rowsStr) {
        throw new Error('resize requires <sessionId> <cols> <rows>');
      }
      const { values } = parseArgs({
        args: flags,
        options: {
          screenshot: { type: 'string' },
          ruler: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
      });
      const result = await daemon.call<ActionResult>('resize', {
        sessionId,
        cols: Number(colsStr),
        rows: Number(rowsStr),
        screenshot: Boolean(values.screenshot),
        ruler: Boolean(values.ruler),
      });
      saveScreenshotIfRequested(result, values.screenshot);
      if (values.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(renderSnapshotHuman(result.snapshot));
      }
      break;
    }

    case 'list': {
      const { values } = parseArgs({
        args: rest,
        options: { json: { type: 'boolean', default: false } },
      });
      const res = await daemon.call<{ sessions: SessionSummary[] }>('list', {});
      if (values.json) {
        console.log(JSON.stringify(res.sessions, null, 2));
      } else if (res.sessions.length === 0) {
        console.log('No active sessions.');
      } else {
        for (const s of res.sessions) {
          console.log(
            `${s.sessionId}\t${s.status}\t${s.cols}x${s.rows}\t${s.screenMode}\tfg=${s.foregroundProcess ?? '-'}\t${s.command}`,
          );
        }
      }
      break;
    }

    case 'close': {
      const sessionId = rest[0];
      if (!sessionId) throw new Error('close requires <sessionId>');
      await daemon.call('close', { sessionId });
      console.log(`Closed ${sessionId}`);
      break;
    }

    default:
      throw new Error(`Unknown command: ${cmd}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
