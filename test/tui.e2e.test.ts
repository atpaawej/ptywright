import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { Ptywright } from '../src/sdk/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO_TUI = path.join(__dirname, 'fixtures', 'demo-tui.mjs');
const CLI_BIN = path.resolve(__dirname, '../dist/cli/index.js');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('ptywright end-to-end', () => {
  const clients: Ptywright[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) {
      await c.dispose();
    }
    for (const d of tempDirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('drives an interactive TUI, inspects styles, resizes, clicks, and renders PNG screenshots', async () => {
    const pw = new Ptywright({ mode: 'in-process' });
    clients.push(pw);

    const session = await pw.open({
      cmd: process.execPath,
      args: [DEMO_TUI],
      cols: 60,
      rows: 14,
    });

    expect(session.openSnapshot?.viewport.screenMode).toBe('alternate');
    expect(session.openSnapshot?.viewport.lines.join('\n')).toContain('ptywright demo (60x14)');

    // Move down twice -> "Render PNG Screenshots"
    const afterDown = await session.send(
      { keys: ['Down', 'Down'] },
      { includeStyles: true, screenshot: true, ruler: true },
    );

    expect(afterDown.snapshot.viewport.lines.join('\n')).toContain('● Render PNG Screenshots');
    expect(afterDown.screenshotBase64).toBeDefined();
    const png = Buffer.from(afterDown.screenshotBase64!, 'base64');
    expect(png.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
    expect(png.length).toBeGreaterThan(5000);

    // Styled span on row 6 (row 1..3 header, row 4..6 items) confirms blue highlight bg (#60a5fa)
    const row6 = afterDown.snapshot.viewport.styledRows?.find((r) => r.row === 6);
    expect(row6?.spans?.some((s) => s.text.includes('Render PNG Screenshots') && Boolean(s.bg))).toBe(true);

    // Click row 7 ("Ship MCP Server") using 1-based pointer coordinates, then press Enter
    await session.click(10, 7);
    const confirmed = await session.press('Enter');
    expect(confirmed.snapshot.viewport.lines.join('\n')).toContain('Confirmed: Ship MCP Server');

    // Resize triggers SIGWINCH redraw
    const resized = await session.resize(40, 12);
    expect(resized.snapshot.viewport.lines.join('\n')).toContain('ptywright demo (40x12)');

    // Quit cleanly
    const exited = await session.press('q');
    expect(exited.snapshot.status).toBe('exited');
    expect(exited.snapshot.exitCode).toBe(0);
  });

  it('does not hang on continuous spinners and resolves waitFor when condition appears', async () => {
    const pw = new Ptywright({ mode: 'in-process' });
    clients.push(pw);

    const spinnerScript = `
      let i = 0;
      const frames = ['⠋','⠙','⠹','⠸'];
      const tick = () => process.stdout.write('\\r' + frames[i++ % 4] + ' Working...');
      tick();
      const timer = setInterval(tick, 25);
      setTimeout(() => {
        clearInterval(timer);
        console.log('\\nDONE_SYNC');
        process.exit(0);
      }, 900);
    `;

    const session = await pw.open({
      cmd: process.execPath,
      args: ['-e', spinnerScript],
      cols: 60,
      rows: 10,
      settle: { quietMs: 150, maxWaitMs: 350 },
    });

    // Returned early at maxWaitMs ceiling without hanging!
    expect(session.openSnapshot?.status).toBe('streaming');
    expect(session.openSnapshot?.viewport.lines.join('\n')).toContain('Working...');

    const done = await session.waitFor({ pattern: 'DONE_SYNC', timeoutMs: 5000 });
    expect(done.snapshot.viewport.lines.join('\n')).toContain('DONE_SYNC');
  });

  it('persists sessions across CLI invocations via the socket daemon and writes PNG screenshots', async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ptywright-cli-'));
    tempDirs.push(tmpDir);
    const socketPath = path.join(tmpDir, 'daemon.sock');
    const shotPath = path.join(tmpDir, 'tui.png');
    const env = { ...process.env, PTYWRIGHT_SOCKET: socketPath };

    try {
      const openRes = await execFileAsync(
        process.execPath,
        [CLI_BIN, 'open', '--cmd', process.execPath, '--cols', '60', '--rows', '14', '--json', '--', DEMO_TUI],
        { env },
      );
      const opened = JSON.parse(openRes.stdout) as { snapshot: { sessionId: string } };
      const sid = opened.snapshot.sessionId;

      await execFileAsync(
        process.execPath,
        [CLI_BIN, 'send', sid, '--keys', 'Down,Enter', '--screenshot', shotPath, '--ruler'],
        { env },
      );

      const pngBytes = readFileSync(shotPath);
      expect(pngBytes.subarray(0, 8).equals(PNG_MAGIC)).toBe(true);
      expect(pngBytes.length).toBeGreaterThan(5000);

      const listRes = await execFileAsync(process.execPath, [CLI_BIN, 'list', '--json'], { env });
      const sessions = JSON.parse(listRes.stdout) as Array<{ sessionId: string; status: string }>;
      expect(sessions.some((s) => s.sessionId === sid)).toBe(true);

      await execFileAsync(process.execPath, [CLI_BIN, 'close', sid], { env });
    } finally {
      await execFileAsync(process.execPath, [CLI_BIN, 'daemon', 'stop'], { env }).catch(() => {});
    }
  });
});
