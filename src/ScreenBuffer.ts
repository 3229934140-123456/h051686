import { EventEmitter } from 'events';
import { Cell, CellAttributes, DEFAULT_ATTRS, Position, Size } from './types';

function createEmptyCell(): Cell {
  return {
    char: ' ',
    attrs: { ...DEFAULT_ATTRS },
  };
}

function createEmptyRow(cols: number): Cell[] {
  const row: Cell[] = new Array(cols);
  for (let i = 0; i < cols; i++) {
    row[i] = createEmptyCell();
  }
  return row;
}

function createEmptyGrid(rows: number, cols: number): Cell[][] {
  const grid: Cell[][] = new Array(rows);
  for (let i = 0; i < rows; i++) {
    grid[i] = createEmptyRow(cols);
  }
  return grid;
}

function cloneCell(cell: Cell): Cell {
  return {
    char: cell.char,
    attrs: { ...cell.attrs },
  };
}

function cloneRow(row: Cell[]): Cell[] {
  return row.map(cloneCell);
}

export class ScreenBuffer extends EventEmitter {
  private grid: Cell[][];
  private scrollback: Cell[][];
  private cursor: Position;
  private savedCursor: Position | null = null;
  private currentAttrs: CellAttributes;
  private cols: number;
  private rows: number;
  private scrollbackSize: number;
  private scrollRegion: { top: number; bottom: number };
  private insertMode: boolean = false;
  private wrapping: boolean = true;
  private parseState: 'normal' | 'escape' | 'csi' | 'osc' = 'normal';
  private csiBuffer: string = '';
  private pending: string = '';
  private dirtyRegions: Set<number> = new Set();
  private cursorVisible: boolean = true;

  constructor(cols: number, rows: number, scrollbackSize: number = 1000) {
    super();
    this.cols = cols;
    this.rows = rows;
    this.scrollbackSize = scrollbackSize;
    this.grid = createEmptyGrid(rows, cols);
    this.scrollback = [];
    this.cursor = { x: 0, y: 0 };
    this.currentAttrs = { ...DEFAULT_ATTRS };
    this.scrollRegion = { top: 0, bottom: rows - 1 };
  }

  get size(): Size {
    return { cols: this.cols, rows: this.rows };
  }

  get cursorPosition(): Position {
    return { ...this.cursor };
  }

  get attributes(): CellAttributes {
    return { ...this.currentAttrs };
  }

  get isCursorVisible(): boolean {
    return this.cursorVisible;
  }

  getCell(x: number, y: number): Cell | null {
    if (y < 0 || y >= this.rows || x < 0 || x >= this.cols) {
      return null;
    }
    return cloneCell(this.grid[y][x]);
  }

  getRow(y: number): Cell[] | null {
    if (y < 0 || y >= this.rows) {
      return null;
    }
    return cloneRow(this.grid[y]);
  }

  getScrollbackRow(index: number): Cell[] | null {
    if (index < 0 || index >= this.scrollback.length) {
      return null;
    }
    return cloneRow(this.scrollback[index]);
  }

  getScrollbackLength(): number {
    return this.scrollback.length;
  }

  getAllRows(): Cell[][] {
    return this.grid.map(cloneRow);
  }

  getDirtyRows(): number[] {
    const rows = Array.from(this.dirtyRegions);
    this.dirtyRegions.clear();
    return rows;
  }

  isRowDirty(y: number): boolean {
    return this.dirtyRegions.has(y);
  }

  markDirty(y: number): void {
    if (y >= 0 && y < this.rows) {
      this.dirtyRegions.add(y);
    }
  }

  markAllDirty(): void {
    for (let i = 0; i < this.rows; i++) {
      this.dirtyRegions.add(i);
    }
  }

  write(data: string): void {
    let i = 0;
    const fullData = this.pending + data;
    this.pending = '';

    while (i < fullData.length) {
      switch (this.parseState) {
        case 'normal':
          i = this.parseNormal(fullData, i);
          break;
        case 'escape':
          i = this.parseEscape(fullData, i);
          break;
        case 'csi':
          i = this.parseCsi(fullData, i);
          break;
        case 'osc':
          i = this.parseOsc(fullData, i);
          break;
      }
    }

    this.emit('change');
  }

