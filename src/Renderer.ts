import { EventEmitter } from 'events';
import { Session } from './Session';
import { Pane } from './Pane';
import { createBorderRender } from './Layout';
import { Cell, CellAttributes, Rect, Size } from './types';

const ANSI_COLORS = [
  [0, 0, 0],
  [205, 0, 0],
  [0, 205, 0],
  [205, 205, 0],
  [0, 0, 238],
  [205, 0, 205],
  [0, 205, 205],
  [229, 229, 229],
  [127, 127, 127],
  [255, 0, 0],
  [0, 255, 0],
  [255, 255, 0],
  [92, 92, 255],
  [255, 0, 255],
  [0, 255, 255],
  [255, 255, 255],
];

function colorToAnsi256(index: number): number {
  if (index < 16) return index;
  return index;
}

function cellToSgr(attrs: CellAttributes, lastAttrs: CellAttributes | null): string {
  let result = '';
  let changed = false;

  if (!lastAttrs || attrs.fg !== lastAttrs.fg) {
    if (attrs.fg === DEFAULT_ATTRS.fg) {
      result += ';39';
    } else if (attrs.fg < 16) {
      result += `;${attrs.fg < 8 ? 30 + attrs.fg : 90 + attrs.fg - 8}`;
    } else {
      result += `;38;5;${colorToAnsi256(attrs.fg)}`;
    }
    changed = true;
  }

  if (!lastAttrs || attrs.bg !== lastAttrs.bg) {
    if (attrs.bg === DEFAULT_ATTRS.bg) {
      result += ';49';
    } else if (attrs.bg < 16) {
      result += `;${attrs.bg < 8 ? 40 + attrs.bg : 100 + attrs.bg - 8}`;
    } else {
      result += `;48;5;${colorToAnsi256(attrs.bg)}`;
    }
    changed = true;
  }

  if (!lastAttrs || attrs.bold !== lastAttrs.bold) {
    result += attrs.bold ? ';1' : ';22';
    changed = true;
  }

  if (!lastAttrs || attrs.italic !== lastAttrs.italic) {
    result += attrs.italic ? ';3' : ';23';
    changed = true;
  }

  if (!lastAttrs || attrs.underline !== lastAttrs.underline) {
    result += attrs.underline ? ';4' : ';24';
    changed = true;
  }

  if (!lastAttrs || attrs.blink !== lastAttrs.blink) {
    result += attrs.blink ? ';5' : ';25';
    changed = true;
  }

  if (!lastAttrs || attrs.reverse !== lastAttrs.reverse) {
    result += attrs.reverse ? ';7' : ';27';
    changed = true;
  }

  if (!lastAttrs || attrs.hidden !== lastAttrs.hidden) {
    result += attrs.hidden ? ';8' : ';28';
    changed = true;
  }

  return changed ? result.replace(/^;/, '') : '';
}

const DEFAULT_ATTRS: CellAttributes = {
  fg: 7,
  bg: 0,
  bold: false,
  italic: false,
  underline: false,
  blink: false,
  reverse: false,
  hidden: false,
};

export interface RendererOptions {
  showBorders?: boolean;
  renderFocusIndicator?: boolean;
  refreshRate?: number;
}

export class Renderer extends EventEmitter {
  private session: Session | null = null;
  private showBorders: boolean;
  private renderFocusIndicator: boolean;
  private size: Size = { cols: 80, rows: 24 };
  private lastRender: string = '';
  private lastAttrs: CellAttributes | null = null;
  private dirty: boolean = true;
  private fullRepaint: boolean = true;
  private cursorRow: number = -1;
  private cursorCol: number = -1;

  constructor(options: RendererOptions = {}) {
    super();
    this.showBorders = options.showBorders !== false;
    this.renderFocusIndicator = options.renderFocusIndicator !== false;
  }

  setSession(session: Session | null): void {
    if (this.session) {
      this.session.removeAllListeners('pane-data');
      this.session.removeAllListeners('pane-buffer-change');
      this.session.removeAllListeners('pane-added');
      this.session.removeAllListeners('pane-removed');
      this.session.removeAllListeners('resize');
      this.session.removeAllListeners('focus-change');
    }

    this.session = session;

    if (session) {
      session.on('pane-data', () => {
        this.dirty = true;
        this.emit('needs-render');
      });

      session.on('pane-buffer-change', () => {
        this.dirty = true;
        this.emit('needs-render');
      });

      session.on('pane-added', () => {
        this.fullRepaint = true;
        this.dirty = true;
        this.emit('needs-render');
      });

      session.on('pane-removed', () => {
        this.fullRepaint = true;
        this.dirty = true;
        this.emit('needs-render');
      });

      session.on('resize', () => {
        this.fullRepaint = true;
        this.dirty = true;
        this.emit('needs-render');
      });

      session.on('focus-change', () => {
        this.fullRepaint = true;
        this.dirty = true;
        this.emit('needs-render');
      });
    }

    this.fullRepaint = true;
    this.dirty = true;
    this.emit('needs-render');
  }

