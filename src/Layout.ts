import { EventEmitter } from 'events';
import { Rect, Size, SplitDirection } from './types';

export interface LayoutNodeOptions {
  id: string;
}

export abstract class LayoutNode extends EventEmitter {
  readonly id: string;
  parent: SplitContainer | null = null;
  rect: Rect = { x: 0, y: 0, cols: 0, rows: 0 };
  abstract readonly isContainer: boolean;
  abstract readonly children: LayoutNode[];

  constructor(options: LayoutNodeOptions) {
    super();
    this.id = options.id;
  }

  setParent(parent: SplitContainer | null): void {
    this.parent = parent;
  }

  abstract calculateLayout(rect: Rect): void;
  abstract getAllPanes(): PaneLayout[];
  abstract findPaneById(id: string): PaneLayout | null;
  abstract getSibling(pane: PaneLayout): LayoutNode | null;
  abstract clone(): LayoutNode;
  abstract dispose(): void;
}

export interface PaneLayoutOptions extends LayoutNodeOptions {
  paneId: string;
}

export class PaneLayout extends LayoutNode {
  readonly isContainer = false;
  readonly paneId: string;
  readonly children: LayoutNode[] = [];

  constructor(options: PaneLayoutOptions) {
    super(options);
    this.paneId = options.paneId;
  }

  calculateLayout(rect: Rect): void {
    const oldRect = { ...this.rect };
    this.rect = rect;

    if (oldRect.cols !== rect.cols || oldRect.rows !== rect.rows) {
      this.emit('resize', rect);
    }
  }

  getAllPanes(): PaneLayout[] {
    return [this];
  }

  findPaneById(id: string): PaneLayout | null {
    return this.id === id || this.paneId === id ? this : null;
  }

  getSibling(pane: PaneLayout): LayoutNode | null {
    if (!this.parent) return null;
    return this.parent.getSiblingOf(this);
  }

  clone(): PaneLayout {
    return new PaneLayout({ id: this.id, paneId: this.paneId });
  }

  dispose(): void {
    this.removeAllListeners();
  }
}

export interface SplitContainerOptions extends LayoutNodeOptions {
  direction: SplitDirection;
  children: LayoutNode[];
  sizes?: number[];
}

export class SplitContainer extends LayoutNode {
  readonly isContainer = true;
  direction: SplitDirection;
  children: LayoutNode[];
  private sizes: number[];

  constructor(options: SplitContainerOptions) {
    super(options);
    this.direction = options.direction;
    this.children = options.children;
    this.sizes = options.sizes || this.children.map(() => 1);

    for (const child of this.children) {
      child.setParent(this);
    }

    this.normalizeSizes();
  }

  private normalizeSizes(): void {
    const total = this.sizes.reduce((a, b) => a + b, 0);
    if (total > 0) {
      this.sizes = this.sizes.map((s) => s / total);
    } else {
      this.sizes = this.children.map(() => 1 / this.children.length);
    }
  }

  addChild(child: LayoutNode, size: number = 1, index?: number): void {
    if (index === undefined) {
      this.children.push(child);
      this.sizes.push(size);
    } else {
      this.children.splice(index, 0, child);
      this.sizes.splice(index, 0, size);
    }
    child.setParent(this);
    this.normalizeSizes();
    if (this.rect.cols > 0 && this.rect.rows > 0) {
      this.calculateLayout(this.rect);
    }
  }

  removeChild(child: LayoutNode): boolean {
    const index = this.children.indexOf(child);
    if (index === -1) return false;

    this.children.splice(index, 1);
    this.sizes.splice(index, 1);
    child.setParent(null);

    if (this.children.length === 0) {
      return true;
    }

    this.normalizeSizes();
    if (this.rect.cols > 0 && this.rect.rows > 0) {
      this.calculateLayout(this.rect);
    }
    return true;
  }

  replaceChild(oldChild: LayoutNode, newChild: LayoutNode): boolean {
    const index = this.children.indexOf(oldChild);
    if (index === -1) return false;

    this.children[index] = newChild;
    oldChild.setParent(null);
    newChild.setParent(this);

    if (this.rect.cols > 0 && this.rect.rows > 0) {
      this.calculateLayout(this.rect);
    }
    return true;
  }

