import * as net from 'net';
import * as path from 'path';
import { EventEmitter } from 'events';
import { Renderer } from './Renderer';
import { InputRouter } from './InputRouter';
import { ServerMessage, Size, SessionState } from './types';

const SOCKET_PATH = path.join(process.env.TMP || process.env.TEMP || '/tmp', 'tty-mux.sock');

export interface ClientOptions {
  socketPath?: string;
  sessionId?: string;
  createNew?: boolean;
  size?: Size;
}

export class MuxClient extends EventEmitter {
  private socket: net.Socket | null = null;
  private renderer: Renderer;
  private inputRouter: InputRouter;
  private socketPath: string;
  private sessionId: string | null = null;
  private sessionState: SessionState | null = null;
  private connected: boolean = false;
  private buffer: string = '';
  private size: Size;

  constructor(options: ClientOptions = {}) {
    super();
    this.socketPath = options.socketPath || SOCKET_PATH;
    this.size = options.size || { cols: 80, rows: 24 };

    this.renderer = new Renderer({
      showBorders: true,
      renderFocusIndicator: true,
    });

    this.inputRouter = new InputRouter();

    this.renderer.on('needs-render', () => {
      this.flushRender();
    });

    this.inputRouter.on('command', (action: string) => {
      this.handleCommand(action);
    });
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = net.connect(this.socketPath);

      this.socket.on('connect', () => {
        this.connected = true;
        this.emit('connected');
        resolve();
      });

      this.socket.on('data', (data) => {
        this.handleData(data.toString());
      });

      this.socket.on('close', () => {
        this.connected = false;
        this.emit('disconnected');
      });

      this.socket.on('error', (err) => {
        this.emit('error', err);
        reject(err);
      });
    });
  }

  disconnect(): void {
    if (this.socket) {
      if (this.sessionId) {
        this.sendMessage({ type: 'detach', sessionId: this.sessionId });
      }
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  getRenderer(): Renderer {
    return this.renderer;
  }

  getInputRouter(): InputRouter {
    return this.inputRouter;
  }

  attach(sessionId?: string): void {
    this.sendMessage({
      type: 'attach',
      sessionId,
    });
  }

  createNewSession(size?: Size): void {
    this.sendMessage({
      type: 'new',
      size: size || this.size,
    });
  }

  listSessions(): void {
    this.sendMessage({ type: 'list' });
  }

  killSession(sessionId: string): void {
    this.sendMessage({ type: 'kill', sessionId });
  }

  setSize(cols: number, rows: number): void {
    this.size = { cols, rows };
    this.renderer.setSize(cols, rows);

    if (this.sessionId && this.connected) {
      this.sendMessage({
        type: 'resize',
        sessionId: this.sessionId,
        size: { cols, rows },
      });
    }
  }

  sendInput(data: string): void {
    const result = this.inputRouter.handleInput(data);

    if (result.handled && result.action === 'prefix') {
      return;
    }

    if (result.handled && result.action) {
      this.handleCommand(result.action);
      return;
    }

    if (result.passthrough && this.sessionId) {
      this.sendMessage({
        type: 'input',
        sessionId: this.sessionId,
        data: result.passthrough,
      });
    }
  }

  private handleCommand(action: string): void {
    if (action === 'detach' && this.sessionId) {
      this.sendMessage({ type: 'detach', sessionId: this.sessionId });
      this.emit('detached');
      return;
    }

    const parsed = this.inputRouter.parseAction(action);
    if (!parsed || !this.sessionId) return;

    if (parsed.type === 'split' && parsed.direction) {
      this.sendMessage({
        type: 'input',
        sessionId: this.sessionId,
        data: '\x02' + (parsed.direction === 'vertical' ? '%' : '"'),
      });
    } else if (parsed.type === 'kill-pane') {
      this.sendMessage({
        type: 'input',
        sessionId: this.sessionId,
        data: '\x02x',
      });
    } else if (parsed.type === 'focus') {
      if (parsed.direction === 'next') {
        this.sendMessage({
          type: 'input',
          sessionId: this.sessionId,
          data: '\x02o',
        });
      } else if (parsed.direction === 'previous') {
        this.sendMessage({
          type: 'input',
          sessionId: this.sessionId,
          data: '\x02p',
        });
      }
    } else if (parsed.type === 'resize' && parsed.direction && parsed.amount) {
      const dirKey = parsed.direction === 'vertical'
        ? (parsed.amount > 0 ? '\x1b[C' : '\x1b[D')
        : (parsed.amount > 0 ? '\x1b[B' : '\x1b[A');
      this.sendMessage({
        type: 'input',
        sessionId: this.sessionId,
        data: '\x02' + dirKey,
      });
    }
  }

  private handleData(data: string): void {
    this.buffer += data;

    let parseResult;
    while ((parseResult = this.parseMessage(this.buffer)) !== null) {
      this.handleMessage(parseResult.message);
      this.buffer = parseResult.remaining;
    }
  }

  private parseMessage(buffer: string): { message: ServerMessage; remaining: string } | null {
    const separatorIndex = buffer.indexOf('\n');
    if (separatorIndex === -1) return null;

    const jsonStr = buffer.substring(0, separatorIndex);
    const remaining = buffer.substring(separatorIndex + 1);

    try {
      const message = JSON.parse(jsonStr) as ServerMessage;
      return { message, remaining };
    } catch (e) {
      return { message: { type: 'data', data: jsonStr + '\n' }, remaining };
    }
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'attach':
        this.sessionId = msg.sessionId || null;
        this.emit('attached', this.sessionId);
        this.renderer.requestFullRepaint();
        break;

      case 'detach':
        if (msg.sessionId === this.sessionId) {
          this.sessionId = null;
          this.renderer.setSession(null);
          this.emit('detached');
        }
        break;

      case 'list':
        this.emit('sessions', msg.sessions || []);
        break;

      case 'data':
        if (msg.data && msg.sessionId === this.sessionId) {
          this.renderer.markDirty();
        }
        break;

      case 'new':
        this.emit('session-created', msg.sessionId);
        break;

      case 'kill':
        if (msg.sessionId === this.sessionId) {
          this.sessionId = null;
          this.renderer.setSession(null);
          this.emit('session-killed', msg.sessionId);
        }
        break;

      case 'error':
        this.emit('error', new Error(msg.error));
        break;
    }
  }

  private sendMessage(message: ServerMessage): void {
    if (this.socket && this.socket.writable) {
      this.socket.write(JSON.stringify(message) + '\n');
    }
  }

  private flushRender(): void {
    const output = this.renderer.render();
    if (output) {
      process.stdout.write(output);
    }
  }

  render(): string {
    return this.renderer.render();
  }

  dispose(): void {
    this.disconnect();
    this.renderer.dispose();
    this.inputRouter.dispose();
    this.removeAllListeners();
  }
}