  setSize(cols: number, rows: number): void {
    if (this.size.cols !== cols || this.size.rows !== rows) {
      this.size = { cols, rows };
      this.fullRepaint = true;
      this.dirty = true;
      this.emit('needs-render');
    }
  }

  getSize(): Size {
    return { ...this.size };
  }

  isDirty(): boolean {
    return this.dirty;
  }

  needsFullRepaint(): boolean {
    return this.fullRepaint;
  }

  markDirty(): void {
    this.dirty = true;
    this.emit('needs-render');
  }

  requestFullRepaint(): void {
    this.fullRepaint = true;
    this.dirty = true;
    this.emit('needs-render');
  }

  render(): string {
    if (!this.session) {
      return this.renderNoSession();
    }

    if (!this.dirty && !this.fullRepaint) {
      return '';
    }

    const output = this.fullRepaint ? this.renderFull() : this.renderIncremental();

    this.dirty = false;
    this.fullRepaint = false;
    this.lastRender = output;

    return output;
  }

  private renderNoSession(): string {
    let output = '';
    if (this.fullRepaint) {
      output += '\x1b[?25l';
      output += '\x1b[2J';
      output += '\x1b[H';

      const message = 'No session attached';
      const y = Math.floor(this.size.rows / 2);
      const x = Math.floor((this.size.cols - message.length) / 2);

      output += `\x1b[${y + 1};${x + 1}H${message}`;
    }
    this.fullRepaint = false;
    this.dirty = false;
    return output;
  }

  private renderFull(): string {
    let output = '';
    const session = this.session!;
    const sessionSize = session.size;

    output += '\x1b[?25l';
    output += '\x1b[2J';
    output += '\x1b[H';

    const borderBuffer = this.showBorders ? createBorderRender(session.getLayout(), true) : null;

    const panes = session.getAllPanes();
    const paneRects = session.getAllPaneRects();

    const charBuffer: string[][] = [];
    const attrBuffer: (CellAttributes | null)[][] = [];

    for (let y = 0; y < sessionSize.rows; y++) {
      charBuffer[y] = new Array(sessionSize.cols).fill(' ');
      attrBuffer[y] = new Array(sessionSize.cols).fill(null);
    }

    for (const pane of panes) {
      const rect = paneRects.get(pane.id);
      if (!rect || rect.cols < 2 || rect.rows < 2) continue;

      const contentRows = pane.getAllRows();
      const contentCols = rect.cols - 2;
      const contentRowCount = Math.min(rect.rows - 2, contentRows.length);

      for (let y = 0; y < contentRowCount; y++) {
        const row = contentRows[y];
        for (let x = 0; x < Math.min(contentCols, row.length); x++) {
          const cell = row[x];
          const bufferX = rect.x + x + 1;
          const bufferY = rect.y + y + 1;

          if (bufferX >= 0 && bufferX < sessionSize.cols && bufferY >= 0 && bufferY < sessionSize.rows) {
            charBuffer[bufferY][bufferX] = cell.char;
            attrBuffer[bufferY][bufferX] = cell.attrs;
          }
        }
      }
    }

    if (borderBuffer) {
      for (let y = 0; y < sessionSize.rows; y++) {
        for (let x = 0; x < sessionSize.cols; x++) {
          if (borderBuffer[y] && borderBuffer[y][x] !== ' ') {
            charBuffer[y][x] = borderBuffer[y][x];
            attrBuffer[y][x] = { ...DEFAULT_ATTRS, fg: 8, bold: true };
          }
        }
      }
    }

    const focusedPaneId = session.getFocusedPane();
    if (focusedPaneId && this.renderFocusIndicator) {
      const rect = paneRects.get(focusedPaneId);
      if (rect && rect.cols >= 2 && rect.rows >= 2) {
        const borderAttrs = { ...DEFAULT_ATTRS, fg: 2, bold: true };
        const x1 = rect.x;
        const y1 = rect.y;
        const x2 = rect.x + rect.cols - 1;
        const y2 = rect.y + rect.rows - 1;

        for (let x = x1; x <= x2; x++) {
          if (y1 >= 0 && y1 < sessionSize.rows && x >= 0 && x < sessionSize.cols) {
            attrBuffer[y1][x] = borderAttrs;
          }
          if (y2 >= 0 && y2 < sessionSize.rows && x >= 0 && x < sessionSize.cols) {
            attrBuffer[y2][x] = borderAttrs;
          }
        }
        for (let y = y1; y <= y2; y++) {
          if (y >= 0 && y < sessionSize.rows && x1 >= 0 && x1 < sessionSize.cols) {
            attrBuffer[y][x1] = borderAttrs;
          }
          if (y >= 0 && y < sessionSize.rows && x2 >= 0 && x2 < sessionSize.cols) {
            attrBuffer[y][x2] = borderAttrs;
          }
        }
      }
    }

    let currentAttrs: CellAttributes | null = null;
    for (let y = 0; y < sessionSize.rows; y++) {
      output += `\x1b[${y + 1};1H`;
      for (let x = 0; x < sessionSize.cols; x++) {
        const attrs = attrBuffer[y][x];
        const sgr = cellToSgr(attrs || DEFAULT_ATTRS, currentAttrs);
        if (sgr) {
          output += `\x1b[${sgr}m`;
          currentAttrs = attrs || DEFAULT_ATTRS;
        }
        output += charBuffer[y][x];
      }
    }

    const focusedPane = focusedPaneId ? session.getPane(focusedPaneId) : null;
    if (focusedPane && focusedPaneId) {
      const paneRect = paneRects.get(focusedPaneId);
      if (paneRect) {
        const cursorPos = focusedPane.cursorPosition;
        this.cursorRow = paneRect.y + cursorPos.y + 1;
        this.cursorCol = paneRect.x + cursorPos.x + 1;

        if (this.cursorRow >= 1 && this.cursorRow <= sessionSize.rows &&
            this.cursorCol >= 1 && this.cursorCol <= sessionSize.cols) {
          output += `\x1b[${this.cursorRow};${this.cursorCol}H`;
          output += '\x1b[?25h';
        } else {
          output += '\x1b[?25l';
        }
      }
    }

    this.lastAttrs = currentAttrs;
    return output;
  }

