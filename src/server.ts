import * as net from 'net';
import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { SessionManager } from './Session';
import { Size, ServerMessage, SplitDirection } from './types';

const SOCKET_PATH = path.join(process.env.TMP || process.env.TEMP || '/tmp', 'tty-mux.sock');

export interface ServerOptions {
  socketPath?: string;
  defaultSize?: Size;
  defaultShell?: string;
  scrollbackSize?: number;
}

export class MuxServer extends EventEmitter {
  private server: net.Server | null = null;
  private sessionManager: SessionManager;
  private clients: Map<string, net.Socket> = new Map();
  private socketPath: string;
  private running: boolean = false;

  constructor(options: ServerOptions = {}) {
    super();
    this.socketPath = options.socketPath || SOCKET_PATH;
    this.sessionManager = new SessionManager({
      defaultSize: options.defaultSize || { cols: 80, rows: 24 },
      defaultShell: options.defaultShell,
      scrollbackSize: options.scrollbackSize,
    });

    this.setupSessionListeners();
  }

  private setupSessionListeners(): void {
    this.sessionManager.on('session-created', (sessionId: string) => {
      this.emit('session-created', sessionId);
      this.broadcast({ type: 'new', sessionId });
    });

    this.sessionManager.on('session-closed', (sessionId: string) => {
      this.emit('session-closed', sessionId);
      this.broadcast({ type: 'kill', sessionId });
    });

    this.sessionManager.on('session-attach', (sessionId: string) => {
      this.emit('session-attach', sessionId);
    });

    this.sessionManager.on('session-detach', (sessionId: string) => {
      this.emit('session-detach', sessionId);
      this.broadcast({ type: 'detach', sessionId });
    });

    this.sessionManager.on('pane-data', (sessionId: string, paneId: string, data: string) => {
      this.broadcastToSessionClients(sessionId, {
        type: 'data',
        sessionId,
        paneId,
        data,
      });
    });

    this.sessionManager.on('pane-buffer-change', (sessionId: string, paneId: string) => {
      this.broadcastToSessionClients(sessionId, {
        type: 'data',
        sessionId,
        paneId,
        data: '',
      });
    });
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      try {
        if (fs.existsSync(this.socketPath)) {
          fs.unlinkSync(this.socketPath);
        }
      } catch (e) {
        // Ignore
      }

      this.server = net.createServer((socket) => this.handleConnection(socket));

      this.server.on('error', (err) => {
        reject(err);
      });

      this.server.listen(this.socketPath, () => {
        this.running = true;
        this.emit('started', this.socketPath);
        resolve();
      });
    });
  }

  stop(): void {
    if (!this.running) return;

    this.running = false;

    for (const [, socket] of this.clients) {
      socket.destroy();
    }
    this.clients.clear();

    this.sessionManager.dispose();

    if (this.server) {
      this.server.close();
      this.server = null;
    }

    try {
      if (fs.existsSync(this.socketPath)) {
        fs.unlinkSync(this.socketPath);
      }
    } catch (e) {
      // Ignore
    }

    this.emit('stopped');
  }

  isRunning(): boolean {
    return this.running;
  }

  getSessionManager(): SessionManager {
    return this.sessionManager;
  }

  getSocketPath(): string {
    return this.socketPath;
  }

  private handleConnection(socket: net.Socket): void {
    const clientId = `client-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    this.clients.set(clientId, socket);

    let buffer = '';
    let attachedSessionId: string | null = null;

    socket.on('data', (data) => {
      buffer += data.toString();

      let messages: ServerMessage[] = [];
      let parseResult;
      while ((parseResult = this.parseMessage(buffer)) !== null) {
        messages.push(parseResult.message);
        buffer = parseResult.remaining;
      }

      for (const msg of messages) {
        this.handleMessage(clientId, socket, msg, (sessionId) => {
          attachedSessionId = sessionId;
        });
      }
    });

    socket.on('close', () => {
      if (attachedSessionId) {
        this.sessionManager.detachSession(attachedSessionId);
      }
      this.clients.delete(clientId);
    });

    socket.on('error', (err) => {
      console.error('Client error:', err);
    });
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

  private handleMessage(
    clientId: string,
    socket: net.Socket,
    msg: ServerMessage,
    setAttached: (sessionId: string | null) => void
  ): void {
    switch (msg.type) {
      case 'new': {
        const size = msg.size || { cols: 80, rows: 24 };
        const session = this.sessionManager.createSession(undefined, size);
        this.sessionManager.attachSession(session.id);
        setAttached(session.id);
        this.sendMessage(socket, {
          type: 'attach',
          sessionId: session.id,
          sessions: this.sessionManager.listSessions(),
        });
        break;
      }

      case 'attach': {
        if (!msg.sessionId) {
          const sessions = this.sessionManager.listSessions();
          if (sessions.length > 0) {
            const session = this.sessionManager.attachSession(sessions[0].id);
            if (session) {
              setAttached(session.id);
              this.sendMessage(socket, {
                type: 'attach',
                sessionId: session.id,
                sessions: this.sessionManager.listSessions(),
              });
            }
          } else {
            this.sendMessage(socket, { type: 'error', error: 'No sessions available' });
          }
        } else {
          const session = this.sessionManager.attachSession(msg.sessionId);
          if (session) {
            setAttached(session.id);
            this.sendMessage(socket, {
              type: 'attach',
              sessionId: session.id,
              sessions: this.sessionManager.listSessions(),
            });
          } else {
            this.sendMessage(socket, { type: 'error', error: 'Session not found' });
          }
        }
        break;
      }

      case 'detach': {
        if (msg.sessionId) {
          this.sessionManager.detachSession(msg.sessionId);
          setAttached(null);
        }
        break;
      }

      case 'list': {
        this.sendMessage(socket, {
          type: 'list',
          sessions: this.sessionManager.listSessions(),
        });
        break;
      }

      case 'kill': {
        if (msg.sessionId) {
          this.sessionManager.killSession(msg.sessionId);
        }
        break;
      }

      case 'resize': {
        if (msg.sessionId && msg.size) {
          const session = this.sessionManager.getSession(msg.sessionId);
          if (session) {
            session.resize(msg.size.cols, msg.size.rows);
          }
        }
        break;
      }

      case 'input': {
        if (msg.sessionId && msg.data !== undefined) {
          const session = this.sessionManager.getSession(msg.sessionId);
          if (session && session.attached) {
            this.handleSessionInput(session, msg.data);
          }
        }
        break;
      }

      case 'data': {
        if (msg.sessionId && msg.data !== undefined) {
          const session = this.sessionManager.getSession(msg.sessionId);
          if (session && session.attached) {
            session.writeToFocusedPane(msg.data);
          }
        }
        break;
      }
    }
  }

  private handleSessionInput(session: any, data: string): void {
    const prefix = '\x02';

    if (data === prefix) {
      session._prefixMode = true;
      return;
    }

    if (session._prefixMode) {
      session._prefixMode = false;

      if (data === 'd') {
        session.detach();
        return;
      }

      if (data === '%') {
        session.splitVertical();
        return;
      }

      if (data === '"') {
        session.splitHorizontal();
        return;
      }

      if (data === 'x') {
        const focused = session.getFocusedPane();
        if (focused) {
          session.closePane(focused);
        }
        return;
      }

      if (data === 'o') {
        session.focusNextPane();
        return;
      }

      if (data === 'p') {
        session.focusPreviousPane();
        return;
      }

      if (data === prefix) {
        session.writeToFocusedPane(prefix);
        return;
      }

      if (data.startsWith('\x1b[')) {
        const dir = data.slice(-1);
        const dirMap: Record<string, { type: string; direction: SplitDirection; amount: number }> = {
          A: { type: 'resize', direction: 'horizontal', amount: -1 },
          B: { type: 'resize', direction: 'horizontal', amount: 1 },
          C: { type: 'resize', direction: 'vertical', amount: 1 },
          D: { type: 'resize', direction: 'vertical', amount: -1 },
        };
        const action = dirMap[dir];
        if (action) {
          const focused = session.getFocusedPane();
          if (focused) {
            session.resizePane(focused, action.amount * 5, action.direction);
          }
          return;
        }
      }

      if (data.length === 1) {
        const code = data.charCodeAt(0);
        if (code >= 28 && code <= 31) {
          const dirMap: Record<number, { type: string; direction: SplitDirection; amount: number }> = {
            28: { type: 'resize', direction: 'vertical', amount: -5 },
            29: { type: 'resize', direction: 'horizontal', amount: 5 },
            30: { type: 'resize', direction: 'horizontal', amount: -5 },
            31: { type: 'resize', direction: 'vertical', amount: 5 },
          };
          const action = dirMap[code];
          if (action) {
            const focused = session.getFocusedPane();
            if (focused) {
              session.resizePane(focused, action.amount, action.direction);
            }
            return;
          }
        }
      }

      return;
    }

    session.writeToFocusedPane(data);
  }

  private sendMessage(socket: net.Socket, message: ServerMessage): void {
    if (socket.writable) {
      socket.write(JSON.stringify(message) + '\n');
    }
  }

  private broadcast(message: ServerMessage): void {
    const data = JSON.stringify(message) + '\n';
    for (const [, socket] of this.clients) {
      if (socket.writable) {
        socket.write(data);
      }
    }
  }

  private broadcastToSessionClients(sessionId: string, message: ServerMessage): void {
    const data = JSON.stringify(message) + '\n';
    for (const [, socket] of this.clients) {
      if (socket.writable) {
        socket.write(data);
      }
    }
  }
}

if (require.main === module) {
  const server = new MuxServer();

  process.on('SIGINT', () => {
    console.log('\nShutting down...');
    server.stop();
    process.exit(0);
  });

  process.on('SIGTERM', () => {
    server.stop();
    process.exit(0);
  });

  server.start().then(() => {
    console.log(`TTY-Mux server started on ${server.getSocketPath()}`);
  }).catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
