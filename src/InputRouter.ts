import { EventEmitter } from 'events';
import { KEY_CODES, SplitDirection } from './types';

export type InputMode = 'normal' | 'prefix';

export interface KeyBinding {
  key: string;
  description: string;
  action: string;
  handler?: () => void;
}

export interface InputRouterOptions {
  prefixKey?: string;
}

export class InputRouter extends EventEmitter {
  private mode: InputMode = 'normal';
  private prefixKey: string;
  private bindings: Map<string, KeyBinding> = new Map();
  private pendingSequence: string = '';
  private lastInputTime: number = 0;
  private sequenceTimeout: number = 100;

  constructor(options: InputRouterOptions = {}) {
    super();
    this.prefixKey = options.prefixKey || KEY_CODES.CTRL_B;
    this.setupDefaultBindings();
  }

  private setupDefaultBindings(): void {
    this.bindings.set('d', {
      key: 'd',
      description: 'Detach from session',
      action: 'detach',
    });

    this.bindings.set('%', {
      key: '%',
      description: 'Split pane vertically',
      action: 'split-vertical',
    });

    this.bindings.set('"', {
      key: '"',
      description: 'Split pane horizontally',
      action: 'split-horizontal',
    });

    this.bindings.set('x', {
      key: 'x',
      description: 'Kill current pane',
      action: 'kill-pane',
    });

    this.bindings.set('o', {
      key: 'o',
      description: 'Select next pane',
      action: 'next-pane',
    });

    this.bindings.set('p', {
      key: 'p',
      description: 'Select previous pane',
      action: 'previous-pane',
    });

    this.bindings.set(';', {
      key: ';',
      description: 'Toggle last active pane',
      action: 'toggle-pane',
    });

    this.bindings.set('c', {
      key: 'c',
      description: 'Create new window',
      action: 'new-window',
    });

    this.bindings.set('&', {
      key: '&',
      description: 'Kill current window',
      action: 'kill-window',
    });

    this.bindings.set('1', { key: '1', description: 'Select window 1', action: 'select-window-1' });
    this.bindings.set('2', { key: '2', description: 'Select window 2', action: 'select-window-2' });
    this.bindings.set('3', { key: '3', description: 'Select window 3', action: 'select-window-3' });
    this.bindings.set('4', { key: '4', description: 'Select window 4', action: 'select-window-4' });
    this.bindings.set('5', { key: '5', description: 'Select window 5', action: 'select-window-5' });
    this.bindings.set('6', { key: '6', description: 'Select window 6', action: 'select-window-6' });
    this.bindings.set('7', { key: '7', description: 'Select window 7', action: 'select-window-7' });
    this.bindings.set('8', { key: '8', description: 'Select window 8', action: 'select-window-8' });
    this.bindings.set('9', { key: '9', description: 'Select window 9', action: 'select-window-9' });
    this.bindings.set('0', { key: '0', description: 'Select window 10', action: 'select-window-10' });

    this.bindings.set('l', {
      key: 'l',
      description: 'Select last window',
      action: 'last-window',
    });

    this.bindings.set('n', {
      key: 'n',
      description: 'Next window',
      action: 'next-window',
    });

    this.bindings.set('p', {
      key: 'p',
      description: 'Previous window',
      action: 'previous-window',
    });

    this.bindings.set('w', {
      key: 'w',
      description: 'List windows',
      action: 'list-windows',
    });

    this.bindings.set('s', {
      key: 's',
      description: 'List sessions',
      action: 'list-sessions',
    });

    this.bindings.set('$', {
      key: '$',
      description: 'Rename session',
      action: 'rename-session',
    });

    this.bindings.set(',', {
      key: ',',
      description: 'Rename window',
      action: 'rename-window',
    });

    this.bindings.set('?', {
      key: '?',
      description: 'List key bindings',
      action: 'list-keys',
    });

    this.bindings.set('t', {
      key: 't',
      description: 'Show clock',
      action: 'clock-mode',
    });

    this.bindings.set('z', {
      key: 'z',
      description: 'Toggle pane zoom',
      action: 'zoom-pane',
    });

    this.bindings.set('!', {
      key: '!',
      description: 'Break pane into window',
      action: 'break-pane',
    });

    this.bindings.set('{', {
      key: '{',
      description: 'Swap pane with previous',
      action: 'swap-pane-prev',
    });

    this.bindings.set('}', {
      key: '}',
      description: 'Swap pane with next',
      action: 'swap-pane-next',
    });

    this.bindings.set('Left', {
      key: 'Left',
      description: 'Select pane to the left',
      action: 'select-pane-left',
    });

    this.bindings.set('Right', {
      key: 'Right',
      description: 'Select pane to the right',
      action: 'select-pane-right',
    });

    this.bindings.set('Up', {
      key: 'Up',
      description: 'Select pane above',
      action: 'select-pane-up',
    });

    this.bindings.set('Down', {
      key: 'Down',
      description: 'Select pane below',
      action: 'select-pane-down',
    });

    this.bindings.set('M-Left', {
      key: 'M-Left',
      description: 'Resize pane left by 5',
      action: 'resize-pane-left-5',
    });

    this.bindings.set('M-Right', {
      key: 'M-Right',
      description: 'Resize pane right by 5',
      action: 'resize-pane-right-5',
    });

    this.bindings.set('M-Up', {
      key: 'M-Up',
      description: 'Resize pane up by 5',
      action: 'resize-pane-up-5',
    });

    this.bindings.set('M-Down', {
      key: 'M-Down',
      description: 'Resize pane down by 5',
      action: 'resize-pane-down-5',
    });

    this.bindings.set('C-Left', {
      key: 'C-Left',
      description: 'Resize pane left by 1',
      action: 'resize-pane-left-1',
    });

    this.bindings.set('C-Right', {
      key: 'C-Right',
      description: 'Resize pane right by 1',
      action: 'resize-pane-right-1',
    });

    this.bindings.set('C-Up', {
      key: 'C-Up',
      description: 'Resize pane up by 1',
      action: 'resize-pane-up-1',
    });

    this.bindings.set('C-Down', {
      key: 'C-Down',
      description: 'Resize pane down by 1',
      action: 'resize-pane-down-1',
    });
  }