  private renderIncremental(): string {
    if (!this.session) return '';

    const session = this.session;
    const panes = session.getAllPanes();
    const paneRects = session.getAllPaneRects();
    let output = '';
    let currentAttrs: CellAttributes | null = this.lastAttrs;

    const focusedPaneId = session.getFocusedPane();
    let cursorMoved = false;

    for (const pane of panes) {
      const rect = paneRects.get(pane.id);
      if (!rect || rect.cols < 2 || rect.rows < 2) continue;

      const dirtyRows = pane.getDirtyRows();
      if (dirtyRows.length === 0) continue;

      const contentCols = rect.cols - 2;

      for (const rowY of dirtyRows) {
        const bufferY = rect.y + rowY + 1;
        if (bufferY < 0 || bufferY >= session.size.rows) continue;

        const row = pane.getRow(rowY);
        if (!row) continue;

        output += `\x1b[${bufferY + 1};${rect.x + 2}H`;

        for (let x = 0; x < Math.min(contentCols, row.length); x++) {
          const cell = row[x];
          const sgr = cellToSgr(cell.attrs, currentAttrs);
          if (sgr) {
            output += `\x1b[${sgr}m`;
            currentAttrs = cell.attrs;
          }
          output += cell.char;
        }
      }
    }

    const focusedPane = focusedPaneId ? session.getPane(focusedPaneId) : null;
    if (focusedPane && focusedPaneId) {
      const paneRect = paneRects.get(focusedPaneId);
      if (paneRect) {
        const cursorPos = focusedPane.cursorPosition;
        const newCursorRow = paneRect.y + cursorPos.y + 1;
        const newCursorCol = paneRect.x + cursorPos.x + 1;

        if (newCursorRow !== this.cursorRow || newCursorCol !== this.cursorCol) {
          if (newCursorRow >= 1 && newCursorRow <= session.size.rows &&
              newCursorCol >= 1 && newCursorCol <= session.size.cols) {
            output += `\x1b[${newCursorRow};${newCursorCol}H`;
            output += '\x1b[?25h';
            this.cursorRow = newCursorRow;
            this.cursorCol = newCursorCol;
            cursorMoved = true;
          }
        }
      }
    }

    if (!cursorMoved && this.cursorRow >= 1) {
      output += `\x1b[${this.cursorRow};${this.cursorCol}H`;
    }

    this.lastAttrs = currentAttrs;
    return output;
  }

  getFullScreenContent(): string {
    if (!this.session) return '';

    const session = this.session;
    const panes = session.getAllPanes();
    const paneRects = session.getAllPaneRects();

    const borderBuffer = this.showBorders ? createBorderRender(session.getLayout(), true) : null;
    const size = session.size;

    const lines: string[] = [];

    for (let y = 0; y < size.rows; y++) {
      let line = '';
      for (let x = 0; x < size.cols; x++) {
        let ch = ' ';

        if (borderBuffer && borderBuffer[y] && borderBuffer[y][x] !== ' ') {
          ch = borderBuffer[y][x];
        } else {
          for (const pane of panes) {
            const rect = paneRects.get(pane.id);
            if (!rect || rect.cols < 2 || rect.rows < 2) continue;

            const contentX = x - rect.x - 1;
            const contentY = y - rect.y - 1;

            if (contentX >= 0 && contentX < rect.cols - 2 &&
                contentY >= 0 && contentY < rect.rows - 2) {
              const cell = pane.getCell(contentX, contentY);
              if (cell) {
                ch = cell.char;
                break;
              }
            }
          }
        }

        line += ch;
      }
      lines.push(line);
    }

    return lines.join('\n');
  }

  dispose(): void {
    this.setSession(null);
    this.removeAllListeners();
  }
}
