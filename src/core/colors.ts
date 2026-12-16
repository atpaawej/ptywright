import type { IBufferCell } from '@xterm/headless';

export interface TerminalTheme {
  background: string;
  foreground: string;
  cursor: string;
  cursorText: string;
  palette16: readonly string[];
}

/** High-contrast dark theme (Tokyo Night / Catppuccin inspired). */
export const DEFAULT_THEME: TerminalTheme = {
  background: '#11131a',
  foreground: '#e2e8f0',
  cursor: '#7dd3fc',
  cursorText: '#11131a',
  palette16: [
    '#1e222d', // 0 black
    '#f87171', // 1 red
    '#4ade80', // 2 green
    '#facc15', // 3 yellow
    '#60a5fa', // 4 blue
    '#c084fc', // 5 magenta
    '#22d3ee', // 6 cyan
    '#cbd5e1', // 7 white
    '#64748b', // 8 bright black
    '#fca5a5', // 9 bright red
    '#86efac', // 10 bright green
    '#fde047', // 11 bright yellow
    '#93c5fd', // 12 bright blue
    '#d8b4fe', // 13 bright magenta
    '#67e8f9', // 14 bright cyan
    '#f8fafc', // 15 bright white
  ],
};

/** Convert an xterm 0..255 palette index to a #rrggbb hex string. */
export function paletteColorToHex(index: number, theme: TerminalTheme = DEFAULT_THEME): string {
  if (index < 16) {
    return theme.palette16[index] ?? theme.foreground;
  }
  if (index < 232) {
    const n = index - 16;
    const r = Math.floor(n / 36);
    const g = Math.floor((n % 36) / 6);
    const b = n % 6;
    const toByte = (v: number) => (v === 0 ? 0 : 55 + v * 40);
    return rgbToHex(toByte(r), toByte(g), toByte(b));
  }
  const gray = 8 + (index - 232) * 10;
  return rgbToHex(gray, gray, gray);
}

export function rgbIntToHex(rgb: number): string {
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  return rgbToHex(r, g, b);
}

function rgbToHex(r: number, g: number, b: number): string {
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export interface ResolvedCellColors {
  fg: string;
  bg: string;
  fgIsDefault: boolean;
  bgIsDefault: boolean;
}

/** Resolve effective foreground and background colors for a cell (applying inverse). */
export function resolveCellColors(
  cell: IBufferCell,
  theme: TerminalTheme = DEFAULT_THEME,
): ResolvedCellColors {
  let fgIsDefault = cell.isFgDefault();
  let bgIsDefault = cell.isBgDefault();

  let fg = fgIsDefault
    ? theme.foreground
    : cell.isFgRGB()
      ? rgbIntToHex(cell.getFgColor())
      : paletteColorToHex(cell.getFgColor(), theme);

  let bg = bgIsDefault
    ? theme.background
    : cell.isBgRGB()
      ? rgbIntToHex(cell.getBgColor())
      : paletteColorToHex(cell.getBgColor(), theme);

  if (cell.isInverse()) {
    [fg, bg] = [bg, fg];
    [fgIsDefault, bgIsDefault] = [bgIsDefault, fgIsDefault];
  }

  return { fg, bg, fgIsDefault, bgIsDefault };
}
