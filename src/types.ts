export interface Position {
  x: number;
  y: number;
}

export interface Size {
  cols: number;
  rows: number;
}

export interface Rect {
  x: number;
  y: number;
  cols: number;
  rows: number;
}

export interface CellAttributes {
  fg: number;
  bg: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  blink: boolean;
  reverse: boolean;
  hidden: boolean;
}

export interface Cell {
  char: string;
  attrs: CellAttributes;
}

export interface PaneState {
  id: string;
  rect: Rect;
  focused: boolean;
  scrollback: Cell[][];
  cursor: Position;
  visible: boolean;
}

export interface SessionState {
  id: string;
  name: string;
  size: Size;
  attached: boolean;
  createdAt: number;
  lastActivity: number;
}

export type SplitDirection = 'horizontal' | 'vertical';

export type PaneEventType = 'data' | 'resize' | 'close' | 'focus' | 'blur';

export type SessionEventType = 'attach' | 'detach' | 'close' | 'resize';

export interface ServerMessage {
  type: 'data' | 'resize' | 'input' | 'attach' | 'detach' | 'list' | 'new' | 'kill' | 'error';
  sessionId?: string;
  paneId?: string;
  data?: string;
  size?: Size;
  sessions?: SessionState[];
  error?: string;
}

export const DEFAULT_ATTRS: CellAttributes = {
  fg: 7,
  bg: 0,
  bold: false,
  italic: false,
  underline: false,
  blink: false,
  reverse: false,
  hidden: false,
};

export const KEY_CODES = {
  CTRL_B: '\x02',
  CTRL_D: '\x04',
  ESC: '\x1b',
  ENTER: '\r',
  TAB: '\t',
  BACKSPACE: '\x7f',
  ARROW_UP: '\x1b[A',
  ARROW_DOWN: '\x1b[B',
  ARROW_RIGHT: '\x1b[C',
  ARROW_LEFT: '\x1b[D',
} as const;
