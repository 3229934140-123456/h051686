export * from './types';
export * from './PtyManager';
export * from './ScreenBuffer';
export * from './Layout';
export * from './Pane';
export * from './Session';
export * from './InputRouter';
export * from './Renderer';
export * from './server';
export * from './client';
export * from './cli';

import { MuxServer } from './server';
import { startInteractiveClient } from './client';
import { SessionManager, Session } from './Session';
import { PaneManager, Pane } from './Pane';
import { LayoutTree, SplitContainer, PaneLayout } from './Layout';
import { ScreenBuffer } from './ScreenBuffer';
import { PtyManager, PtyProcess } from './PtyManager';
import { InputRouter } from './InputRouter';
import { Renderer } from './Renderer';

export const TtyMux = {
  MuxServer,
  startInteractiveClient,
  SessionManager,
  Session,
  PaneManager,
  Pane,
  LayoutTree,
  SplitContainer,
  PaneLayout,
  ScreenBuffer,
  PtyManager,
  PtyProcess,
  InputRouter,
  Renderer,
};

export default TtyMux;
