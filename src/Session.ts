import { EventEmitter } from 'events';
import { Pane, PaneManager } from './Pane';
import { LayoutTree } from './Layout';
import { Rect, Size, SessionState, SplitDirection } from './types';

export interface SessionOptions {
  id: string;
  name: string;
  size: Size;
  shell?: string;
  cwd?: string;
  scrollbackSize?: number;
}

let sessionCounter = 0;

function generateSessionId(): string {
  return `session-${Date.now()}-${++sessionCounter}-${Math.random().toString(36).substr(2, 9)}`;
}

export class Session extends EventEmitter {
  readonly id: string;
  readonly name: string;
  private _size: Size;
  private paneManager: PaneManager;
  private layout: LayoutTree;
  private _attached: boolean = false;
  private createdAt: number = Date.now();
  private lastActivity: number = Date.now();
  private shell?: string;
  private cwd?: string;
  private scrollbackSize: number;
  private closed: boolean = false;

  constructor(options: SessionOptions) {
    super();
    this.id = options.id || generateSessionId();
    this.name = options.name;
    this._size = { ...options.size };
    this.shell = options.shell;
    this.cwd = options.cwd;
    this.scrollbackSize = options.scrollbackSize || 1000;

    this.paneManager = new PaneManager({
      defaultSize: this._size,
      defaultShell: this.shell,
      defaultCwd: this.cwd,
      scrollbackSize: this.scrollbackSize,
    });

    this.layout = new LayoutTree({
      cols: this._size.cols,
      rows: this._size.rows,
    });

    this.setupEventListeners();
    this.createInitialPane();
  }

  private setupEventListeners(): void {
    this.paneManager.on('pane-data', (paneId: string, data: string) => {
      this.lastActivity = Date.now();
      this.emit('pane-data', this.id, paneId, data);
    });

    this.paneManager.on('pane-buffer-change', (paneId: string) => {
      this.emit('pane-buffer-change', this.id, paneId);
    });

    this.paneManager.on('pane-created', (paneId: string) => {
      this.emit('pane-created', this.id, paneId);
    });

    this.paneManager.on('pane-closed', (paneId: string) => {
      this.emit('pane-closed', this.id, paneId);
    });

    this.paneManager.on('pane-resize', (paneId: string, size: Size) => {
      this.emit('pane-resize', this.id, paneId, size);
    });

    this.layout.on('resize', (size: Size) => {
      this._size = { ...size };
      this.syncPaneLayouts();
      this.emit('resize', this.id, size);
    });

    this.layout.on('pane-added', (paneId: string) => {
      this.emit('pane-added', this.id, paneId);
    });

    this.layout.on('pane-removed', (paneId: string) => {
      this.emit('pane-removed', this.id, paneId);
    });

    this.layout.on('focus-change', (paneId: string | null) => {
      this.paneManager.setFocusedPane(paneId);
      this.emit('focus-change', this.id, paneId);
    });
  }

  private createInitialPane(): void {
    const initialPaneId = 'pane-default';
    const rect: Rect = {
      x: 0,
      y: 0,
      cols: this._size.cols,
      rows: this._size.rows,
    };

    const pane = this.paneManager.createPane(rect, { id: initialPaneId });
    this.layout.setFocusedPane(initialPaneId);
    pane.start();
  }

  private syncPaneLayouts(): void {
    const paneRects = this.layout.getAllPaneRects();
    for (const [paneId, rect] of paneRects) {
      this.paneManager.resizePane(paneId, rect);
    }
  }

  get size(): Size {
    return { ...this._size };
  }

  get attached(): boolean {
    return this._attached;
  }

  get paneCount(): number {
    return this.paneManager.getPaneCount();
  }

  getState(): SessionState {
    return {
      id: this.id,
      name: this.name,
      size: { ...this._size },
      attached: this._attached,
      createdAt: this.createdAt,
      lastActivity: this.lastActivity,
    };
  }

  attach(): void {
    if (this._attached || this.closed) return;
    this._attached = true;
    this.lastActivity = Date.now();
    this.emit('attach', this.id);
  }

  detach(): void {
    if (!this._attached) return;
    this._attached = false;
    this.lastActivity = Date.now();
    this.emit('detach', this.id);
  }

  resize(cols: number, rows: number): void {
    if (this.closed) return;
    if (cols === this._size.cols && rows === this._size.rows) return;
    this.layout.resize(cols, rows);
    this.lastActivity = Date.now();
  }