  private parseNormal(data: string, i: number): number {
    const char = data[i];
    const code = char.charCodeAt(0);

    if (code === 0x1b) {
      this.parseState = 'escape';
      return i + 1;
    }

    if (code === 0x07) {
      this.emit('bell');
      return i + 1;
    }

    if (code === 0x08) {
      this.backspace();
      return i + 1;
    }

    if (code === 0x09) {
      this.tab();
      return i + 1;
    }

    if (code === 0x0a || code === 0x0d) {
      if (code === 0x0a && i + 1 < data.length && data.charCodeAt(i + 1) === 0x0d) {
        this.lineFeed();
        return i + 2;
      }
      if (code === 0x0d && i + 1 < data.length && data.charCodeAt(i + 1) === 0x0a) {
        this.lineFeed();
        return i + 2;
      }
      if (code === 0x0a) {
        this.lineFeed();
      } else {
        this.carriageReturn();
      }
      return i + 1;
    }

    if (code === 0x0b) {
      this.verticalTab();
      return i + 1;
    }

    if (code === 0x0c) {
      this.formFeed();
      return i + 1;
    }

    if (code >= 0x20 && code <= 0x7e) {
      this.printChar(char);
      return i + 1;
    }

    if (code >= 0x80 && code <= 0xffff) {
      const remaining = data.length - i;
      let charLength = 1;
      if (code >= 0xd800 && code <= 0xdbff && remaining >= 2) {
        const nextCode = data.charCodeAt(i + 1);
        if (nextCode >= 0xdc00 && nextCode <= 0xdfff) {
          charLength = 2;
        }
      }
      const fullChar = data.substr(i, charLength);
      this.printChar(fullChar);
      return i + charLength;
    }

    return i + 1;
  }

  private parseEscape(data: string, i: number): number {
    if (i >= data.length) {
      this.pending = '\x1b';
      return i;
    }

    const char = data[i];

    if (char === '[') {
      this.parseState = 'csi';
      this.csiBuffer = '';
      return i + 1;
    }

    if (char === ']') {
      this.parseState = 'osc';
      return i + 1;
    }

    if (char === '7') {
      this.saveCursor();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === '8') {
      this.restoreCursor();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === 'D') {
      this.index();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === 'M') {
      this.reverseIndex();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === 'E') {
      this.nextLine();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === 'H') {
      this.horizontalTabSet();
      this.parseState = 'normal';
      return i + 1;
    }

    if (char === 'c') {
      this.reset();
      this.parseState = 'normal';
      return i + 1;
    }

    this.parseState = 'normal';
    return i + 1;
  }

  private parseCsi(data: string, i: number): number {
    let j = i;
    while (j < data.length) {
      const char = data[j];
      const code = char.charCodeAt(0);

      if ((code >= 0x40 && code <= 0x7e) && !(code >= 0x30 && code <= 0x3f)) {
        this.csiBuffer += char;
        this.handleCsi(this.csiBuffer);
        this.csiBuffer = '';
        this.parseState = 'normal';
        return j + 1;
      }

      this.csiBuffer += char;
      j++;

      if (j >= data.length && this.csiBuffer.length < 100) {
        this.pending = '\x1b[' + this.csiBuffer;
        this.parseState = 'csi';
        return j;
      }
    }

    return j;
  }

  private parseOsc(data: string, i: number): number {
    let j = i;
    while (j < data.length) {
      const code = data.charCodeAt(j);
      if (code === 0x07 || (code === 0x1b && j + 1 < data.length && data[j + 1] === '\\')) {
        this.parseState = 'normal';
        return j + (code === 0x07 ? 1 : 2);
      }
      j++;
    }
    return j;
  }

