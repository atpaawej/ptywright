// Minimal raw-mode interactive TUI fixture using alternate screen, box drawing,
// colors, arrow navigation, mouse SGR clicks, and SIGWINCH resize.
import process from 'node:process';

const items = ['Build PTY Core', 'Add Settle Engine', 'Render PNG Screenshots', 'Ship MCP Server'];
let selected = 0;
let confirmed = null;

if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
}
process.stdin.resume();
process.stdin.setEncoding('utf8');

// Enter alternate screen, hide cursor, enable SGR mouse
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h');

function render() {
  const cols = process.stdout.columns || 80;
  const rows = process.stdout.rows || 24;
  const boxW = Math.min(cols - 2, 54);
  const innerW = boxW - 2;

  const pad = (s) => s.slice(0, innerW).padEnd(innerW, ' ');

  let out = '\x1b[H\x1b[2J';
  out += `\x1b[1;36m╭${'─'.repeat(innerW)}╮\x1b[0m\r\n`;
  out += `\x1b[1;36m│\x1b[1;37m${pad(` ptywright demo (${cols}x${rows})`)}\x1b[1;36m│\x1b[0m\r\n`;
  out += `\x1b[1;36m├${'─'.repeat(innerW)}┤\x1b[0m\r\n`;

  items.forEach((item, idx) => {
    const label = pad(` ${idx === selected ? '●' : '○'} ${item}`);
    if (idx === selected) {
      out += `\x1b[1;36m│\x1b[44;97;1m${label}\x1b[0m\x1b[1;36m│\x1b[0m\r\n`;
    } else {
      out += `\x1b[1;36m│\x1b[37m${label}\x1b[1;36m│\x1b[0m\r\n`;
    }
  });

  out += `\x1b[1;36m├${'─'.repeat(innerW)}┤\x1b[0m\r\n`;
  const footer = confirmed ? ` Confirmed: ${confirmed}` : ' [↑/↓] Move  [Enter] Select  [q] Quit';
  out += `\x1b[1;36m│\x1b[32m${pad(footer)}\x1b[1;36m│\x1b[0m\r\n`;
  out += `\x1b[1;36m╰${'─'.repeat(innerW)}╯\x1b[0m`;

  process.stdout.write(out);
}

function cleanupAndExit() {
  process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l');
  process.exit(0);
}

process.on('SIGWINCH', render);

process.stdin.on('data', (chunk) => {
  if (chunk === '\x1b[A') {
    selected = (selected - 1 + items.length) % items.length;
    render();
  } else if (chunk === '\x1b[B') {
    selected = (selected + 1) % items.length;
    render();
  } else if (chunk === '\r' || chunk === '\n') {
    confirmed = items[selected];
    render();
  } else if (chunk.startsWith('\x1b[<0;')) {
    const match = /\x1b\[<0;(\d+);(\d+)M/.exec(chunk);
    if (match) {
      const row = Number(match[2]);
      const itemIdx = row - 4; // items start on 1-based row 4
      if (itemIdx >= 0 && itemIdx < items.length) {
        selected = itemIdx;
        render();
      }
    }
  } else if (chunk === 'q' || chunk === '\x03') {
    cleanupAndExit();
  }
});

render();
