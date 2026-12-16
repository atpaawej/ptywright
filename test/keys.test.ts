import { describe, expect, it } from 'vitest';
import { encodeKey, encodePointer, encodeText } from '../src/core/keys.js';

describe('keys & input encoding', () => {
  it('encodes standard and application cursor keys', () => {
    expect(encodeKey('Enter', { applicationCursorKeys: false, bracketedPaste: false })).toBe('\r');
    expect(encodeKey('Down', { applicationCursorKeys: false, bracketedPaste: false })).toBe('\x1b[B');
    expect(encodeKey('Down', { applicationCursorKeys: true, bracketedPaste: false })).toBe('\x1bOB');
    expect(encodeKey('Shift+Tab', { applicationCursorKeys: false, bracketedPaste: false })).toBe('\x1b[Z');
    expect(encodeKey('Ctrl+c', { applicationCursorKeys: false, bracketedPaste: false })).toBe('\x03');
    expect(encodeKey('Alt+x', { applicationCursorKeys: false, bracketedPaste: false })).toBe('\x1bx');
  });

  it('wraps bracketed paste only when mode is active', () => {
    expect(encodeText('hello', true, { applicationCursorKeys: false, bracketedPaste: false })).toBe('hello');
    expect(encodeText('hello', true, { applicationCursorKeys: false, bracketedPaste: true })).toBe(
      '\x1b[200~hello\x1b[201~',
    );
  });

  it('encodes 1-based SGR pointer clicks and scrolls', () => {
    expect(encodePointer({ action: 'click', col: 10, row: 5 })).toBe('\x1b[<0;10;5M\x1b[<0;10;5m');
    expect(encodePointer({ action: 'scroll_down', col: 3, row: 4 })).toBe('\x1b[<65;3;4M');
  });
});
