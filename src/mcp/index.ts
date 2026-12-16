#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import type { ActionResult, Snapshot } from '../core/types.js';
import { DaemonClient } from '../daemon/client.js';

function formatSnapshotText(snapshot: Snapshot): string {
  const header = [
    `session=${snapshot.sessionId}`,
    `status=${snapshot.status}`,
    `mode=${snapshot.viewport.screenMode}`,
    `size=${snapshot.viewport.cols}x${snapshot.viewport.rows}`,
    `cursor=${snapshot.cursor.row}:${snapshot.cursor.col}${snapshot.cursor.visible ? '' : '(hidden)'}`,
    snapshot.foregroundProcess ? `fg=${snapshot.foregroundProcess}` : null,
    snapshot.exitCode !== null ? `exit=${snapshot.exitCode}` : null,
  ]
    .filter(Boolean)
    .join(' ');

  const screen = snapshot.viewport.lines.join('\n');
  const parts = [`[${header}]\n${screen}`];

  if (snapshot.delta.newLines.length > 0) {
    parts.push(`\n[delta newLines=${snapshot.delta.newLines.length}]\n${snapshot.delta.newLines.join('\n')}`);
  }
  if (snapshot.scrollback && snapshot.scrollback.length > 0) {
    parts.push(`\n[scrollback lines=${snapshot.scrollback.length}]\n${snapshot.scrollback.join('\n')}`);
  }
  if (snapshot.viewport.styledRows) {
    const nonEmpty = snapshot.viewport.styledRows.filter((r) => r.spans && r.spans.length > 0);
    parts.push(`\n[styledRows]\n${JSON.stringify(nonEmpty)}`);
  }

  return parts.join('\n');
}

function toMcpContent(result: ActionResult) {
  const content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  > = [{ type: 'text', text: formatSnapshotText(result.snapshot) }];

  if (result.screenshotBase64) {
    content.push({
      type: 'image',
      data: result.screenshotBase64,
      mimeType: 'image/png',
    });
  }
  return { content };
}

export function createMcpServer(socketPath?: string): McpServer {
  const daemon = new DaemonClient(socketPath);
  const server = new McpServer({
    name: 'ptywright',
    version: '0.1.0',
  });

  const settleSchema = z
    .object({
      quietMs: z.number().int().positive().optional(),
      maxWaitMs: z.number().int().positive().optional(),
    })
    .optional();

  server.registerTool(
    'open',
    {
      description:
        'Open a new interactive terminal Session (one PTY + virtual screen), wait for initial Settle, and return its Snapshot (and optional PNG Screenshot).',
      inputSchema: {
        cmd: z.string().optional().describe('Executable or command to launch (defaults to $SHELL).'),
        args: z.array(z.string()).optional(),
        cwd: z.string().optional(),
        env: z.record(z.string()).optional(),
        cols: z.number().int().min(10).max(400).optional(),
        rows: z.number().int().min(4).max(200).optional(),
        settle: settleSchema,
        screenshot: z.boolean().optional(),
        ruler: z.boolean().optional(),
      },
    },
    async (args) => {
      const result = await daemon.call<ActionResult>('open', args);
      return toMcpContent(result);
    },
  );

  server.registerTool(
    'send',
    {
      description:
        'Send Input (literal text, named keys like ["Down", "Enter"] or ["Ctrl+c"], or 1-based pointer click) into a Session, wait for Settle, and return the updated Snapshot.',
      inputSchema: {
        sessionId: z.string(),
        text: z.string().optional(),
        paste: z.boolean().optional(),
        keys: z.array(z.string()).optional(),
        keyDelayMs: z.number().int().min(0).optional(),
        pointer: z
          .object({
            action: z.enum(['click', 'move', 'press', 'release', 'scroll_up', 'scroll_down']),
            col: z.number().int().min(1),
            row: z.number().int().min(1),
            button: z.enum(['left', 'middle', 'right']).optional(),
          })
          .optional(),
        settle: settleSchema,
        includeStyles: z.boolean().optional(),
        includeScrollback: z.number().int().min(0).optional(),
        screenshot: z.boolean().optional(),
        ruler: z.boolean().optional(),
      },
    },
    async ({ sessionId, text, paste, keys, keyDelayMs, pointer, ...rest }) => {
      const result = await daemon.call<ActionResult>('send', {
        sessionId,
        input: { text, paste, keys, keyDelayMs, pointer },
        ...rest,
      });
      return toMcpContent(result);
    },
  );

  server.registerTool(
    'snapshot',
    {
      description: 'Read a Session’s current Viewport Snapshot, optional styles, and Scrollback without sending Input.',
      inputSchema: {
        sessionId: z.string(),
        includeStyles: z.boolean().optional(),
        includeScrollback: z.number().int().min(0).optional(),
      },
    },
    async (args) => {
      const snapshot = await daemon.call<Snapshot>('snapshot', args);
      return { content: [{ type: 'text', text: formatSnapshotText(snapshot) }] };
    },
  );

  server.registerTool(
    'screenshot',
    {
      description: 'Render the Session’s current Viewport to a crisp PNG Screenshot (optionally with a 1-based row/col ruler overlay).',
      inputSchema: {
        sessionId: z.string(),
        ruler: z.boolean().optional(),
        fontSize: z.number().int().min(8).max(32).optional(),
      },
    },
    async (args) => {
      const res = await daemon.call<{ screenshotBase64: string; snapshot: Snapshot }>(
        'screenshot',
        args,
      );
      return toMcpContent({ snapshot: res.snapshot, screenshotBase64: res.screenshotBase64 });
    },
  );

  server.registerTool(
    'wait_for',
    {
      description:
        'Wait until a pattern appears/disappears in the Viewport, output becomes idle, or the Session exits.',
      inputSchema: {
        sessionId: z.string(),
        pattern: z.string().optional(),
        regex: z.boolean().optional(),
        absent: z.boolean().optional(),
        exit: z.boolean().optional(),
        idle: z.boolean().optional(),
        timeoutMs: z.number().int().min(50).optional(),
        settle: settleSchema,
        screenshot: z.boolean().optional(),
        ruler: z.boolean().optional(),
      },
    },
    async (args) => {
      const result = await daemon.call<ActionResult>('wait_for', args);
      return toMcpContent(result);
    },
  );

  server.registerTool(
    'resize',
    {
      description: 'Resize the Session Viewport (cols x rows, triggering SIGWINCH) and return the updated Snapshot.',
      inputSchema: {
        sessionId: z.string(),
        cols: z.number().int().min(10).max(400),
        rows: z.number().int().min(4).max(200),
        settle: settleSchema,
        screenshot: z.boolean().optional(),
        ruler: z.boolean().optional(),
      },
    },
    async (args) => {
      const result = await daemon.call<ActionResult>('resize', args);
      return toMcpContent(result);
    },
  );

  server.registerTool(
    'list',
    {
      description: 'List all active or recently exited terminal Sessions in the daemon.',
      inputSchema: {},
    },
    async () => {
      const res = await daemon.call<{ sessions: unknown[] }>('list', {});
      return { content: [{ type: 'text', text: JSON.stringify(res.sessions, null, 2) }] };
    },
  );

  server.registerTool(
    'close',
    {
      description: 'Terminate and clean up a Session.',
      inputSchema: {
        sessionId: z.string(),
        signal: z.enum(['SIGTERM', 'SIGKILL']).optional(),
      },
    },
    async (args) => {
      const res = await daemon.call('close', args);
      return { content: [{ type: 'text', text: JSON.stringify(res) }] };
    },
  );

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