  private handleCsi(seq: string): void {
    const match = seq.match(/^([0-9;]*)([A-Za-z@~])$/);
    if (!match) return;

    const params = match[1] ? match[1].split(';').map((s) => (s === '' ? 0 : parseInt(s, 10))) : [0];
    const cmd = match[2];

    switch (cmd) {
      case 'A':
        this.cursorUp(params[0] || 1);
        break;
      case 'B':
        this.cursorDown(params[0] || 1);
        break;
      case 'C':
        this.cursorForward(params[0] || 1);
        break;
      case 'D':
        this.cursorBack(params[0] || 1);
        break;
      case 'E':
        this.cursorNextLine(params[0] || 1);
        break;
      case 'F':
        this.cursorPrevLine(params[0] || 1);
        break;
      case 'G':
        this.cursorCharAbsolute(params[0] || 1);
        break;
      case 'H':
      case 'f':
        this.moveCursorTo(params[0] || 1, params[1] || 1);
        break;
      case 'J':
        this.eraseInDisplay(params[0] || 0);
        break;
      case 'K':
        this.eraseInLine(params[0] || 0);
        break;
      case 'L':
        this.insertLines(params[0] || 1);
        break;
      case 'M':
        this.deleteLines(params[0] || 1);
        break;
      case 'P':
        this.deleteChars(params[0] || 1);
        break;
      case 'X':
        this.eraseChars(params[0] || 1);
        break;
      case '@':
        this.insertChars(params[0] || 1);
        break;
      case 'S':
        this.scrollUp(params[0] || 1);
        break;
      case 'T':
        this.scrollDown(params[0] || 1);
        break;
      case 'm':
        this.selectGraphicRendition(params);
        break;
      case 'r':
        this.setScrollRegion(params[0] || 0, params[1] || 0);
        break;
      case 's':
        this.saveCursor();
        break;
      case 'u':
        this.restoreCursor();
        break;
      case 'h':
        this.setMode(params);
        break;
      case 'l':
        this.resetMode(params);
        break;
      case 'n':
        this.deviceStatusReport(params[0] || 0);
        break;
    }
  }

  private printChar(char: string): void {
    if (this.cursor.x >= this.cols) {
      if (this.wrapping) {
        this.cursor.x = 0;
        if (this.cursor.y + 1 >= this.rows) {
          this.scrollUp(1);
        } else {
          this.cursor.y++;
        }
      } else {
        this.cursor.x = this.cols - 1;
      }
    }

    if (this.insertMode) {
      for (let x = this.cols - 1; x > this.cursor.x; x--) {
        this.grid[this.cursor.y][x] = cloneCell(this.grid[this.cursor.y][x - 1]);
      }
    }

    this.grid[this.cursor.y][this.cursor.x] = {
      char,
      attrs: { ...this.currentAttrs },
    };

    this.markDirty(this.cursor.y);
    this.cursor.x++;
  }

  private backspace(): void {
    if (this.cursor.x > 0) {
      this.cursor.x--;
    }
  }

  private tab(): void {
    const nextTab = Math.min(Math.floor(this.cursor.x / 8 + 1) * 8, this.cols - 1);
    this.cursor.x = nextTab;
  }

  private carriageReturn(): void {
    this.cursor.x = 0;
  }

  private lineFeed(): void {
    this.cursor.x = 0;
    if (this.cursor.y >= this.scrollRegion.bottom) {
      this.scrollUp(1);
    } else {
      this.cursor.y++;
    }
  }

  private verticalTab(): void {
    if (this.cursor.y < this.rows - 1) {
      this.cursor.y++;
    }
  }

  private formFeed(): void {
    this.eraseInDisplay(2);
    this.moveCursorTo(1, 1);
  }

  private index(): void {
    if (this.cursor.y >= this.scrollRegion.bottom) {
      this.scrollUp(1);
    } else {
      this.cursor.y++;
    }
  }

  private reverseIndex(): void {
    if (this.cursor.y <= this.scrollRegion.top) {
      this.scrollDown(1);
    } else {
      this.cursor.y--;
    }
  }

