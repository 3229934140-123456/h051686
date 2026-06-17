import * as os from 'os';
import * as pty from 'node-pty';
import { EventEmitter } from 'events';
import { Size } from './types';

export interface PtyProcessOptions {
  cols: number;
  rows: number;
  shell?: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface IPtyProcess {
  readonly id: string;
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  readonly shell: string;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  on(event: 'data', listener: (data: string) => void): this;
  on(event: 'exit', listener: (exitCode: number, signal?: number) => void): this;
  on(event: 'resize', listener: (size: Size) => void): this;
  removeAllListeners(): void;
}

let ptyCounter = 0;

function generatePtyId(): string {
  return `pty-${Date.now()}-${++ptyCounter}-${Math.random().toString(36).substr(2, 9)}`;
}

function getDefaultShell(): string {
  const platform = os.platform();
  if (platform === 'win32') {
    return process.env.COMSPEC || 'powershell.exe';
  }
  return process.env.SHELL || '/bin/bash';
}

export class PtyProcess extends EventEmitter implements IPtyProcess {
  readonly id: string;
  private _pty: pty.IPty;
  private _cols: number;
  private _rows: number;
  private _shell: string;
  private _exited: boolean = false;

  constructor(options: PtyProcessOptions) {
    super();
    this.id = generatePtyId();
    this._cols = options.cols;
    this._rows = options.rows;
    this._shell = options.shell || getDefaultShell();

    const env = {
      ...process.env,
      ...options.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    };

    this._pty = pty.spawn(this._shell, options.args || [], {
      name: 'xterm-256color',
      cols: this._cols,
      rows: this._rows,
      cwd: options.cwd || process.cwd(),
      env,
    });

    this._pty.onData((data) => {
      if (!this._exited) {
        this.emit('data', data);
      }
    });

    this._pty.onExit(({ exitCode, signal }) => {
      this._exited = true;
      this.emit('exit', exitCode, signal);
    });
  }

  get pid(): number {
    return this._pty.pid;
  }

  get cols(): number {
    return this._cols;
  }

  get rows(): number {
    return this._rows;
  }

  get shell(): string {
    return this._shell;
  }

  get exited(): boolean {
    return this._exited;
  }

  write(data: string): void {
    if (!this._exited) {
      this._pty.write(data);
    }
  }

  resize(cols: number, rows: number): void {
    if (cols <= 0 || rows <= 0) {
      return;
    }
    if (cols !== this._cols || rows !== this._rows) {
      this._cols = cols;
      this._rows = rows;
      try {
        this._pty.resize(cols, rows);
        this.emit('resize', { cols, rows });
      } catch (e) {
        // Ignore resize errors if process has exited
      }
    }
  }

  kill(signal: string = 'SIGTERM'): void {
    if (!this._exited) {
      try {
        this._pty.kill(signal);
      } catch (e) {
        // Ignore kill errors
      }
    }
  }

  removeAllListeners(event?: string | symbol): this {
    if (event) {
      super.removeAllListeners(event);
    } else {
      super.removeAllListeners();
    }
    return this;
  }
}

export class PtyManager extends EventEmitter {
  private processes: Map<string, PtyProcess> = new Map();

  constructor() {
    super();
  }

  createPty(options: PtyProcessOptions): PtyProcess {
    const pty = new PtyProcess(options);

    pty.on('exit', () => {
      this.processes.delete(pty.id);
      this.emit('pty-exit', pty.id);
    });

    this.processes.set(pty.id, pty);
    this.emit('pty-created', pty.id);

    return pty;
  }

  getPty(id: string): PtyProcess | undefined {
    return this.processes.get(id);
  }

  hasPty(id: string): boolean {
    return this.processes.has(id);
  }

  killPty(id: string, signal?: string): boolean {
    const pty = this.processes.get(id);
    if (pty) {
      pty.kill(signal);
      return true;
    }
    return false;
  }

  resizePty(id: string, cols: number, rows: number): boolean {
    const pty = this.processes.get(id);
    if (pty) {
      pty.resize(cols, rows);
      return true;
    }
    return false;
  }

  writeToPty(id: string, data: string): boolean {
    const pty = this.processes.get(id);
    if (pty && !pty.exited) {
      pty.write(data);
      return true;
    }
    return false;
  }

  getAllPtys(): PtyProcess[] {
    return Array.from(this.processes.values());
  }

  getPtyCount(): number {
    return this.processes.size;
  }

  killAll(signal?: string): void {
    for (const pty of this.processes.values()) {
      pty.kill(signal);
    }
    this.processes.clear();
  }

  dispose(): void {
    this.killAll();
    this.removeAllListeners();
  }
}
