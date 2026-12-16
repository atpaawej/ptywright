/** Lifecycle status of a Session. */
export type SessionStatus = 'idle' | 'streaming' | 'exited';

/** Active terminal buffer mode. */
export type ScreenMode = 'primary' | 'alternate';

/** 1-based cursor coordinates inside a Viewport. */
export interface CursorPosition {
  /** 1-based row index (1..rows). */
  row: number;
  /** 1-based column index (1..cols). */
  col: number;
  visible: boolean;
}

/** Terminal dimensions in character cells. */
export interface ViewportSize {
  cols: number;
  rows: number;
}

/** Style attributes for a contiguous run of cells in a row. */
export interface StyledSpan {
  /** 1-based starting column. */
  col: number;
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  italic?: boolean;
  dim?: boolean;
  underline?: boolean;
  inverse?: boolean;
}

/** A single rendered cell grid row with optional style spans. */
export interface ViewportRow {
  /** 1-based row index. */
  row: number;
  text: string;
  spans?: StyledSpan[];
}

/** Visible Viewport representation inside a Snapshot. */
export interface Viewport {
  cols: number;
  rows: number;
  screenMode: ScreenMode;
  /** Plain-text lines trimmed on the right (top-to-bottom). */
  lines: string[];
  /** Present when styled spans are requested. */
  styledRows?: ViewportRow[];
}

/** Changes emitted since the previous Input or Snapshot. */
export interface Delta {
  /** Whether the Viewport changed since the last Snapshot. */
  changed: boolean;
  /** Newly committed scrollback or screen lines observed since last check. */
  newLines: string[];
}

/** Point-in-time capture of a Session's Viewport and runtime telemetry. */
export interface Snapshot {
  sessionId: string;
  status: SessionStatus;
  exitCode: number | null;
  foregroundProcess: string | null;
  cursor: CursorPosition;
  viewport: Viewport;
  /** Lines above the primary Viewport when includeScrollback is requested. */
  scrollback?: string[];
  delta: Delta;
  timestamp: string;
}

/** Pointer action targeting 1-based cell coordinates inside the Viewport. */
export interface PointerAction {
  action: 'click' | 'move' | 'press' | 'release' | 'scroll_up' | 'scroll_down';
  /** 1-based column (1..cols). */
  col: number;
  /** 1-based row (1..rows). */
  row: number;
  button?: 'left' | 'middle' | 'right';
}

/** Structured Input sent into a Session. */
export interface InputSpec {
  /** Literal text to type (or paste when paste=true). */
  text?: string;
  /** Send text wrapped in bracketed paste sequences if the app enabled it. */
  paste?: boolean;
  /** Named keys or key chords, e.g. ["Down", "Enter"] or ["Ctrl+c"]. */
  keys?: string[];
  /** Inter-key delay in ms when sending named keys (helps Esc sequences). */
  keyDelayMs?: number;
  /** Optional pointer event at 1-based (col, row). */
  pointer?: PointerAction;
}

/** Controls how Settle waits for output to stabilize after Input or startup. */
export interface SettleOptions {
  /** Quiet window (ms) after the last output byte before settling. Default: 150. */
  quietMs?: number;
  /** Hard ceiling (ms) when output keeps streaming continuously. Default: 1500. */
  maxWaitMs?: number;
}

/** Options for opening a new Session. */
export interface OpenOptions {
  /** Executable or command to run. Defaults to user's login shell ($SHELL or /bin/bash). */
  cmd?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
  settle?: SettleOptions;
  screenshot?: boolean;
  ruler?: boolean;
  /** Idle TTL in ms before automatic cleanup. Default: 1_200_000 (20 min). */
  idleTtlMs?: number;
}

export interface SendOptions {
  input: InputSpec;
  settle?: SettleOptions;
  includeStyles?: boolean;
  includeScrollback?: number;
  screenshot?: boolean;
  ruler?: boolean;
}

export interface SnapshotOptions {
  includeStyles?: boolean;
  includeScrollback?: number;
}

export interface ScreenshotOptions {
  ruler?: boolean;
  fontSize?: number;
}

export interface WaitForOptions {
  /** Plain substring or /regex/ pattern to wait for in Viewport. */
  pattern?: string;
  /** Interpret pattern as a regular expression. */
  regex?: boolean;
  /** Wait until pattern disappears instead of appearing. */
  absent?: boolean;
  /** Wait until the Session process exits. */
  exit?: boolean;
  /** Wait until output settles completely (no bytes for quietMs). */
  idle?: boolean;
  timeoutMs?: number;
  settle?: SettleOptions;
  screenshot?: boolean;
  ruler?: boolean;
}

/** Combined result returned by action-and-observe operations. */
export interface ActionResult {
  snapshot: Snapshot;
  /** Base64-encoded PNG Screenshot when requested. */
  screenshotBase64?: string;
}

/** Lightweight metadata returned by list(). */
export interface SessionSummary {
  sessionId: string;
  pid: number;
  command: string;
  cols: number;
  rows: number;
  status: SessionStatus;
  exitCode: number | null;
  screenMode: ScreenMode;
  foregroundProcess: string | null;
  createdAt: string;
  lastActiveAt: string;
}