  splitPane(paneId: string, direction: SplitDirection, ratio: number = 0.5): string | null {
    if (this.closed) return null;

    const newPaneId = `pane-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const success = this.layout.splitPane(paneId, direction, newPaneId, ratio);

    if (!success) return null;

    const rect = this.layout.getPaneRect(newPaneId);
    if (!rect) return null;

    const pane = this.paneManager.createPane(rect, { id: newPaneId });
    this.syncPaneLayouts();
    pane.start();

    this.lastActivity = Date.now();
    return newPaneId;
  }

  splitHorizontal(paneId?: string, ratio: number = 0.5): string | null {
    const targetPaneId = paneId || this.layout.getFocusedPane();
    if (!targetPaneId) return null;
    return this.splitPane(targetPaneId, 'horizontal', ratio);
  }

  splitVertical(paneId?: string, ratio: number = 0.5): string | null {
    const targetPaneId = paneId || this.layout.getFocusedPane();
    if (!targetPaneId) return null;
    return this.splitPane(targetPaneId, 'vertical', ratio);
  }

  closePane(paneId: string): boolean {
    if (this.closed) return false;
    if (this.paneManager.getPaneCount() <= 1) return false;

    const success = this.layout.removePane(paneId);
    if (!success) return false;

    this.paneManager.closePane(paneId);
    this.syncPaneLayouts();
    this.lastActivity = Date.now();
    return true;
  }

  resizePane(paneId: string, delta: number, direction: SplitDirection): boolean {
    if (this.closed) return false;
    const success = this.layout.resizePane(paneId, delta, direction);
    if (success) {
      this.syncPaneLayouts();
      this.lastActivity = Date.now();
    }
    return success;
  }

  setFocusedPane(paneId: string): boolean {
    if (this.closed) return false;
    if (!this.paneManager.hasPane(paneId)) return false;
    this.layout.setFocusedPane(paneId);
    this.lastActivity = Date.now();
    return true;
  }

  getFocusedPane(): string | null {
    return this.layout.getFocusedPane();
  }

  focusNextPane(): string | null {
    const current = this.layout.getFocusedPane();
    if (!current) return null;
    const next = this.layout.getNextPane(current);
    if (next) {
      this.layout.setFocusedPane(next);
    }
    return next;
  }

  focusPreviousPane(): string | null {
    const current = this.layout.getFocusedPane();
    if (!current) return null;
    const prev = this.layout.getPreviousPane(current);
    if (prev) {
      this.layout.setFocusedPane(prev);
    }
    return prev;
  }

  getPane(paneId: string): Pane | undefined {
    return this.paneManager.getPane(paneId);
  }

  getAllPanes(): Pane[] {
    return this.paneManager.getAllPanes();
  }

  getPaneRect(paneId: string): Rect | null {
    return this.layout.getPaneRect(paneId);
  }

  getAllPaneRects(): Map<string, Rect> {
    return this.layout.getAllPaneRects();
  }

  writeToPane(paneId: string, data: string): boolean {
    if (this.closed) return false;
    const success = this.paneManager.writeToPane(paneId, data);
    if (success) {
      this.lastActivity = Date.now();
    }
    return success;
  }

  writeToFocusedPane(data: string): boolean {
    const focusedPaneId = this.layout.getFocusedPane();
    if (!focusedPaneId) return false;
    return this.writeToPane(focusedPaneId, data);
  }

  getPaneAtPosition(x: number, y: number): string | null {
    return this.layout.findPaneAtPosition(x, y);
  }

  getLayout(): LayoutTree {
    return this.layout;
  }

  getPaneManager(): PaneManager {
    return this.paneManager;
  }

  close(): void {
    if (this.closed) return;

    this.closed = true;
    this._attached = false;
    this.layout.dispose();
    this.paneManager.dispose();

    this.emit('close', this.id);
    this.removeAllListeners();
  }

  isClosed(): boolean {
    return this.closed;
  }

  toJSON() {
    return {
      ...this.getState(),
      paneCount: this.paneCount,
      panes: this.paneManager.getAllPanes().map((p) => p.toJSON()),
    };
  }
}

export interface SessionManagerOptions {
  defaultSize?: Size;
  defaultShell?: string;
  defaultCwd?: string;
  scrollbackSize?: number;
}

export class SessionManager extends EventEmitter {
  private sessions: Map<string, Session> = new Map();
  private options: SessionManagerOptions;

  constructor(options: SessionManagerOptions = {}) {
    super();
    this.options = {
      defaultSize: { cols: 80, rows: 24 },
      ...options,
    };
  }

  createSession(name?: string, size?: Size, shell?: string, cwd?: string): Session {
    const id = generateSessionId();
    const session = new Session({
      id,
      name: name || `session-${this.sessions.size + 1}`,
      size: size || this.options.defaultSize!,
      shell: shell || this.options.defaultShell,
      cwd: cwd || this.options.defaultCwd,
      scrollbackSize: this.options.scrollbackSize,
    });

    session.on('attach', (sessionId: string) => {
      this.emit('session-attach', sessionId);
    });

    session.on('detach', (sessionId: string) => {
      this.emit('session-detach', sessionId);
    });

    session.on('close', (sessionId: string) => {
      this.sessions.delete(sessionId);
      this.emit('session-closed', sessionId);
    });

    session.on('pane-data', (sessionId: string, paneId: string, data: string) => {
      this.emit('pane-data', sessionId, paneId, data);
    });

    session.on('pane-buffer-change', (sessionId: string, paneId: string) => {
      this.emit('pane-buffer-change', sessionId, paneId);
    });

    this.sessions.set(id, session);
    this.emit('session-created', id);

    return session;
  }

  getSession(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  hasSession(id: string): boolean {
    return this.sessions.has(id);
  }

  getAllSessions(): Session[] {
    return Array.from(this.sessions.values());
  }

  getSessionCount(): number {
    return this.sessions.size;
  }

  listSessions(): SessionState[] {
    return this.getAllSessions().map((s) => s.getState());
  }

  attachSession(id: string): Session | null {
    const session = this.sessions.get(id);
    if (!session || session.isClosed()) return null;

    for (const s of this.sessions.values()) {
      if (s.attached && s.id !== id) {
        s.detach();
      }
    }

    session.attach();
    return session;
  }

  detachSession(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.detach();
    return true;
  }

  killSession(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    session.close();
    return true;
  }

  getAttachedSession(): Session | null {
    for (const session of this.sessions.values()) {
      if (session.attached) {
        return session;
      }
    }
    return null;
  }

  closeAll(): void {
    for (const session of this.sessions.values()) {
      session.close();
    }
    this.sessions.clear();
  }

  dispose(): void {
    this.closeAll();
    this.removeAllListeners();
  }
}
