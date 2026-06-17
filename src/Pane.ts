import { EventEmitter } from 'events';
import { PtyProcess, PtyProcessOptions } from './PtyManager';
import { ScreenBuffer } from './ScreenBuffer';
import { Rect, Size, SplitDirection } from './types';

export interface PaneOptions {
  id: string;
  rect: Rect;
  ptyOptions?: Partial<PtyProcessOptions>;
  shell?: string;
  cwd?: string;
  scrollbackSize?: number;
}

let paneCounter = 0;

function generatePaneId(): string {
  return `pane-${Date.now()}-${++paneCounter}-${Math.random().toString(36).substr(2, 9)}`;
}

export class Pane extends EventEmitter {
  readonly id: string;
  private _rect: Rect;
  private pty: PtyProcess | null = null;
  private buffer: ScreenBuffer;
  private _focused: boolean = false;
  private _visible: boolean = true;
  private _closed: boolean = false;
  private lastActivity: number = Date.now();
  private shell: string | undefined;
  private cwd: string | undefined;
  private scrollbackSize: number;
  private pendingData: string = '';

  constructor(options: PaneOptions) {
    super();
    this.id = options.id || generatePaneId();
    this._rect = { ...options.rect };
    this.shell = options.shell;
    this.cwd = options.cwd;
    this.scrollbackSize = options.scrollbackSize || 1000;

    this.buffer = new ScreenBuffer(
      Math.max(1, this._rect.cols - 2),
      Math.max(1, this._rect.rows - 2),
      this.scrollbackSize
    );

    this.buffer.on('change', () => {
      this.emit('buffer-change');
    });

    this.buffer.on('input', (data: string) => {
      this.write(data);
    });

    this.buffer.on('bell', () => {
      this.emit('bell');
    });

    this.buffer.on('resize', (size: Size) => {
      this.emit('buffer-resize', size);
    });
  }

  get rect(): Rect {
    return { ...this._rect };
  }

  get size(): Size {
    return { cols: this._rect.cols, rows: this._rect.rows };
  }

  get contentSize(): Size {
    return {
      cols: Math.max(1, this._rect.cols - 2),
      rows: Math.max(1, this._rect.rows - 2),
    };
  }

  get focused(): boolean {
    return this._focused;
  }

  get visible(): boolean {
    return this._visible;
  }

  get closed(): boolean {
    return this._closed;
  }

  get bufferSize(): Size {
    return this.buffer.size;
  }

  get cursorPosition() {
    return this.buffer.cursorPosition;
  }

  get hasPty(): boolean {
    return this.pty !== null && !this.pty.exited;
  }

  get ptyId(): string | null {
    return this.pty ? this.pty.id : null;
  }

  get ptyPid(): number | null {
    return this.pty ? this.pty.pid : null;
  }

  getLastActivity(): number {
    return this.lastActivity;
  }

  start(ptyOptions?: Partial<PtyProcessOptions>): PtyProcess {
    if (this.pty && !this.pty.exited) {
      return this.pty;
    }

    const contentSize = this.contentSize;
    const options: PtyProcessOptions = {
      cols: contentSize.cols,
      rows: contentSize.rows,
      shell: this.shell,
      cwd: this.cwd,
      ...ptyOptions,
    };

    this.pty = new PtyProcess(options);

    this.pty.on('data', (data: string) => {
      this.lastActivity = Date.now();
      this.handlePtyData(data);
    });

    this.pty.on('exit', (exitCode: number, signal?: number) => {
      this.emit('pty-exit', exitCode, signal);
      if (this.pendingData.length > 0) {
        this.buffer.write(this.pendingData);
        this.pendingData = '';
      }
    });

    this.pty.on('resize', (size: Size) => {
      this.emit('pty-resize', size);
    });

    this.emit('pty-started', this.pty);
    return this.pty;
  }

  private handlePtyData(data: string): void {
    if (this._closed) return;

    try {
      this.buffer.write(data);
      this.emit('data', data);
    } catch (e) {
      console.error('Error handling PTY data:', e);
    }
  }

  write(data: string): void {
    if (this._closed) return;
    if (this.pty && !this.pty.exited) {
      this.pty.write(data);
    }
  }

  setRect(rect: Rect): void {
    const oldContentSize = this.contentSize;
    this._rect = { ...rect };
    const newContentSize = this.contentSize;

    if (oldContentSize.cols !== newContentSize.cols || oldContentSize.rows !== newContentSize.rows) {
      this.resizeContent(newContentSize);
    }
  }

