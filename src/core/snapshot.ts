import type { IBuffer, IBufferCell, Terminal } from '@xterm/headless';
import { resolveCellColors } from './colors.js';
import type {
  Delta,
  ScreenMode,
  SessionStatus,
  Snapshot,
  StyledSpan,
  ViewportRow,
} from './types.js';

export interface ExtractSnapshotArgs {
  sessionId: string;
  terminal: Terminal;
  status: SessionStatus;
  exitCode: number | null;
  foregroundProcess: string | null;
  cursorVisible: boolean;
  includeStyles?: boolean;
  includeScrollback?: number;
  delta: Delta;
}

/**
 * Read the active Viewport (and optional Scrollback / StyledSpans) from a headless Terminal.
 */
export function extractSnapshot(args: ExtractSnapshotArgs): Snapshot {
  const { terminal } = args;
  const buffer = terminal.buffer.active;
  const screenMode: ScreenMode = buffer.type === 'alternate' ? 'alternate' : 'primary';

  const lines: string[] = [];
  const styledRows: ViewportRow[] | undefined = args.includeStyles ? [] : undefined;
  const reusableCell = buffer.getNullCell();

  for (let rowIdx = 0; rowIdx < terminal.rows; rowIdx++) {
    const bufLine = buffer.getLine(buffer.baseY + rowIdx);
    const text = bufLine ? bufLine.translateToString(true) : '';
    lines.push(text);

    if (styledRows) {
      styledRows.push({
        row: rowIdx + 1,
        text,
        spans: bufLine ? extractStyledSpans(bufLine, terminal.cols, reusableCell) : [],
      });
    }
  }

  let scrollback: string[] | undefined;
  if (args.includeScrollback && args.includeScrollback > 0 && screenMode === 'primary') {
    scrollback = readScrollbackLines(buffer, args.includeScrollback);
  }

  return {
    sessionId: args.sessionId,
    status: args.status,
    exitCode: args.exitCode,
    foregroundProcess: args.foregroundProcess,
    cursor: {
      row: Math.min(terminal.rows, buffer.cursorY + 1),
      col: Math.min(terminal.cols, buffer.cursorX + 1),
      visible: args.cursorVisible,
    },
    viewport: {
      cols: terminal.cols,
      rows: terminal.rows,
      screenMode,
      lines,
      ...(styledRows ? { styledRows } : {}),
    },
    ...(scrollback ? { scrollback } : {}),
    delta: args.delta,
    timestamp: new Date().toISOString(),
  };
}

function readScrollbackLines(buffer: IBuffer, count: number): string[] {
  const available = buffer.baseY;
  const start = Math.max(0, available - count);
  const out: string[] = [];
  for (let i = start; i < available; i++) {
    const line = buffer.getLine(i);
    if (line) {
      out.push(line.translateToString(true));
    }
  }
  return out;
}

function extractStyledSpans(
  line: NonNullable<ReturnType<IBuffer['getLine']>>,
  cols: number,
  reusableCell: IBufferCell,
): StyledSpan[] {
  const spans: StyledSpan[] = [];
  let current: StyledSpan | null = null;
  let currentKey = '';

  for (let x = 0; x < cols; x++) {
    const cell = line.getCell(x, reusableCell);
    if (!cell || cell.getWidth() === 0) continue;

    const chars = cell.isInvisible() ? ' ' : cell.getChars() || ' ';
    const hasNonDefaultAttr = !cell.isAttributeDefault();
    if (!hasNonDefaultAttr && chars === ' ' && !current) {
      continue;
    }

    const { fg, bg, fgIsDefault, bgIsDefault } = resolveCellColors(cell);
    const bold = Boolean(cell.isBold());
    const italic = Boolean(cell.isItalic());
    const dim = Boolean(cell.isDim());
    const underline = Boolean(cell.isUnderline());
    const inverse = Boolean(cell.isInverse());

    // Skip trailing unstyled spaces by keeping non-default or non-space cells grouped.
    if (!hasNonDefaultAttr && chars === ' ') {
      current = null;
      currentKey = '';
      continue;
    }

    const key = [
      fgIsDefault ? '' : fg,
      bgIsDefault ? '' : bg,
      bold ? 'b' : '',
      italic ? 'i' : '',
      dim ? 'd' : '',
      underline ? 'u' : '',
      inverse ? 'v' : '',
    ].join('|');

    if (current && currentKey === key && current.col + current.text.length === x + 1) {
      current.text += chars;
    } else {
      current = {
        col: x + 1,
        text: chars,
        ...(fgIsDefault ? {} : { fg }),
        ...(bgIsDefault ? {} : { bg }),
        ...(bold ? { bold } : {}),
        ...(italic ? { italic } : {}),
        ...(dim ? { dim } : {}),
        ...(underline ? { underline } : {}),
        ...(inverse ? { inverse } : {}),
      };
      currentKey = key;
      spans.push(current);
    }
  }

  return spans;
}