  getSiblingOf(node: LayoutNode): LayoutNode | null {
    const index = this.children.indexOf(node);
    if (index === -1 || this.children.length < 2) return null;
    return this.children[(index + 1) % this.children.length];
  }

  getChildSize(index: number): number {
    return this.sizes[index] || 0;
  }

  setChildSize(index: number, size: number): void {
    if (index < 0 || index >= this.sizes.length) return;
    this.sizes[index] = Math.max(0.1, size);
    this.normalizeSizes();
    if (this.rect.cols > 0 && this.rect.rows > 0) {
      this.calculateLayout(this.rect);
    }
  }

  resizeChild(child: LayoutNode, delta: number): void {
    const index = this.children.indexOf(child);
    if (index === -1 || this.children.length < 2) return;

    const isHorizontal = this.direction === 'horizontal';
    const totalSize = isHorizontal ? this.rect.cols : this.rect.rows;
    const deltaRatio = delta / totalSize;

    const nextIndex = (index + 1) % this.children.length;
    this.sizes[index] = Math.max(0.1, this.sizes[index] + deltaRatio);
    this.sizes[nextIndex] = Math.max(0.1, this.sizes[nextIndex] - deltaRatio);

    this.normalizeSizes();
    if (this.rect.cols > 0 && this.rect.rows > 0) {
      this.calculateLayout(this.rect);
    }
  }

  calculateLayout(rect: Rect): void {
    this.rect = rect;

    if (this.children.length === 0) return;

    const isHorizontal = this.direction === 'horizontal';
    const totalSize = isHorizontal ? rect.cols : rect.rows;
    const borderCount = this.children.length - 1;
    const availableSize = totalSize - borderCount;

    if (availableSize <= 0) {
      for (const child of this.children) {
        child.calculateLayout({ x: rect.x, y: rect.y, cols: 0, rows: 0 });
      }
      return;
    }

    let currentPos = isHorizontal ? rect.x : rect.y;
    let remainingSize = availableSize;
    let remainingRatio = 1;

    for (let i = 0; i < this.children.length; i++) {
      const child = this.children[i];
      const ratio = this.sizes[i] / remainingRatio;
      const childSize = Math.max(1, Math.round(remainingSize * ratio));

      const childRect: Rect = {
        x: isHorizontal ? currentPos : rect.x,
        y: isHorizontal ? rect.y : currentPos,
        cols: isHorizontal ? childSize : rect.cols,
        rows: isHorizontal ? rect.rows : childSize,
      };

      child.calculateLayout(childRect);

      currentPos += childSize + 1;
      remainingSize -= childSize + 1;
      remainingRatio -= this.sizes[i];
    }
  }

  getAllPanes(): PaneLayout[] {
    const panes: PaneLayout[] = [];
    for (const child of this.children) {
      panes.push(...child.getAllPanes());
    }
    return panes;
  }

  findPaneById(id: string): PaneLayout | null {
    for (const child of this.children) {
      const found = child.findPaneById(id);
      if (found) return found;
    }
    return null;
  }

  getSibling(pane: PaneLayout): LayoutNode | null {
    for (const child of this.children) {
      if (child instanceof PaneLayout && child.paneId === pane.paneId) {
        return this.getSiblingOf(child);
      }
      if (child instanceof SplitContainer) {
        const sibling = child.getSibling(pane);
        if (sibling) return sibling;
      }
    }
    return null;
  }

  clone(): SplitContainer {
    return new SplitContainer({
      id: this.id,
      direction: this.direction,
      children: this.children.map((c) => c.clone()),
      sizes: [...this.sizes],
    });
  }

  dispose(): void {
    for (const child of this.children) {
      child.dispose();
    }
    this.children = [];
    this.removeAllListeners();
  }
}

export interface LayoutTreeOptions {
  cols: number;
  rows: number;
  root?: LayoutNode;
}

export class LayoutTree extends EventEmitter {
  root: LayoutNode;
  private size: Size;
  private focusedPaneId: string | null = null;