  private resizeContent(size: Size): void {
    this.buffer.resize(size.cols, size.rows);
    if (this.pty && !this.pty.exited) {
      this.pty.resize(size.cols, size.rows);
    }
    this.emit('resize', size);
  }

  resize(cols: number, rows: number): void {
    this.setRect({
      ...this._rect,
      cols,
      rows,
    });
  }

  setFocus(focused: boolean): void {
    if (this._focused !== focused) {
      this._focused = focused;
      this.emit(focused ? 'focus' : 'blur');
    }
  }

  setVisible(visible: boolean): void {
    if (this._visible !== visible) {
      this._visible = visible;
      this.emit('visibility-change', visible);
    }
  }

  getBuffer(): ScreenBuffer {
    return this.buffer;
  }

  getCell(x: number, y: number) {
    return this.buffer.getCell(x, y);
  }

  getRow(y: number) {
    return this.buffer.getRow(y);
  }

  getAllRows() {
    return this.buffer.getAllRows();
  }

  getDirtyRows(): number[] {
    return this.buffer.getDirtyRows();
  }

  getText(): string {
    return this.buffer.getText();
  }

  getScrollbackLength(): number {
    return this.buffer.getScrollbackLength();
  }

  getScrollbackRow(index: number) {
    return this.buffer.getScrollbackRow(index);
  }

  clear(): void {
    this.buffer.reset();
  }

  close(): void {
    if (this._closed) return;

    this._closed = true;
    this._visible = false;

    if (this.pty) {
      this.pty.removeAllListeners();
      if (!this.pty.exited) {
        this.pty.kill();
      }
      this.pty = null;
    }

    this.buffer.dispose();
    this.emit('close');
    this.removeAllListeners();
  }

  toJSON() {
    return {
      id: this.id,
      rect: this._rect,
      focused: this._focused,
      visible: this._visible,
      closed: this._closed,
      contentSize: this.contentSize,
      hasPty: this.hasPty,
      ptyPid: this.ptyPid,
      lastActivity: this.lastActivity,
    };
  }
}

export interface PaneManagerOptions {
  defaultSize: Size;
  defaultShell?: string;
  defaultCwd?: string;
  scrollbackSize?: number;
}

export class PaneManager extends EventEmitter {
  private panes: Map<string, Pane> = new Map();
  private options: PaneManagerOptions;

  constructor(options: PaneManagerOptions) {
    super();
    this.options = options;
  }

  createPane(rect: Rect, options?: Partial<PaneOptions>): Pane {
    const pane = new Pane({
      id: options?.id || generatePaneId(),
      rect,
      shell: options?.shell || this.options.defaultShell,
      cwd: options?.cwd || this.options.defaultCwd,
      scrollbackSize: options?.scrollbackSize || this.options.scrollbackSize,
    });

    pane.on('close', () => {
      this.panes.delete(pane.id);
      this.emit('pane-closed', pane.id);
    });

    pane.on('data', (data: string) => {
      this.emit('pane-data', pane.id, data);
    });

    pane.on('buffer-change', () => {
      this.emit('pane-buffer-change', pane.id);
    });

    pane.on('resize', (size: Size) => {
      this.emit('pane-resize', pane.id, size);
    });

    this.panes.set(pane.id, pane);
    this.emit('pane-created', pane.id);

    return pane;
  }

  getPane(id: string): Pane | undefined {
    return this.panes.get(id);
  }

  hasPane(id: string): boolean {
    return this.panes.has(id);
  }

  getAllPanes(): Pane[] {
    return Array.from(this.panes.values());
  }

  getPaneCount(): number {
    return this.panes.size;
  }

  closePane(id: string): boolean {
    const pane = this.panes.get(id);
    if (pane) {
      pane.close();
      return true;
    }
    return false;
  }

  startPane(id: string): PtyProcess | null {
    const pane = this.panes.get(id);
    if (pane) {
      return pane.start();
    }
    return null;
  }

  writeToPane(id: string, data: string): boolean {
    const pane = this.panes.get(id);
    if (pane) {
      pane.write(data);
      return true;
    }
    return false;
  }

  resizePane(id: string, rect: Rect): boolean {
    const pane = this.panes.get(id);
    if (pane) {
      pane.setRect(rect);
      return true;
    }
    return false;
  }

  setFocusedPane(id: string | null): void {
    for (const pane of this.panes.values()) {
      pane.setFocus(pane.id === id);
    }
  }

  closeAll(): void {
    for (const pane of this.panes.values()) {
      pane.close();
    }
    this.panes.clear();
  }

  dispose(): void {
    this.closeAll();
    this.removeAllListeners();
  }
}
