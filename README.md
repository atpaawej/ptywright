# ptywright

**Playwright for PTYs** — an interactive virtual terminal runtime that lets AI agents and automated tests drive real terminal applications (`vim`, `htop`, `fzf`, `psql`, interactive CLI wizards, Bubble Tea / Ratatui / Ink TUIs) and inspect both structured screen state and rendered PNG screenshots.

## Why `ptywright`?

Standard agent `bash` tools assume one-shot `command → EOF → stdout`. They break when a program:
- stays open waiting for keystrokes (`vim`, `psql`, `gdb`, interactive installers)
- checks `isatty()` or switches to the alternate screen buffer
- renders layouts, tables, borders, and highlights using ANSI cursor jumps
- updates live with spinners or dashboards

`ptywright` runs programs inside a real pseudoterminal (`node-pty`), maintains the live terminal state via `@xterm/headless`, waits cleanly via non-hanging **Settle** heuristics, and gives agents:
- **Cheap text `Snapshot`s** (visible `Viewport`, cursor position, `primary` vs `alternate` screen mode, foreground process, `Scrollback`, `Delta`, and optional styled cell spans)
- **Crisp PNG `Screenshot`s** rendered via SVG + `@resvg/resvg-js` with vector box-drawing borders, bundled `DejaVu Sans Mono`, and an optional 1-based `(row, col)` ruler overlay for visual verification and pointer clicks

---

## Installation

### Global CLI & MCP server (npm)

```bash
npm install -g @aawejpathan/ptywright
```

Or run directly with `npx`:

```bash
npx @aawejpathan/ptywright --help
```

### From source

```bash
git clone https://github.com/atpaawej/ptywright.git
cd ptywright
pnpm install
pnpm build
npm link
```

> **Platform support:** Linux and macOS (`node >= 20`).

---

## MCP Setup

### OpenCode

```bash
opencode mcp add ptywright --global -- npx -y @aawejpathan/ptywright mcp
```

Or if installed globally:

```bash
opencode mcp add ptywright --global -- ptywright mcp
```

### Generic `mcpServers` JSON (Claude Desktop, Cursor, etc.)

```json
{
  "mcpServers": {
    "ptywright": {
      "command": "npx",
      "args": ["-y", "@aawejpathan/ptywright", "mcp"]
    }
  }
}
```

### Exposed MCP Tools

| Tool | Purpose |
| :--- | :--- |
| `open` | Start a `Session` (`cmd`, `args`, `cwd`, `cols`, `rows`), settle, return `Snapshot` (+ optional PNG `Screenshot`) |
| `send` | Send `Input` (`text`, `keys` like `["Down", "Enter"]` / `["Ctrl+c"]`, or 1-based `pointer` click), settle, return updated `Snapshot` |
| `snapshot` | Read current `Viewport`, cursor, foreground process, optional `styles`, and `Scrollback` |
| `screenshot` | Render the current `Viewport` to a PNG image (supports `ruler: true` for 1-based row/col guides) |
| `wait_for` | Wait until `pattern` (substring/regex) appears/disappears, output goes `idle`, or the process `exit`s |
| `resize` | Resize `Viewport` (`cols`, `rows`), send `SIGWINCH`, settle, and return updated `Snapshot` |
| `list` | List active or recently exited `Session`s in the daemon |
| `close` | Terminate and clean up a `Session` |

---

## CLI Quickstart

The CLI communicates with a background Unix-socket daemon (auto-started on first use), so sessions stay alive across commands:

```bash
# Open an interactive terminal app
ptywright open --cmd bash --cols 100 --rows 30

# Send text + named keys and capture a PNG screenshot with 1-based ruler
ptywright send s_1 --text "htop" --keys Enter --screenshot /tmp/htop.png --ruler

# Resize to test responsive TUI layouts
ptywright resize s_1 60 18 --screenshot /tmp/htop-narrow.png

# Click at 1-based (col, row) or send Ctrl+C / q
ptywright send s_1 --keys q

# List or close sessions
ptywright list
ptywright close s_1
ptywright daemon stop
```

---

## TypeScript SDK

Use `Ptywright` in test suites (`in-process` mode) or connect to the shared `daemon`:

```ts
import { Ptywright } from '@aawejpathan/ptywright';

const pw = new Ptywright({ mode: 'in-process' });

const session = await pw.open({
  cmd: 'node',
  args: ['./my-tui.mjs'],
  cols: 80,
  rows: 24,
});

await session.send({ keys: ['Down', 'Enter'] });
await session.expectText('Saved');

const png = await session.screenshot({ ruler: true });
await session.resize(50, 16);
await session.press('q');

await pw.dispose();
```

---

## Architecture & Docs

- [GLOSSARY.md](./GLOSSARY.md) — Core domain language (`Session`, `Viewport`, `Snapshot`, `Screenshot`, `Input`, `Settle`, `Scrollback`, `Delta`)
- [docs/adr/0001-typescript-xterm-daemon.md](./docs/adr/0001-typescript-xterm-daemon.md) — Architecture decision record
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Development & contribution guide

### Why not a single static binary yet?

The current v0.1 stack relies on native Node addons (`node-pty` and `@resvg/resvg-js`), which `npm` / `npx` handles cleanly across Linux and macOS. Because the daemon sits behind a Unix-socket JSON-RPC boundary, a future Rust core (`portable-pty` + `alacritty_terminal` + `resvg`) can provide a zero-dependency single static binary without changing the CLI, MCP, or SDK contract.

## License

[MIT](./LICENSE) (bundled DejaVu Sans Mono fonts are licensed under [assets/fonts/LICENSE.txt](./assets/fonts/LICENSE.txt)).
