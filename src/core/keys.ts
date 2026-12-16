import type { PointerAction } from './types.js';

export interface KeyEncodeMode {
  applicationCursorKeys: boolean;
  bracketedPaste: boolean;
}

const NAMED_KEYS: Record<string, (appCursor: boolean) => string> = {
  enter: () => '\r',
  return: () => '\r',
  tab: () => '\t',
  'shift+tab': () => '\x1b[Z',
  backtab: () => '\x1b[Z',
  esc: () => '\x1b',
  escape: () => '\x1b',
  space: () => ' ',
  backspace: () => '\x7f',
  delete: () => '\x1b[3~',
  del: () => '\x1b[3~',
  insert: () => '\x1b[2~',
  up: (app) => (app ? '\x1bOA' : '\x1b[A'),
  arrowup: (app) => (app ? '\x1bOA' : '\x1b[A'),
  down: (app) => (app ? '\x1bOB' : '\x1b[B'),
  arrowdown: (app) => (app ? '\x1bOB' : '\x1b[B'),
  right: (app) => (app ? '\x1bOC' : '\x1b[C'),
  arrowright: (app) => (app ? '\x1bOC' : '\x1b[C'),
  left: (app) => (app ? '\x1bOD' : '\x1b[D'),
  arrowleft: (app) => (app ? '\x1bOD' : '\x1b[D'),
  home: (app) => (app ? '\x1bOH' : '\x1b[H'),
  end: (app) => (app ? '\x1bOF' : '\x1b[F'),
  pageup: () => '\x1b[5~',
  pgup: () => '\x1b[5~',
  pagedown: () => '\x1b[6~',
  pgdn: () => '\x1b[6~',
  f1: () => '\x1bOP',
  f2: () => '\x1bOQ',
  f3: () => '\x1bOR',
  f4: () => '\x1bOS',
  f5: () => '\x1b[15~',
  f6: () => '\x1b[17~',
  f7: () => '\x1b[18~',
  f8: () => '\x1b[19~',
  f9: () => '\x1b[20~',
  f10: () => '\x1b[21~',
  f11: () => '\x1b[23~',
  f12: () => '\x1b[24~',
};

/**
 * Translate a named key or modifier chord (e.g. "Ctrl+c", "Alt+x", "Down")
 * into its ANSI/VT byte sequence.
 */
export function encodeKey(key: string, mode: KeyEncodeMode): string {
  const normalized = key.trim().toLowerCase();
  const direct = NAMED_KEYS[normalized];
  if (direct) {
    return direct(mode.applicationCursorKeys);
  }

  // Handle Ctrl+<char>
  if (normalized.startsWith('ctrl+') || normalized.startsWith('c-')) {
    const rest = normalized.startsWith('ctrl+') ? normalized.slice(5) : normalized.slice(2);
    if (rest === 'space' || rest === '@') return '\x00';
    if (rest === '[' || rest === 'esc') return '\x1b';
    if (rest === '\\') return '\x1c';
    if (rest === ']') return '\x1d';
    if (rest === '^') return '\x1e';
    if (rest === '_') return '\x1f';
    if (rest.length === 1) {
      const code = rest.toUpperCase().charCodeAt(0);
      if (code >= 64 && code <= 95) {
        return String.fromCharCode(code - 64);
      }
    }
    const base = NAMED_KEYS[rest]?.(mode.applicationCursorKeys);
    if (base && base.startsWith('\x1b[')) {
      // CSI 1;5X modifier encoding for Ctrl+Arrow/Home/End etc.
      const finalChar = base.slice(-1);
      const body = base.slice(2, -1);
      return body.length === 0 ? `\x1b[1;5${finalChar}` : `\x1b[${body};5${finalChar}`;
    }
  }

  // Handle Alt+<key> / Meta+<key>
  if (normalized.startsWith('alt+') || normalized.startsWith('meta+')) {
    const rest = key.slice(key.indexOf('+') + 1);
    const inner = rest.length === 1 ? rest : encodeKey(rest, mode);
    return `\x1b${inner}`;
  }

  // Single literal character fallback (preserve case from original key)
  if (key.length === 1) {
    return key;
  }

  throw new Error(`Unknown key token: "${key}"`);
}

/**
 * Wrap text in bracketed paste markers when enabled and requested.
 */
export function encodeText(text: string, paste: boolean, mode: KeyEncodeMode): string {
  if (paste && mode.bracketedPaste) {
    return `\x1b[200~${text}\x1b[201~`;
  }
  return text;
}

/**
 * Encode a 1-based pointer action into SGR (1006) mouse escape sequences.
 */
export function encodePointer(pointer: PointerAction): string {
  const col = Math.max(1, Math.round(pointer.col));
  const row = Math.max(1, Math.round(pointer.row));
  const buttonCode =
    pointer.button === 'middle' ? 1 : pointer.button === 'right' ? 2 : 0;

  switch (pointer.action) {
    case 'press':
      return `\x1b[<${buttonCode};${col};${row}M`;
    case 'release':
      return `\x1b[<${buttonCode};${col};${row}m`;
    case 'click':
      return `\x1b[<${buttonCode};${col};${row}M\x1b[<${buttonCode};${col};${row}m`;
    case 'move':
      return `\x1b[<${35};${col};${row}M`;
    case 'scroll_up':
      return `\x1b[<64;${col};${row}M`;
    case 'scroll_down':
      return `\x1b[<65;${col};${row}M`;
  }
}
