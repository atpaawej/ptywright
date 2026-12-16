import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(__dirname, '../dist/cli/index.js');
const DEMO_TUI = path.join(__dirname, 'fixtures', 'demo-tui.mjs');

describe('ptywright MCP server', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('lists tools and drives an interactive TUI with PNG screenshots over stdio MCP', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ptywright-mcp-'));
    tempDirs.push(tmpDir);
    const socketPath = path.join(tmpDir, 'daemon.sock');

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI_BIN, 'mcp'],
      env: { ...process.env, PTYWRIGHT_SOCKET: socketPath },
    });

    const client = new Client({ name: 'test-agent', version: '0.1.0' });
    await client.connect(transport);

    try {
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name);
      expect(names).toEqual(
        expect.arrayContaining(['open', 'send', 'snapshot', 'screenshot', 'wait_for', 'resize', 'list', 'close']),
      );

      const opened = await client.callTool({
        name: 'open',
        arguments: {
          cmd: process.execPath,
          args: [DEMO_TUI],
          cols: 60,
          rows: 14,
          screenshot: true,
          ruler: true,
        },
      });

      const content = opened.content as Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      const textBlock = content.find((c) => c.type === 'text');
      const imgBlock = content.find((c) => c.type === 'image');

      expect(textBlock?.text).toContain('session=s_1');
      expect(textBlock?.text).toContain('ptywright demo (60x14)');
      expect(imgBlock?.mimeType).toBe('image/png');
      expect(Buffer.from(imgBlock!.data!, 'base64').length).toBeGreaterThan(5000);

      const sent = await client.callTool({
        name: 'send',
        arguments: {
          sessionId: 's_1',
          keys: ['Down', 'Enter'],
        },
      });
      const sentText = (sent.content as Array<{ type: string; text?: string }>).find((c) => c.type === 'text')?.text;
      expect(sentText).toContain('Confirmed: Add Settle Engine');

      await client.callTool({ name: 'close', arguments: { sessionId: 's_1' } });
    } finally {
      await client.close();
      await execFileAsync(process.execPath, [CLI_BIN, 'daemon', 'stop'], {
        env: { ...process.env, PTYWRIGHT_SOCKET: socketPath },
      }).catch(() => {});
    }
  });
});
