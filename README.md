# MediaStore

本地媒体仓库桌面应用：把照片、视频、音频、文档自动归档到「类型 / 年 / 月」目录，提供 iOS「照片」风格的浏览与管理体验。完全本地运行，不依赖任何云服务。

![界面](https://img.shields.io/badge/UI-iOS%20Photos%20style-007aff) ![平台](https://img.shields.io/badge/platform-Windows%20x64-lightgrey) ![许可](https://img.shields.io/badge/license-MIT-green)

## 特性

- **iOS 照片式界面**：无边框方形照片墙、按日分组的粘性标题、无限滚动；深浅色随系统自动切换。
- **全屏查看器**：滚轮 / 双击缩放、拖拽平移、左右切换、底部胶片条、右侧信息面板（元数据 + 标签编辑）、工具条自动隐藏。
- **自动归档**：上传或「待分类区」一键分类时，按 EXIF / 文件名 / 目录推断拍摄时间，去重后存入资料库。
- **本地索引**：SQLite 存储元数据，sharp 生成照片缩略图，视频首帧由浏览器解码后缓存。
- **多资料库切换**：登记多个资料库（每个对应一个素材根目录），在侧边栏底部或设置里一键切换；每个库的收藏、标签与缩略图索引独立保留。
- **资料库可迁移**：随时更换当前资料库 / 待分类区位置，可选择把现有素材一起迁移。
- **独立桌面软件**：Electron 壳内嵌本地服务，双击即用；另提供 NSIS 安装包与免安装便携版。

## 快速开始

```bash
npm install

# 桌面版（开发运行，沿用项目 data/ 索引）
npm run app

# 网页模式（仅开发 / 回退）
npm start

# 打包：NSIS 安装包 + 便携版 exe
npm run dist
```

打包产物位于 `release/`：

- `MediaStore-Setup-<version>.exe` — 安装程序
- `MediaStore-Portable-<version>.exe` — 免安装便携版（放在含 `data/` 的目录旁即自动沿用该索引）
- `win-unpacked/` — 解包目录，可直接运行 `MediaStore.exe`

> 国内网络下载 Electron 二进制较慢时，可设置
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 与
> `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`。

## 数据与配置

| 位置 | 说明 |
| --- | --- |
| `data/library.db` | 第一个（旧版）资料库的索引（收藏、标签、拍摄时间等） |
| `data/libraries/<id>/library.db` | 其它资料库各自的索引 |
| `data/thumbs/` | 缩略图 / 视频首帧缓存（按内容哈希共享） |
| `data/settings.json` | 资料库注册表（列表与当前库）与待分类区路径 |
| 资料库目录 | 素材本体，按「类型 / 年 / 月」存放，可在设置中添加或切换 |

环境变量（可选）：

- `MEDIASTORE_DATA` — 指定数据目录（覆盖默认解析）
- `MEDIA_ROOT` / `INBOX_DIR` — 资料库 / 待分类区默认位置（无 settings 时生效）
- `PORT` / `HOST` — 网页模式监听地址（桌面版自动使用随机本地端口）

数据目录解析优先级：`MEDIASTORE_DATA` → 开发态项目 `data/` → 安装版记录过的目录 → 便携版 exe 同级 `data/` → 安装版首次启动选择 → `userData/data/`。

## 技术栈

Electron 45 · Express 5 · Node 内置 `node:sqlite` · sharp · exifr · heic-convert · 原生 ES Modules 前端（无构建链）。

## 目录结构

```
electron/      桌面主进程（窗口、数据目录、生命周期）
server.js      本地 HTTP 服务与素材 API（可被主进程内嵌启动）
lib/           数据库、入库、缩略图 worker
public/        前端页面与 ES Modules
assets/        应用图标
```

## 许可

[MIT](LICENSE)