  private nextLine(): void {
    this.carriageReturn();
    this.index();
  }

  private horizontalTabSet(): void {
    // Tab stops - simplified
  }

  private cursorUp(n: number): void {
    this.cursor.y = Math.max(0, this.cursor.y - n);
  }

  private cursorDown(n: number): void {
    this.cursor.y = Math.min(this.rows - 1, this.cursor.y + n);
  }

  private cursorForward(n: number): void {
    this.cursor.x = Math.min(this.cols - 1, this.cursor.x + n);
  }

  private cursorBack(n: number): void {
    this.cursor.x = Math.max(0, this.cursor.x - n);
  }

  private cursorNextLine(n: number): void {
    this.cursor.y = Math.min(this.rows - 1, this.cursor.y + n);
    this.cursor.x = 0;
  }

  private cursorPrevLine(n: number): void {
    this.cursor.y = Math.max(0, this.cursor.y - n);
    this.cursor.x = 0;
  }

  private cursorCharAbsolute(n: number): void {
    this.cursor.x = Math.max(0, Math.min(this.cols - 1, n - 1));
  }

  private moveCursorTo(row: number, col: number): void {
    this.cursor.y = Math.max(0, Math.min(this.rows - 1, row - 1));
    this.cursor.x = Math.max(0, Math.min(this.cols - 1, col - 1));
  }

  private eraseInDisplay(n: number): void {
    if (n === 0) {
      for (let y = this.cursor.y; y < this.rows; y++) {
        const startX = y === this.cursor.y ? this.cursor.x : 0;
        for (let x = startX; x < this.cols; x++) {
          this.grid[y][x] = createEmptyCell();
        }
        this.markDirty(y);
      }
    } else if (n === 1) {
      for (let y = 0; y <= this.cursor.y; y++) {
        const endX = y === this.cursor.y ? this.cursor.x : this.cols;
        for (let x = 0; x < endX; x++) {
          this.grid[y][x] = createEmptyCell();
        }
        this.markDirty(y);
      }
    } else if (n === 2 || n === 3) {
      for (let y = 0; y < this.rows; y++) {
        this.grid[y] = createEmptyRow(this.cols);
        this.markDirty(y);
      }
      if (n === 3) {
        this.scrollback = [];
      }
    }
  }

  private eraseInLine(n: number): void {
    if (n === 0) {
      for (let x = this.cursor.x; x < this.cols; x++) {
        this.grid[this.cursor.y][x] = createEmptyCell();
      }
    } else if (n === 1) {
      for (let x = 0; x <= this.cursor.x; x++) {
        this.grid[this.cursor.y][x] = createEmptyCell();
      }
    } else if (n === 2) {
      this.grid[this.cursor.y] = createEmptyRow(this.cols);
    }
    this.markDirty(this.cursor.y);
  }

  private insertLines(n: number): void {
    if (this.cursor.y < this.scrollRegion.top || this.cursor.y > this.scrollRegion.bottom) {
      return;
    }
    const scrollRows = this.scrollRegion.bottom - this.scrollRegion.top + 1;
    const actualN = Math.min(n, scrollRows);
    for (let i = 0; i < actualN; i++) {
      this.grid.splice(this.scrollRegion.bottom, 1);
      this.grid.splice(this.cursor.y, 0, createEmptyRow(this.cols));
    }
    for (let y = this.cursor.y; y <= this.scrollRegion.bottom; y++) {
      this.markDirty(y);
    }
  }

  private deleteLines(n: number): void {
    if (this.cursor.y < this.scrollRegion.top || this.cursor.y > this.scrollRegion.bottom) {
      return;
    }
    const actualN = Math.min(n, this.scrollRegion.bottom - this.cursor.y + 1);
    for (let i = 0; i < actualN; i++) {
      this.grid.splice(this.cursor.y, 1);
      this.grid.splice(this.scrollRegion.bottom, 0, createEmptyRow(this.cols));
    }
    for (let y = this.cursor.y; y <= this.scrollRegion.bottom; y++) {
      this.markDirty(y);
    }
  }

