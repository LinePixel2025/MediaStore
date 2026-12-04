'use strict';

// 快捷方式入口：后端未运行时先启动服务，再打开浏览器
const { spawn } = require('node:child_process');
const path = require('node:path');

const BASE = __dirname;
const SITE = 'http://127.0.0.1:3210';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isUp() {
  try {
    const res = await fetch(SITE + '/api/env', { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

function launch(command, args) {
  spawn(command, args, {
    cwd: BASE,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

(async () => {
  if (!(await isUp())) {
    launch('cmd.exe', ['/c', 'start-server.bat']);
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      if (await isUp()) break;
    }
  }
  launch('cmd.exe', ['/c', 'start', '', SITE]);
  process.exit(0);
})();
