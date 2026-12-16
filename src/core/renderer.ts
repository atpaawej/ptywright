import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { IBufferCell, Terminal } from '@xterm/headless';
import { Resvg } from '@resvg/resvg-js';
import { DEFAULT_THEME, resolveCellColors, type TerminalTheme } from './colors.js';
import type { ScreenshotOptions } from './types.js';

const BUNDLED_FONT_FILES = [
  fileURLToPath(new URL('../../assets/fonts/DejaVuSansMono.ttf', import.meta.url)),
  fileURLToPath(new URL('../../assets/fonts/DejaVuSansMono-Bold.ttf', import.meta.url)),
];

const CANDIDATE_FONT_FILES = [
  ...BUNDLED_FONT_FILES,
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
  '/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf',
  '/usr/share/fonts/truetype/noto/NotoSansMono-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf',
  '/System/Library/Fonts/Menlo.ttc',
  '/System/Library/Fonts/Monaco.ttf',
];

let cachedFontFiles: string[] | null = null;

function getAvailableFontFiles(): string[] {
  if (!cachedFontFiles) {
    cachedFontFiles = CANDIDATE_FONT_FILES.filter((p) => existsSync(p));
  }
  return cachedFontFiles;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Draw crisp SVG vector primitives for common Unicode box-drawing characters
 * so TUI borders connect seamlessly without subpixel font gaps.
 */
function renderBoxDrawingSvg(
  ch: string,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): string | null {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const x2 = x + w;
  const y2 = y + h;
  const sw = Math.max(1.2, w * 0.14);

  const line = (lx1: number, ly1: number, lx2: number, ly2: number, width = sw) =>
    `<line x1="${lx1}" y1="${ly1}" x2="${lx2}" y2="${ly2}" stroke="${color}" stroke-width="${width}" stroke-linecap="square"/>`;

  switch (ch) {
    case '─':
    case '━':
      return line(x, cy, x2, cy, ch === '━' ? sw * 1.6 : sw);
    case '│':
    case '┃':
      return line(cx, y, cx, y2, ch === '┃' ? sw * 1.6 : sw);
    case '┌':
      return line(cx, cy, x2, cy) + line(cx, cy, cx, y2);
    case '┐':
      return line(x, cy, cx, cy) + line(cx, cy, cx, y2);
    case '└':
      return line(cx, y, cx, cy) + line(cx, cy, x2, cy);
    case '┘':
      return line(cx, y, cx, cy) + line(x, cy, cx, cy);
    case '├':
      return line(cx, y, cx, y2) + line(cx, cy, x2, cy);
    case '┤':
      return line(cx, y, cx, y2) + line(x, cy, cx, cy);
    case '┬':
      return line(x, cy, x2, cy) + line(cx, cy, cx, y2);
    case '┴':
      return line(x, cy, x2, cy) + line(cx, y, cx, cy);
    case '┼':
      return line(x, cy, x2, cy) + line(cx, y, cx, y2);
    case '╭':
      return `<path d="M ${x2} ${cy} L ${cx + w * 0.25} ${cy} Q ${cx} ${cy} ${cx} ${cy + h * 0.25} L ${cx} ${y2}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    case '╮':
      return `<path d="M ${x} ${cy} L ${cx - w * 0.25} ${cy} Q ${cx} ${cy} ${cx} ${cy + h * 0.25} L ${cx} ${y2}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    case '╰':
      return `<path d="M ${cx} ${y} L ${cx} ${cy - h * 0.25} Q ${cx} ${cy} ${cx + w * 0.25} ${cy} L ${x2} ${cy}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    case '╯':
      return `<path d="M ${cx} ${y} L ${cx} ${cy - h * 0.25} Q ${cx} ${cy} ${cx - w * 0.25} ${cy} L ${x} ${cy}" fill="none" stroke="${color}" stroke-width="${sw}"/>`;
    case '═': {
      const off = h * 0.11;
      return line(x, cy - off, x2, cy - off, sw * 0.85) + line(x, cy + off, x2, cy + off, sw * 0.85);
    }
    case '║': {
      const off = w * 0.16;
      return line(cx - off, y, cx - off, y2, sw * 0.85) + line(cx + off, y, cx + off, y2, sw * 0.85);
    }
    case '█':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
    case '▀':
      return `<rect x="${x}" y="${y}" width="${w}" height="${h / 2}" fill="${color}"/>`;
    case '▄':
      return `<rect x="${x}" y="${cy}" width="${w}" height="${h / 2}" fill="${color}"/>`;
    case '▌':
      return `<rect x="${x}" y="${y}" width="${w / 2}" height="${h}" fill="${color}"/>`;
    case '▐':
      return `<rect x="${cx}" y="${y}" width="${w / 2}" height="${h}" fill="${color}"/>`;
    default:
      return null;
  }
}

export interface RenderTerminalSvgOptions extends ScreenshotOptions {
  cursorVisible?: boolean;
  theme?: TerminalTheme;
}

/**
 * Render a headless Terminal's active Viewport to a crisp SVG document.
 */
export function renderTerminalToSvg(
  terminal: Terminal,
  options: RenderTerminalSvgOptions = {},
): string {
  const theme = options.theme ?? DEFAULT_THEME;
  const fontSize = options.fontSize ?? 14;
  const cellW = Math.round(fontSize * 0.602 * 100) / 100;
  const cellH = Math.round(fontSize * 1.35);
  const baselineOffset = Math.round(fontSize * 1.02);

  const ruler = Boolean(options.ruler);
  const gutterLeft = ruler ? Math.ceil(cellW * 4.8) : 12;
  const gutterTop = ruler ? Math.ceil(cellH * 1.4) : 12;
  const padRight = ruler ? 20 : 12;
  const padBottom = 12;

  const gridW = terminal.cols * cellW;
  const gridH = terminal.rows * cellH;
  const totalW = Math.ceil(gutterLeft + gridW + padRight);
  const totalH = Math.ceil(gutterTop + gridH + padBottom);

  const buffer = terminal.buffer.active;
  const cell = buffer.getNullCell();

  const bgRects: string[] = [];
  const vectorGlyphs: string[] = [];
  const textRuns: string[] = [];
  const decorations: string[] = [];

  for (let row = 0; row < terminal.rows; row++) {
    const line = buffer.getLine(buffer.baseY + row);
    if (!line) continue;

    const y = gutterTop + row * cellH;

    // 1. Merge horizontal background runs
    let bgRunStart = -1;
    let bgRunColor = '';
    const flushBg = (endCol: number) => {
      if (bgRunStart >= 0 && bgRunColor) {
        const rx = gutterLeft + bgRunStart * cellW;
        const rw = (endCol - bgRunStart) * cellW + 0.3;
        bgRects.push(
          `<rect x="${rx.toFixed(2)}" y="${y}" width="${rw.toFixed(2)}" height="${cellH + 0.3}" fill="${bgRunColor}"/>`,
        );
      }
      bgRunStart = -1;
      bgRunColor = '';
    };

    // 2. Group contiguous non-space text runs with identical style
    let runStart = -1;
    let runText = '';
    let runKey = '';
    let runFg = theme.foreground;
    let runBold = false;
    let runItalic = false;
    let runDim = false;

    const flushText = () => {
      if (runStart >= 0 && runText.length > 0) {
        const tx = gutterLeft + runStart * cellW;
        const ty = y + baselineOffset;
        const attrs = [
          `x="${tx.toFixed(2)}"`,
          `y="${ty}"`,
          `fill="${runFg}"`,
          runBold ? 'font-weight="bold"' : '',
          runItalic ? 'font-style="italic"' : '',
          runDim ? 'opacity="0.65"' : '',
        ]
          .filter(Boolean)
          .join(' ');
        textRuns.push(`<text ${attrs} xml:space="preserve">${escapeXml(runText)}</text>`);
      }
      runStart = -1;
      runText = '';
      runKey = '';
    };

    for (let col = 0; col < terminal.cols; col++) {
      const c: IBufferCell | undefined = line.getCell(col, cell);
      if (!c) continue;

      const width = c.getWidth();
      if (width === 0) continue; // trailing cell of wide char

      const { fg, bg, bgIsDefault } = resolveCellColors(c, theme);
      if (!bgIsDefault) {
        if (bgRunColor === bg) {
          // extend bg run
        } else {
          flushBg(col);
          bgRunStart = col;
          bgRunColor = bg;
        }
      } else {
        flushBg(col);
      }

      const rawChars = c.isInvisible() ? ' ' : c.getChars() || ' ';
      const x = gutterLeft + col * cellW;

      if (c.isUnderline()) {
        decorations.push(
          `<line x1="${x.toFixed(2)}" y1="${y + cellH - 2}" x2="${(x + cellW * width).toFixed(2)}" y2="${y + cellH - 2}" stroke="${fg}" stroke-width="1"/>`,
        );
      }
      if (c.isStrikethrough()) {
        decorations.push(
          `<line x1="${x.toFixed(2)}" y1="${y + cellH / 2}" x2="${(x + cellW * width).toFixed(2)}" y2="${y + cellH / 2}" stroke="${fg}" stroke-width="1"/>`,
        );
      }

      // Check vector box-drawing replacement
      if (rawChars.length === 1) {
        const boxSvg = renderBoxDrawingSvg(rawChars, x, y, cellW, cellH, fg);
        if (boxSvg) {
          flushText();
          vectorGlyphs.push(boxSvg);
          continue;
        }
      }

      // Split on plain spaces so column alignment stays anchored to cellW
      if (rawChars === ' ') {
        flushText();
        continue;
      }

      // Render wide characters individually at exact cell position
      if (width > 1) {
        flushText();
        const attrs = [
          `x="${x.toFixed(2)}"`,
          `y="${y + baselineOffset}"`,
          `fill="${fg}"`,
          c.isBold() ? 'font-weight="bold"' : '',
          c.isItalic() ? 'font-style="italic"' : '',
          c.isDim() ? 'opacity="0.65"' : '',
        ]
          .filter(Boolean)
          .join(' ');
        textRuns.push(`<text ${attrs}>${escapeXml(rawChars)}</text>`);
        continue;
      }

      const bold = Boolean(c.isBold());
      const italic = Boolean(c.isItalic());
      const dim = Boolean(c.isDim());
      const key = `${fg}|${bold ? 1 : 0}|${italic ? 1 : 0}|${dim ? 1 : 0}`;

      if (runStart >= 0 && runKey === key && runStart + runText.length === col) {
        runText += rawChars;
      } else {
        flushText();
        runStart = col;
        runText = rawChars;
        runKey = key;
        runFg = fg;
        runBold = bold;
        runItalic = italic;
        runDim = dim;
      }
    }

    flushBg(terminal.cols);
    flushText();
  }

  // Cursor block overlay
  let cursorSvg = '';
  if (options.cursorVisible !== false) {
    const cx = gutterLeft + Math.min(terminal.cols - 1, buffer.cursorX) * cellW;
    const cy = gutterTop + Math.min(terminal.rows - 1, buffer.cursorY) * cellH;
    cursorSvg = `<rect x="${cx.toFixed(2)}" y="${cy}" width="${cellW.toFixed(2)}" height="${cellH}" fill="${theme.cursor}" fill-opacity="0.45" stroke="${theme.cursor}" stroke-width="1"/>`;
  }

  // Optional 1-based row/col coordinate ruler
  let rulerSvg = '';
  if (ruler) {
    const rulerParts: string[] = [];
    rulerParts.push(
      `<rect x="${gutterLeft - 3}" y="${gutterTop - 2}" width="${(gridW + 6).toFixed(2)}" height="${gridH + 4}" fill="none" stroke="#334155" stroke-width="1"/>`,
    );
    // Column ticks: 1 and every 5 columns
    for (let col = 1; col <= terminal.cols; col++) {
      if (col === 1 || col % 5 === 0) {
        const tx = gutterLeft + (col - 1) * cellW;
        rulerParts.push(
          `<text x="${tx.toFixed(2)}" y="${gutterTop - 7}" font-size="10" fill="#94a3b8">${col}</text>`,
        );
      }
    }
    // Row labels: 1..rows
    for (let row = 1; row <= terminal.rows; row++) {
      const ty = gutterTop + (row - 1) * cellH + baselineOffset;
      rulerParts.push(
        `<text x="${gutterLeft - 8}" y="${ty}" font-size="10" text-anchor="end" fill="#94a3b8">${row}</text>`,
      );
    }
    rulerSvg = rulerParts.join('\n');
  }

  const fontFamily = `'DejaVu Sans Mono', 'Noto Sans Mono', 'Liberation Mono', monospace`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">
  <rect width="100%" height="100%" fill="${theme.background}"/>
  <g font-family="${fontFamily}" font-size="${fontSize}">
    ${bgRects.join('\n    ')}
    ${vectorGlyphs.join('\n    ')}
    ${textRuns.join('\n    ')}
    ${decorations.join('\n    ')}
  </g>
  ${cursorSvg}
  <g font-family="${fontFamily}">
    ${rulerSvg}
  </g>
</svg>`;
}

/**
 * Render a headless Terminal's active Viewport directly to a PNG Buffer.
 */
export function renderTerminalToPng(
  terminal: Terminal,
  options: RenderTerminalSvgOptions = {},
): Buffer {
  const svg = renderTerminalToSvg(terminal, options);
  const fontFiles = getAvailableFontFiles();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'original' },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: 'DejaVu Sans Mono',
    },
  });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}
