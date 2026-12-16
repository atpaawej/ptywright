# TypeScript Core with `@xterm/headless`, `node-pty`, and Socket Daemon

We will build `ptywright` in TypeScript on Node.js using `node-pty` for pseudoterminal management, `@xterm/headless` for VT/ANSI emulation, SVG-to-PNG rasterization via `@resvg/resvg-js` for **Screenshot** rendering, and a local Unix-socket daemon behind the CLI, MCP server, and SDK.

## Considered Options

- **Rust core (`portable-pty` + `alacritty_terminal` + `tiny-skia`)**: Produces a single static binary and sub-10ms rendering, but slows down iteration on **Settle** heuristics, key-chord translation, and TypeScript SDK ergonomics.
- **Python (`pty` + `pyte` + `Pillow`)**: Fast to prototype, but `pyte` lacks modern VT features such as `DECSET 2026` synchronized output and reliable wide-grapheme/truecolor handling.

## Consequences

- Runtime requires Node.js and a native `node-pty` build rather than a standalone binary.
- Separating the **Session** daemon behind a JSON-RPC Unix-socket boundary allows swapping the daemon internals (e.g. to Rust) later without breaking the CLI, MCP, or SDK interfaces.