  private insertChars(n: number): void {
    const actualN = Math.min(n, this.cols - this.cursor.x);
    for (let i = 0; i < actualN; i++) {
      this.grid[this.cursor.y].splice(this.cursor.x, 0, createEmptyCell());
      this.grid[this.cursor.y].pop();
    }
    this.markDirty(this.cursor.y);
  }

  private deleteChars(n: number): void {
    const actualN = Math.min(n, this.cols - this.cursor.x);
    for (let i = 0; i < actualN; i++) {
      this.grid[this.cursor.y].splice(this.cursor.x, 1);
      this.grid[this.cursor.y].push(createEmptyCell());
    }
    this.markDirty(this.cursor.y);
  }

  private eraseChars(n: number): void {
    const end = Math.min(this.cursor.x + n, this.cols);
    for (let x = this.cursor.x; x < end; x++) {
      this.grid[this.cursor.y][x] = createEmptyCell();
    }
    this.markDirty(this.cursor.y);
  }

  private scrollUp(n: number): void {
    const top = this.scrollRegion.top;
    const bottom = this.scrollRegion.bottom;

    for (let i = 0; i < n; i++) {
      const scrolledRow = this.grid[top];
      if (this.scrollback.length < this.scrollbackSize) {
        this.scrollback.push(cloneRow(scrolledRow));
      } else {
        this.scrollback.shift();
        this.scrollback.push(cloneRow(scrolledRow));
      }

      for (let y = top; y < bottom; y++) {
        this.grid[y] = this.grid[y + 1];
        this.markDirty(y);
      }
      this.grid[bottom] = createEmptyRow(this.cols);
      this.markDirty(bottom);
    }
  }

  private scrollDown(n: number): void {
    const top = this.scrollRegion.top;
    const bottom = this.scrollRegion.bottom;

    for (let i = 0; i < n; i++) {
      for (let y = bottom; y > top; y--) {
        this.grid[y] = this.grid[y - 1];
        this.markDirty(y);
      }
      this.grid[top] = createEmptyRow(this.cols);
      this.markDirty(top);
    }
  }

  private selectGraphicRendition(params: number[]): void {
    if (params.length === 0 || (params.length === 1 && params[0] === 0)) {
      this.currentAttrs = { ...DEFAULT_ATTRS };
      return;
    }

    let i = 0;
    while (i < params.length) {
      const p = params[i];
      if (p === 0) {
        this.currentAttrs = { ...DEFAULT_ATTRS };
      } else if (p === 1) {
        this.currentAttrs.bold = true;
      } else if (p === 2) {
        // Dim
      } else if (p === 3) {
        this.currentAttrs.italic = true;
      } else if (p === 4) {
        this.currentAttrs.underline = true;
      } else if (p === 5) {
        this.currentAttrs.blink = true;
      } else if (p === 7) {
        this.currentAttrs.reverse = true;
      } else if (p === 8) {
        this.currentAttrs.hidden = true;
      } else if (p === 22) {
        this.currentAttrs.bold = false;
      } else if (p === 23) {
        this.currentAttrs.italic = false;
      } else if (p === 24) {
        this.currentAttrs.underline = false;
      } else if (p === 25) {
        this.currentAttrs.blink = false;
      } else if (p === 27) {
        this.currentAttrs.reverse = false;
      } else if (p === 28) {
        this.currentAttrs.hidden = false;
      } else if (p >= 30 && p <= 37) {
        this.currentAttrs.fg = p - 30;
      } else if (p === 38) {
        if (params[i + 1] === 5 && i + 2 < params.length) {
          this.currentAttrs.fg = params[i + 2];
          i += 2;
        } else if (params[i + 1] === 2 && i + 4 < params.length) {
          // 24-bit color - simplified
          i += 4;
        }
      } else if (p === 39) {
        this.currentAttrs.fg = DEFAULT_ATTRS.fg;
      } else if (p >= 40 && p <= 47) {
        this.currentAttrs.bg = p - 40;
      } else if (p === 48) {
        if (params[i + 1] === 5 && i + 2 < params.length) {
          this.currentAttrs.bg = params[i + 2];
          i += 2;
        } else if (params[i + 1] === 2 && i + 4 < params.length) {
          i += 4;
        }
      } else if (p === 49) {
        this.currentAttrs.bg = DEFAULT_ATTRS.bg;
      } else if (p >= 90 && p <= 97) {
        this.currentAttrs.fg = p - 90 + 8;
      } else if (p >= 100 && p <= 107) {
        this.currentAttrs.bg = p - 100 + 8;
      }
      i++;
    }
  }

