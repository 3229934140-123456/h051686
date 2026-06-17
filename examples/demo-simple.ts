#!/usr/bin/env node

import { SessionManager, Session, InputRouter, ScreenBuffer } from '../src';

async function runDemo() {
  console.log('=== TTY-Mux Architecture Demo ===\n');

  console.log('1. 创建 SessionManager...');
  const sessionManager = new SessionManager({
    defaultSize: { cols: 80, rows: 24 },
    scrollbackSize: 1000,
  });

  console.log('2. 创建新会话...');
  const session = sessionManager.createSession('demo-session');
  console.log(`   会话 ID: ${session.id}`);
  console.log(`   会话名称: ${session.name}`);
  console.log(`   初始大小: ${session.size.cols}x${session.size.rows}`);
  console.log(`   窗格数量: ${session.paneCount}`);

  console.log('\n3. 查看初始窗格...');
  const initialPaneId = session.getFocusedPane();
  if (initialPaneId) {
    const pane = session.getPane(initialPaneId);
    if (pane) {
      console.log(`   窗格 ID: ${pane.id}`);
      console.log(`   窗格区域: x=${pane.rect.x}, y=${pane.rect.y}, cols=${pane.rect.cols}, rows=${pane.rect.rows}`);
      console.log(`   内容区域: cols=${pane.contentSize.cols}, rows=${pane.contentSize.rows}`);
      console.log(`   是否有 PTY: ${pane.hasPty}`);
      console.log(`   PTY PID: ${pane.ptyPid}`);
    }
  }

  console.log('\n4. 垂直分割窗格...');
  const newPaneId1 = session.splitVertical();
  console.log(`   新窗格 ID: ${newPaneId1}`);
  console.log(`   当前窗格数量: ${session.paneCount}`);

  console.log('\n5. 水平分割第一个窗格...');
  if (initialPaneId) {
    const newPaneId2 = session.splitHorizontal(initialPaneId);
    console.log(`   新窗格 ID: ${newPaneId2}`);
    console.log(`   当前窗格数量: ${session.paneCount}`);
  }

  console.log('\n6. 查看所有窗格布局...');
  const allPanes = session.getAllPanes();
  for (const pane of allPanes) {
    const rect = session.getPaneRect(pane.id);
    const focused = pane.id === session.getFocusedPane();
    console.log(`   窗格 ${pane.id.slice(0, 12)}...: rect=${JSON.stringify(rect)}, focused=${focused}`);
  }

  console.log('\n7. 测试输入路由...');
  const router = new InputRouter({ prefixKey: '\x02' });
  console.log(`   前缀键: Ctrl+B (ASCII ${'\x02'.charCodeAt(0)})`);

  const testInputs = [
    { input: 'hello', desc: '普通字符' },
    { input: '\x02', desc: '前缀键 Ctrl+B' },
    { input: '%', desc: '垂直分割命令' },
    { input: '\x02', desc: '前缀键 Ctrl+B' },
    { input: '"', desc: '水平分割命令' },
    { input: '\x02', desc: '前缀键 Ctrl+B' },
    { input: 'd', desc: '分离会话命令' },
    { input: 'world', desc: '普通字符' },
  ];

  for (const test of testInputs) {
    const result = router.handleInput(test.input);
    console.log(`   输入 "${test.desc}": handled=${result.handled}, action=${result.action || 'none'}, passthrough=${result.passthrough || 'none'}`);
  }

  console.log('\n8. 测试屏幕缓冲...');
  const buffer = new ScreenBuffer(40, 10);
  buffer.write('Hello, World!\n');
  buffer.write('This is a terminal emulator test.\n');
  buffer.write('\x1b[31mRed text \x1b[32mgreen text \x1b[0mnormal text\n');
  buffer.write('\x1b[1mBold \x1b[4mUnderlined \x1b[0mnormal\n');

  console.log('   缓冲内容:');
  const lines = buffer.getText().split('\n');
  for (let i = 0; i < lines.length; i++) {
    console.log(`     ${i + 1}: ${lines[i]}`);
  }

  console.log(`\n   光标位置: x=${buffer.cursorPosition.x}, y=${buffer.cursorPosition.y}`);
  console.log(`   缓冲大小: ${buffer.size.cols}x${buffer.size.rows}`);

  console.log('\n9. 调整缓冲大小...');
  buffer.resize(60, 15);
  console.log(`   新大小: ${buffer.size.cols}x${buffer.size.rows}`);

  console.log('\n10. 会话分离与重连...');
  console.log(`   分离前 attached: ${session.attached}`);
  session.detach();
  console.log(`   分离后 attached: ${session.attached}`);
  console.log(`   PTY 仍在运行: ${session.getPane(initialPaneId!)?.hasPty}`);

  session.attach();
  console.log(`   重连后 attached: ${session.attached}`);

  console.log('\n11. 测试脏区域跟踪...');
  buffer.write('New content line\n');
  const dirtyRows = buffer.getDirtyRows();
  console.log(`   脏行: ${dirtyRows.join(', ')}`);

  console.log('\n12. 查看所有会话...');
  const sessions = sessionManager.listSessions();
  for (const s of sessions) {
    console.log(`   会话 ${s.id.slice(0, 12)}...: name=${s.name}, size=${s.size.cols}x${s.size.rows}, attached=${s.attached}`);
  }

  console.log('\n=== 架构说明 ===\n');
  console.log('模块结构:');
  console.log('  ├── types.ts          - 类型定义 (Position, Size, Rect, Cell, etc.)');
  console.log('  ├── PtyManager.ts     - PTY 管理 (伪终端创建, 子进程 spawn, 读写 IO)');
  console.log('  ├── ScreenBuffer.ts   - 屏幕缓冲 (字符网格, 转义序列解析, 光标管理)');
  console.log('  ├── Layout.ts         - 布局系统 (窗格分割, 区域计算, 边框渲染)');
  console.log('  ├── Pane.ts           - 窗格管理 (PTY+Buffer 绑定, 大小调整)');
  console.log('  ├── Session.ts        - 会话管理 (多窗格, 分离/重连)');
  console.log('  ├── InputRouter.ts    - 输入路由 (前缀键, 命令绑定, 焦点路由)');
  console.log('  ├── Renderer.ts       - 渲染器 (全量/增量渲染, 边框绘制)');
  console.log('  ├── server.ts         - 服务器 (Unix Socket, 后台运行, IPC)');
  console.log('  ├── client.ts         - 客户端 (终端 IO, 渲染循环)');
  console.log('  └── cli.ts            - CLI 入口 (命令行接口)');

  console.log('\n核心工作流程:');
  console.log('  1. 每个窗格创建独立 PTY -> 运行子 shell');
  console.log('  2. PTY 输出 -> ScreenBuffer (解析转义序列 -> 更新字符网格)');
  console.log('  3. LayoutTree 计算每个窗格的屏幕区域');
  console.log('  4. Renderer 组合所有窗格内容 + 边框 -> 输出到终端');
  console.log('  5. 键盘输入 -> InputRouter (识别前缀键/命令) -> 路由到聚焦窗格');
  console.log('  6. 会话分离时 PTY 继续后台运行, 重连时重绘完整屏幕');

  console.log('\n13. 清理资源...');
  sessionManager.dispose();
  router.dispose();
  buffer.dispose();

  console.log('\n=== Demo 完成 ===');
}

runDemo().catch(console.error);
