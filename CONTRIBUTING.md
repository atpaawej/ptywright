# Contributing to ptywright

Contributions are welcome!

## Development Setup

```bash
git clone https://github.com/atpaawej/ptywright.git
cd ptywright
pnpm install
pnpm typecheck
pnpm build
pnpm test
```

## Conventions

- Check [GLOSSARY.md](./GLOSSARY.md) before introducing new domain terms (`Session`, `Viewport`, `Snapshot`, `Screenshot`, `Input`, `Settle`, `Scrollback`, `Delta`).
- Check [docs/adr/](./docs/adr/) for recorded architectural decisions.
- Keep `pnpm typecheck`, `pnpm build`, and `pnpm test` green on every pull request.
