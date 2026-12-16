# ptywright

An interactive virtual terminal runtime that lets AI agents drive real terminal applications and inspect both structured screen state and rendered visual output.

## Language

**Session**:
A live interactive terminal instance owning one pseudoterminal process and its virtual screen state.
_Avoid_: tab, window, instance, shell

**Viewport**:
The visible character grid of a **Session** at a specific column-by-row size, representing either the primary screen or the alternate screen.
_Avoid_: canvas, buffer, window

**Snapshot**:
A point-in-time capture of a **Session**'s **Viewport** containing its text grid, cursor position, cell styles, and terminal state.
_Avoid_: dump, state, frame

**Screenshot**:
A raster image rendered from a **Snapshot** showing the **Viewport** with font layout, colors, and cursor as a human would see it.
_Avoid_: image, capture, render

**Input**:
Keystrokes, key chords, pasted text, or pointer actions sent into a **Session**.
_Avoid_: command, action, keypress

**Settle**:
Waiting after **Input** or **Session** startup until output goes quiet or a maximum wait ceiling is reached before taking a **Snapshot**.
_Avoid_: sleep, debounce, quiescence, flush

**Scrollback**:
Lines of terminal output that have moved above the top edge of the primary **Viewport**.
_Avoid_: history, buffer, log

**Delta**:
New lines emitted or **Viewport** changes produced in a **Session** since the previous **Input** or **Snapshot**.
_Avoid_: diff, stdout, output