  constructor(options: LayoutTreeOptions) {
    super();
    this.size = { cols: options.cols, rows: options.rows };
    this.root = options.root || this.createDefaultRoot();
    this.root.calculateLayout({ x: 0, y: 0, cols: options.cols, rows: options.rows });
  }

  private createDefaultRoot(): PaneLayout {
    return new PaneLayout({ id: 'pane-default', paneId: 'pane-default' });
  }

  getSize(): Size {
    return { ...this.size };
  }

  resize(cols: number, rows: number): void {
    if (cols === this.size.cols && rows === this.size.rows) return;
    this.size = { cols, rows };
    this.root.calculateLayout({ x: 0, y: 0, cols, rows });
    this.emit('resize', this.size);
  }

  getPaneRect(paneId: string): Rect | null {
    const pane = this.root.findPaneById(paneId);
    return pane ? { ...pane.rect } : null;
  }

  getAllPaneRects(): Map<string, Rect> {
    const map = new Map<string, Rect>();
    for (const pane of this.root.getAllPanes()) {
      map.set(pane.paneId, { ...pane.rect });
    }
    return map;
  }

  getAllPanes(): PaneLayout[] {
    return this.root.getAllPanes();
  }

  getPaneCount(): number {
    return this.getAllPanes().length;
  }

  setFocusedPane(paneId: string | null): void {
    this.focusedPaneId = paneId;
    this.emit('focus-change', paneId);
  }

  getFocusedPane(): string | null {
    return this.focusedPaneId;
  }

  splitPane(paneId: string, direction: SplitDirection, newPaneId: string, ratio: number = 0.5): boolean {
    const pane = this.root.findPaneById(paneId);
    if (!pane) return false;

    const container = pane.parent;
    const newPane = new PaneLayout({ id: `layout-${newPaneId}`, paneId: newPaneId });

    if (container) {
      if (container.direction === direction) {
        const index = container.children.indexOf(pane);
        container.addChild(newPane, ratio, index + 1);
      } else {
        const splitContainer = new SplitContainer({
          id: `split-${Date.now()}`,
          direction,
          children: [pane.clone(), newPane],
          sizes: [ratio, 1 - ratio],
        });
        container.replaceChild(pane, splitContainer);
      }
    } else {
      this.root = new SplitContainer({
        id: `split-${Date.now()}`,
        direction,
        children: [pane, newPane],
        sizes: [ratio, 1 - ratio],
      });
      pane.setParent(this.root as SplitContainer);
      newPane.setParent(this.root as SplitContainer);
      this.root.calculateLayout({ x: 0, y: 0, cols: this.size.cols, rows: this.size.rows });
    }

    this.emit('pane-added', newPaneId);
    return true;
  }

  removePane(paneId: string): boolean {
    const pane = this.root.findPaneById(paneId);
    if (!pane) return false;

    const panes = this.getAllPanes();
    if (panes.length <= 1) return false;

    const container = pane.parent;
    if (container) {
      container.removeChild(pane);

      if (container.children.length === 1) {
        const remainingChild = container.children[0];
        if (container === this.root) {
          this.root = remainingChild;
          remainingChild.setParent(null);
        } else {
          const grandParent = container.parent;
          if (grandParent) {
            grandParent.replaceChild(container, remainingChild);
          }
        }
        container.dispose();
      }
    }

    pane.dispose();
    this.emit('pane-removed', paneId);

    if (this.focusedPaneId === paneId) {
      const remainingPanes = this.getAllPanes();
      this.focusedPaneId = remainingPanes.length > 0 ? remainingPanes[0].paneId : null;
      this.emit('focus-change', this.focusedPaneId);
    }

    return true;
  }

  resizePane(paneId: string, delta: number, direction: SplitDirection): boolean {
    const pane = this.root.findPaneById(paneId);
    if (!pane || !pane.parent) return false;

    let container: SplitContainer | null = pane.parent;
    while (container && container.direction !== direction) {
      container = container.parent;
    }

    if (!container) return false;

    container.resizeChild(pane, delta);
    return true;
  }

