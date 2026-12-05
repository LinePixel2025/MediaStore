'use strict';

const { app, BrowserWindow, Menu, dialog, nativeTheme, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const APP_ID = 'com.lineweb.mediastore';

app.setName('MediaStore');
app.setAppUserModelId(APP_ID);

if (process.env.MEDIASTORE_THEME === 'dark' || process.env.MEDIASTORE_THEME === 'light') {
  nativeTheme.themeSource = process.env.MEDIASTORE_THEME;
}

const gotLock = app.requestSingleInstanceLock();
let mainWindow = null;
let serverApi = null;
let quitting = false;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2));
  } catch (err) {
    console.warn('[desktop] 写入配置失败:', err.message);
  }
}

function hasLibrary(dataDir) {
  return fs.existsSync(path.join(dataDir, 'library.db')) || fs.existsSync(path.join(dataDir, 'libraries'));
}

async function chooseDataDir() {
  const configFile = path.join(app.getPath('userData'), 'data-dir.json');

  if (process.env.MEDIASTORE_DATA) {
    return { dataDir: path.resolve(process.env.MEDIASTORE_DATA), configFile };
  }
  if (!app.isPackaged) {
    return { dataDir: path.join(ROOT, 'data'), configFile };
  }

  const config = readJson(configFile);
  if (config && typeof config.dataDir === 'string' && config.dataDir) {
    return { dataDir: config.dataDir, configFile };
  }

  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir) {
    const portableData = path.join(portableDir, 'data');
    if (hasLibrary(portableData)) {
      return { dataDir: portableData, configFile };
    }
  }

  const fallbackDir = path.join(app.getPath('userData'), 'data');

  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'MediaStore',
    message: '是否沿用现有资料库索引？',
    detail:
      '选择包含 library.db 或 libraries 文件夹的 data 文件夹可以保留收藏与标签。\n选择「全新开始」会使用一个空的索引，稍后可在设置里选择资料库位置。',
    buttons: ['选择现有数据…', '全新开始'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  if (response === 0) {
    const picked = await dialog.showOpenDialog({
      title: '选择包含 library.db 或 libraries 文件夹的 data 文件夹',
      properties: ['openDirectory'],
    });
    const dir = picked.canceled ? '' : picked.filePaths[0];
    if (dir) {
      if (hasLibrary(dir)) {
        writeJson(configFile, { dataDir: dir });
        return { dataDir: dir, configFile };
      }
      await dialog.showMessageBox({
        type: 'warning',
        title: 'MediaStore',
        message: '该文件夹里没有 library.db 或 libraries 文件夹',
        detail: '将使用新的空索引。之后可以在设置里选择资料库并同步磁盘。',
        buttons: ['知道了'],
        noLink: true,
      });
    }
  }

  writeJson(configFile, { dataDir: fallbackDir });
  return { dataDir: fallbackDir, configFile };
}

function createWindow(url) {
  const dark = nativeTheme.shouldUseDarkColors;
  const overlay = () => ({
    color: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f2f2f7',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#f5f5f7' : '#1d1d1f',
    height: 52,
  });

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    show: false,
    backgroundColor: dark ? '#000000' : '#ffffff',
    title: 'MediaStore',
    icon: path.join(ROOT, 'assets', 'icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  nativeTheme.on('updated', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.setTitleBarOverlay(overlay());
    } catch {
      /* 旧版本或平台不支持时忽略 */
    }
  });

  const origin = new URL(url).origin;
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, target) => {
    let allowed = false;
    try {
      allowed = new URL(target).origin === origin;
    } catch {
      allowed = false;
    }
    if (!allowed) {
      event.preventDefault();
      if (/^https?:/i.test(target)) shell.openExternal(target);
    }
  });

  const shot = process.env.MEDIASTORE_SHOT;
  if (shot) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const image = await mainWindow.webContents.capturePage();
          const file = path.resolve(shot);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, image.toPNG());
          console.log('[shot] 已保存', file);
        } catch (err) {
          console.error('[shot] 截图失败:', err);
        }
        app.quit();
      }, 4000);
    });
  }

  if (process.env.MEDIASTORE_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  const debugJs = process.env.MEDIASTORE_DEBUG_JS;
  if (debugJs) {
    mainWindow.webContents.once('did-finish-load', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await mainWindow.webContents.executeJavaScript(debugJs, true);
      } catch (err) {
        console.error('[debug] 执行失败:', err);
      }
    });
  }
  if (!app.isPackaged) {
    mainWindow.webContents.on('console-message', (...args) => {
      const details = args[1];
      const message = details && typeof details === 'object' ? details.message : args[2];
      const level = details && typeof details === 'object' ? details.level : args[1];
      console.log(`[renderer:${level}]`, message);
    });
  }

  mainWindow.loadURL(url);
}

async function boot() {
  const { dataDir } = await chooseDataDir();
  process.env.DATA_DIR = dataDir;
  process.env.PUBLIC_DIR = path.join(ROOT, 'public');
  if (!process.env.MEDIA_ROOT) {
    process.env.MEDIA_ROOT = path.join(app.getPath('pictures'), 'MediaStore');
  }
  if (!process.env.INBOX_DIR) {
    process.env.INBOX_DIR = path.join(app.getPath('documents'), 'MediaStore 待分类区');
  }

  serverApi = require('../server');
  const { port } = await serverApi.start({ port: 0, host: '127.0.0.1' });
  createWindow(`http://127.0.0.1:${port}`);
}

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    if (!app.isPackaged) {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: '开发',
            submenu: [
              { role: 'reload' },
              { role: 'forceReload' },
              { role: 'toggleDevTools' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ])
      );
    } else {
      Menu.setApplicationMenu(null);
    }

    boot().catch((err) => {
      console.error('[desktop] 启动失败:', err);
      dialog.showErrorBox('MediaStore 启动失败', String((err && err.stack) || err));
      app.exit(1);
    });
  });

  app.on('window-all-closed', () => app.quit());

  app.on('will-quit', (event) => {
    if (quitting || !serverApi) return;
    event.preventDefault();
    quitting = true;
    const timer = setTimeout(() => app.exit(0), 4000);
    serverApi
      .close()
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        app.exit(0);
      });
  });
}

process.on('uncaughtException', (err) => {
  console.error('[desktop] uncaughtException:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[desktop] unhandledRejection:', err);
});