  getMode(): InputMode {
    return this.mode;
  }

  setMode(mode: InputMode): void {
    const oldMode = this.mode;
    this.mode = mode;
    if (oldMode !== mode) {
      this.emit('mode-change', mode);
    }
  }

  getPrefixKey(): string {
    return this.prefixKey;
  }

  setPrefixKey(key: string): void {
    this.prefixKey = key;
  }

  getBindings(): KeyBinding[] {
    return Array.from(this.bindings.values());
  }

  getBinding(key: string): KeyBinding | undefined {
    return this.bindings.get(key);
  }

  addBinding(key: string, binding: KeyBinding): void {
    this.bindings.set(key, binding);
  }

  removeBinding(key: string): boolean {
    return this.bindings.delete(key);
  }

  handleInput(data: string): { handled: boolean; action?: string; passthrough?: string } {
    const now = Date.now();

    if (now - this.lastInputTime > this.sequenceTimeout) {
      this.pendingSequence = '';
    }
    this.lastInputTime = now;

    if (data === this.prefixKey) {
      this.setMode('prefix');
      return { handled: true, action: 'prefix' };
    }

    if (this.mode === 'prefix') {
      this.setMode('normal');
      const action = this.handlePrefixCommand(data);
      if (action) {
        return { handled: true, action };
      }

      if (data === this.prefixKey) {
        return { handled: false, passthrough: this.prefixKey };
      }

      return { handled: false, passthrough: data };
    }

    return { handled: false, passthrough: data };
  }

  private handlePrefixCommand(data: string): string | null {
    const parsedKey = this.parseKey(data);
    const binding = this.bindings.get(parsedKey);

    if (binding) {
      this.emit('command', binding.action, binding);
      return binding.action;
    }

    const simpleBinding = this.bindings.get(data);
    if (simpleBinding) {
      this.emit('command', simpleBinding.action, simpleBinding);
      return simpleBinding.action;
    }

    return null;
  }

  private parseKey(data: string): string {
    if (data.startsWith('\x1b[1;3')) {
      const dir = data.slice(-1);
      const dirMap: Record<string, string> = { A: 'Up', B: 'Down', C: 'Right', D: 'Left' };
      return `M-${dirMap[dir] || dir}`;
    }

    if (data.startsWith('\x1b[1;5')) {
      const dir = data.slice(-1);
      const dirMap: Record<string, string> = { A: 'Up', B: 'Down', C: 'Right', D: 'Left' };
      return `C-${dirMap[dir] || dir}`;
    }

    if (data.startsWith('\x1b[')) {
      const dir = data.slice(-1);
      const dirMap: Record<string, string> = { A: 'Up', B: 'Down', C: 'Right', D: 'Left' };
      return dirMap[dir] || data;
    }

    if (data.length === 1) {
      const code = data.charCodeAt(0);
      if (code >= 1 && code <= 26) {
        return `C-${String.fromCharCode(code + 96)}`;
      }
    }

    return data;
  }

  parseAction(action: string): {
    type: string;
    direction?: SplitDirection | 'next' | 'previous' | 'left' | 'right' | 'up' | 'down';
    amount?: number;
  } | null {
    if (action === 'split-vertical') {
      return { type: 'split', direction: 'vertical' };
    }

    if (action === 'split-horizontal') {
      return { type: 'split', direction: 'horizontal' };
    }

    if (action === 'kill-pane') {
      return { type: 'kill-pane' };
    }

    if (action === 'next-pane') {
      return { type: 'focus', direction: 'next' };
    }

    if (action === 'previous-pane') {
      return { type: 'focus', direction: 'previous' };
    }

    if (action === 'select-pane-left') {
      return { type: 'focus', direction: 'left' };
    }

    if (action === 'select-pane-right') {
      return { type: 'focus', direction: 'right' };
    }

    if (action === 'select-pane-up') {
      return { type: 'focus', direction: 'up' };
    }

    if (action === 'select-pane-down') {
      return { type: 'focus', direction: 'down' };
    }

    if (action.startsWith('resize-pane-')) {
      const match = action.match(/resize-pane-(left|right|up|down)-(\d+)/);
      if (match) {
        const directionMap: Record<string, SplitDirection> = {
          left: 'vertical',
          right: 'vertical',
          up: 'horizontal',
          down: 'horizontal',
        };
        const amountMap: Record<string, number> = {
          left: -1,
          right: 1,
          up: -1,
          down: 1,
        };
        return {
          type: 'resize',
          direction: directionMap[match[1]],
          amount: parseInt(match[2], 10) * amountMap[match[1]],
        };
      }
    }

    if (action === 'detach') {
      return { type: 'detach' };
    }

    if (action === 'zoom-pane') {
      return { type: 'zoom' };
    }

    if (action.startsWith('select-window-')) {
      const match = action.match(/select-window-(\d+)/);
      if (match) {
        return { type: 'select-window', amount: parseInt(match[1], 10) };
      }
    }

    return null;
  }

  reset(): void {
    this.mode = 'normal';
    this.pendingSequence = '';
  }

  dispose(): void {
    this.reset();
    this.bindings.clear();
    this.removeAllListeners();
  }
}