  private setScrollRegion(top: number, bottom: number): void {
    if (top === 0 && bottom === 0) {
      this.scrollRegion = { top: 0, bottom: this.rows - 1 };
    } else {
      this.scrollRegion = {
        top: Math.max(0, top - 1),
        bottom: Math.min(this.rows - 1, bottom - 1),
      };
    }
  }

  private saveCursor(): void {
    this.savedCursor = { ...this.cursor };
  }

  private restoreCursor(): void {
    if (this.savedCursor) {
      this.cursor = { ...this.savedCursor };
    }
  }

  private setMode(params: number[]): void {
    for (const p of params) {
      if (p === 4) {
        this.insertMode = true;
      } else if (p === 7) {
        this.wrapping = true;
      } else if (p === 25) {
        this.cursorVisible = true;
      }
    }
  }

  private resetMode(params: number[]): void {
    for (const p of params) {
      if (p === 4) {
        this.insertMode = false;
      } else if (p === 7) {
        this.wrapping = false;
      } else if (p === 25) {
        this.cursorVisible = false;
      }
    }
  }

  private deviceStatusReport(n: number): void {
    if (n === 6) {
      const response = `\x1b[${this.cursor.y + 1};${this.cursor.x + 1}R`;
      this.emit('input', response);
    } else if (n === 5) {
      this.emit('input', '\x1b[0n');
    }
  }

  reset(): void {
    this.grid = createEmptyGrid(this.rows, this.cols);
    this.scrollback = [];
    this.cursor = { x: 0, y: 0 };
    this.savedCursor = null;
    this.currentAttrs = { ...DEFAULT_ATTRS };
    this.scrollRegion = { top: 0, bottom: this.rows - 1 };
    this.insertMode = false;
    this.wrapping = true;
    this.cursorVisible = true;
    this.parseState = 'normal';
    this.csiBuffer = '';
    this.pending = '';
    this.dirtyRegions.clear();
    this.markAllDirty();
  }

  resize(newCols: number, newRows: number): void {
    if (newCols === this.cols && newRows === this.rows) {
      return;
    }

    const newGrid = createEmptyGrid(newRows, newCols);
    const copyRows = Math.min(this.rows, newRows);
    const copyCols = Math.min(this.cols, newCols);

    for (let y = 0; y < copyRows; y++) {
      for (let x = 0; x < copyCols; x++) {
        newGrid[y][x] = cloneCell(this.grid[y][x]);
      }
    }

    this.cols = newCols;
    this.rows = newRows;
    this.grid = newGrid;
    this.scrollRegion = { top: 0, bottom: newRows - 1 };

    if (this.cursor.x >= newCols) {
      this.cursor.x = newCols - 1;
    }
    if (this.cursor.y >= newRows) {
      this.cursor.y = newRows - 1;
    }

    this.markAllDirty();
    this.emit('resize', { cols: newCols, rows: newRows });
  }

  getText(): string {
    let result = '';
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        result += this.grid[y][x].char;
      }
      if (y < this.rows - 1) {
        result += '\n';
      }
    }
    return result;
  }

  getLineText(y: number): string {
    if (y < 0 || y >= this.rows) return '';
    return this.grid[y].map((c) => c.char).join('');
  }

  dispose(): void {
    this.removeAllListeners();
  }
}