export function startInteractiveClient(options: ClientOptions = {}): Promise<MuxClient> {
  return new Promise((resolve, reject) => {
    const client = new MuxClient(options);

    const handleResize = () => {
      const cols = process.stdout.columns || 80;
      const rows = process.stdout.rows || 24;
      client.setSize(cols, rows);
    };

    process.on('SIGWINCH', handleResize);

    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdin.on('data', (data: Buffer) => {
      const str = data.toString();
      if (str === '\x03') {
        client.sendInput(str);
        return;
      }
      client.sendInput(str);
    });

    process.stdin.on('error', (err) => {
      console.error('Input error:', err);
    });

    client.on('connected', () => {
      handleResize();

      if (options.createNew) {
        client.createNewSession(client['size']);
      } else if (options.sessionId) {
        client.attach(options.sessionId);
      } else {
        client.attach();
      }
    });

    client.on('attached', (sessionId: string) => {
      process.stdout.write('\x1b[?1049h');
      process.stdout.write('\x1b[2J');
      process.stdout.write('\x1b[H');
      resolve(client);
    });

    client.on('detached', () => {
      cleanup();
      process.stdout.write('\x1b[?1049l');
      process.stdout.write('\x1b[2J');
      process.stdout.write('\x1b[H');
      console.log('Detached from session');
      process.exit(0);
    });

    client.on('sessions', (sessions: SessionState[]) => {
      console.log('Available sessions:');
      for (const s of sessions) {
        console.log(`  ${s.id}: ${s.name} (${s.size.cols}x${s.size.rows}) ${s.attached ? '(attached)' : ''}`);
      }
    });

    client.on('error', (err: Error) => {
      console.error('Client error:', err.message);
      cleanup();
      process.exit(1);
    });

    client.on('disconnected', () => {
      cleanup();
      console.log('Disconnected from server');
      process.exit(0);
    });

    const cleanup = () => {
      process.removeListener('SIGWINCH', handleResize);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      client.dispose();
    };

    client.connect().catch((err) => {
      cleanup();
      reject(err);
    });
  });
}

if (require.main === module) {
  const options: ClientOptions = {};

  const args = process.argv.slice(2);
  if (args.includes('-new') || args.includes('new')) {
    options.createNew = true;
  }

  const sessionIndex = args.findIndex((a) => a === '-session' || a === 'attach');
  if (sessionIndex !== -1 && args[sessionIndex + 1]) {
    options.sessionId = args[sessionIndex + 1];
  }

  startInteractiveClient(options).catch((err) => {
    console.error('Failed to start client:', err.message);
    process.exit(1);
  });
}