  getNextPane(currentPaneId: string): string | null {
    const panes = this.getAllPanes();
    const index = panes.findIndex((p) => p.paneId === currentPaneId);
    if (index === -1) return null;
    return panes[(index + 1) % panes.length].paneId;
  }

  getPreviousPane(currentPaneId: string): string | null {
    const panes = this.getAllPanes();
    const index = panes.findIndex((p) => p.paneId === currentPaneId);
    if (index === -1) return null;
    return panes[(index - 1 + panes.length) % panes.length].paneId;
  }

  findPaneAtPosition(x: number, y: number): string | null {
    const panes = this.getAllPanes();
    for (const pane of panes) {
      const r = pane.rect;
      if (x >= r.x && x < r.x + r.cols && y >= r.y && y < r.y + r.rows) {
        return pane.paneId;
      }
    }
    return null;
  }

  dispose(): void {
    this.root.dispose();
    this.removeAllListeners();
  }
}

export function createBorderRender(layout: LayoutTree, renderBorder: boolean = true): string[][] {
  const size = layout.getSize();
  const buffer: string[][] = [];

  for (let y = 0; y < size.rows; y++) {
    buffer[y] = new Array(size.cols).fill(' ');
  }

  if (!renderBorder) return buffer;

  const panes = layout.getAllPanes();
  const paneRects = panes.map((p) => ({ id: p.paneId, rect: p.rect }));

  for (const { rect } of paneRects) {
    if (rect.cols < 2 || rect.rows < 2) continue;

    for (let x = rect.x; x < rect.x + rect.cols; x++) {
      if (rect.y > 0) {
        const above = paneRects.find(
          (p) => x >= p.rect.x && x < p.rect.x + p.rect.cols && p.rect.y + p.rect.rows === rect.y
        );
        if (!above) buffer[rect.y][x] = '─';
      }
      if (rect.y + rect.rows <= size.rows - 1) {
        const below = paneRects.find(
          (p) => x >= p.rect.x && x < p.rect.x + p.rect.cols && p.rect.y === rect.y + rect.rows
        );
        if (!below) buffer[rect.y + rect.rows - 1][x] = '─';
      }
    }

    for (let y = rect.y; y < rect.y + rect.rows; y++) {
      if (rect.x > 0) {
        const left = paneRects.find(
          (p) => y >= p.rect.y && y < p.rect.y + p.rect.rows && p.rect.x + p.rect.cols === rect.x
        );
        if (!left) buffer[y][rect.x] = '│';
      }
      if (rect.x + rect.cols <= size.cols - 1) {
        const right = paneRects.find(
          (p) => y >= p.rect.y && y < p.rect.y + p.rect.rows && p.rect.x === rect.x + rect.cols
        );
        if (!right) buffer[y][rect.x + rect.cols - 1] = '│';
      }
    }

    for (const { rect: r2 } of paneRects) {
      if (rect.x === r2.x + r2.cols && rect.y === r2.y + r2.rows) {
        buffer[rect.y][rect.x] = '┘';
      }
      if (rect.x + rect.cols === r2.x && rect.y === r2.y + r2.rows) {
        buffer[rect.y][rect.x + rect.cols - 1] = '└';
      }
      if (rect.x === r2.x + r2.cols && rect.y + rect.rows === r2.y) {
        buffer[rect.y + rect.rows - 1][rect.x] = '┐';
      }
      if (rect.x + rect.cols === r2.x && rect.y + rect.rows === r2.y) {
        buffer[rect.y + rect.rows - 1][rect.x + rect.cols - 1] = '┌';
      }
    }

    if (rect.x > 0 && rect.y > 0) {
      buffer[rect.y][rect.x] = '┌';
    }
    if (rect.x + rect.cols <= size.cols && rect.y > 0) {
      buffer[rect.y][rect.x + rect.cols - 1] = '┐';
    }
    if (rect.x > 0 && rect.y + rect.rows <= size.rows) {
      buffer[rect.y + rect.rows - 1][rect.x] = '└';
    }
    if (rect.x + rect.cols <= size.cols && rect.y + rect.rows <= size.rows) {
      buffer[rect.y + rect.rows - 1][rect.x + rect.cols - 1] = '┘';
    }
  }

  return buffer;
}
