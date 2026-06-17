#!/usr/bin/env node

import * as yargs from 'yargs';
import * as path from 'path';
import * as fs from 'fs';
import { spawn, fork } from 'child_process';
import { startInteractiveClient } from './client';

const SERVER_SCRIPT = path.join(__dirname, 'server.js');
const SOCKET_PATH = path.join(process.env.TMP || process.env.TEMP || '/tmp', 'tty-mux.sock');

function isServerRunning(): boolean {
  try {
    return fs.existsSync(SOCKET_PATH);
  } catch (e) {
    return false;
  }
}

function startServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = fork(SERVER_SCRIPT, [], {
      stdio: 'ignore',
      detached: true,
    });

    server.unref();

    setTimeout(() => {
      if (isServerRunning()) {
        resolve();
      } else {
        reject(new Error('Failed to start server'));
      }
    }, 500);
  });
}

async function ensureServerRunning(): Promise<void> {
  if (!isServerRunning()) {
    console.log('Starting TTY-Mux server...');
    await startServer();
    console.log('Server started.');
  }
}

yargs
  .command(
    'new [name]',
    'Create a new session',
    (y) => {
      y.positional('name', {
        describe: 'Session name',
        type: 'string',
      });
    },
    async (argv) => {
      await ensureServerRunning();
      await startInteractiveClient({ createNew: true });
    }
  )
  .command(
    'attach [session]',
    'Attach to an existing session',
    (y) => {
      y.positional('session', {
        describe: 'Session ID or name',
        type: 'string',
      });
    },
    async (argv) => {
      await ensureServerRunning();
      const options: any = {};
      if (argv.session) {
        options.sessionId = argv.session as string;
      }
      await startInteractiveClient(options);
    }
  )
  .command(
    'ls',
    'List all sessions',
    () => {},
    async (argv) => {
      await ensureServerRunning();
      const client = await startInteractiveClient({});
      client.listSessions();
      setTimeout(() => {
        client.disconnect();
        process.exit(0);
      }, 1000);
    }
  )
  .command(
    'kill <session>',
    'Kill a session',
    (y) => {
      y.positional('session', {
        describe: 'Session ID',
        type: 'string',
        demandOption: true,
      });
    },
    async (argv) => {
      await ensureServerRunning();
      const client = await startInteractiveClient({});
      client.killSession(argv.session as string);
      console.log(`Killed session ${argv.session}`);
      setTimeout(() => {
        client.disconnect();
        process.exit(0);
      }, 500);
    }
  )
  .command(
    'start-server',
    'Start the server in foreground',
    () => {},
    async (argv) => {
      require('./server');
    }
  )
  .command(
    'stop-server',
    'Stop the server',
    () => {},
    async (argv) => {
      if (isServerRunning()) {
        try {
          fs.unlinkSync(SOCKET_PATH);
          console.log('Server stopped.');
        } catch (e) {
          console.error('Failed to stop server:', e);
          process.exit(1);
        }
      } else {
        console.log('Server is not running.');
      }
    }
  )
  .command(
    '$0',
    'Default command - attach to existing session or create new',
    () => {},
    async (argv) => {
      await ensureServerRunning();
      await startInteractiveClient({});
    }
  )
  .help()
  .alias('help', 'h')
  .version('1.0.0')
  .alias('version', 'v')
  .epilog(
    `
Key bindings (prefix: Ctrl+B):
  d           Detach from session
  %           Split pane vertically
  "           Split pane horizontally
  x           Kill current pane
  o           Select next pane
  p           Select previous pane
  Up/Down/Left/Right  Resize pane (Ctrl+Arrow for 1 cell, Alt+Arrow for 5 cells)
  Ctrl+B      Send Ctrl+B to pane
  ?           List all key bindings

Examples:
  tty-mux new                  Create new session
  tty-mux attach <session-id>  Attach to session
  tty-mux ls                   List sessions
  tty-mux kill <session-id>    Kill session
`
  )
  .parse();
