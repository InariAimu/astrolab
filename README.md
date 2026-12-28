# AstroLab

Windows x64 便携天文摄影档案。启动 `AstroLab.exe` 即可离线浏览深空、月球和太阳作品、观测日志、交互星图与夜间拍摄计划，支持简体中文与 English 实时切换。桌面端基于 Tauri 2、React、TypeScript 与系统 WebView2，内置 SQLite 引擎，日常使用无需 Python、Node、Rust、NAS 或常驻服务。

> 仓库仅提供源代码与公共星表资源，首次启动时图库为空；私人图片、机位数据与凭据均排除在版本控制之外。

## 核心亮点

- **多目标作品库与多版本图集**：支持 PNG / WebP 原样归档（单图上限 128 MiB），可按作品、天体目标或观测夜浏览；支持精选/原叠/衍生/过程稿分级、组内二级图集与查看器底部缩略图胶片带，深空曝光与日月录像元数据分开统计。
- **内置交互星图与曝光密度**：无需外置 iframe，按需加载并缓存本地星表与历表；支持赤道/天顶坐标网格、同目标多作品切换、真实像素投影与压缩曝光覆盖热图。
- **拍摄地点与夜间排期**：将拍摄设备与拍摄地点独立建档，地点支持开阔地、360° 地平线剖面（可导入 `.hrz` / CSV）和局部天窗多边形；拍摄计划内置 24 小时可拍时间轴、月相与天文夜预演、达标进度、星图时段速览与 CSV 导出。
- **本机 Agent（MCP）与可选自托管同步**：支持只读/可控写入的本机 stdio MCP（自动隐藏私密地点坐标）与可选单用户多设备同步（AstroLab Sync 协议 5）；设置页集中管理语言、本地校验、同步与 MCP，标题栏提供常驻状态直达。

## 界面预览

以下截图均使用隔离测试库与合成数据在 Windows 桌面端实拍。

### 交互星图与观测窗口
![交互星图与观测窗口](docs/images/sky-atlas.webp)

### 拍摄计划与 24 小时夜间时间轴
![拍摄计划与 24 小时夜间时间轴](docs/images/imaging-plans.webp)

### 星图时段速览与英文看图器（多版本胶片带）

| 星图 · 拍摄计划时段速览 | 英文界面 · 看图器与胶片带 |
| --- | --- |
| ![星图时段速览](docs/images/plan-quick-preview.webp) | ![英文看图器与多版本胶片带](docs/images/library-lightbox-en.webp) |

## 快速开始

1. **恢复或同步图库**：关闭应用后将已有便携包的 `data` 目录复制到 `AstroLab.exe` 同级目录，或在「设置 → 多设备同步」连接自托管同步服务；也可以空库直接浏览星图与制定拍摄计划。
2. **批量导入作品**：使用 `astro.exe import <manifest.json> --dry-run` 预检清单，确认无误后执行 `--apply` 事务写入。
3. **验证图库完整性**：在「设置 → 通用」运行校验，或在命令行执行：

```powershell
.\astro.exe stats
.\astro.exe verify
```

## 文档导航

- [使用、批量导入、备份与 MCP 指南](GUIDE.md)
- [架台模式、日月成品导入、拍摄计划与星图使用细则](docs/guide.md)
- [自托管 AstroLab Sync 部署与协议说明](sync/README.md)
- [SQLite 数据表与视图定义](src-tauri/src/schema.sql)
- [星图模块](src/atlas/app.js) · [照片墙](src/PhotoWall.tsx) · [拍摄计划](src/Plans.tsx)

## 本地构建

环境要求：Windows C++ 编译工具、Rust、Node.js 与 npm。前端构建产物 `dist/` 会在编译桌面端时嵌入可执行文件。

```powershell
npm ci
npm run build
cargo build --release --locked --workspace --features astrolab-sync/server
cargo test --locked --workspace --features astrolab-sync/server
```

将 `target/release` 下的 `AstroLab.exe`、`astro.exe`、`astrolab-mcp.exe` 与 `GUIDE.md`、`licenses/` 放入独立便携目录即可运行；`astrolab-sync-server.exe` 仅供自托管同步服务端使用。

开发与验证时可在单次进程设置 `ASTROLAB_DATA_DIR` 绝对路径隔离数据。可选的 QA 脚本（需 Python SQLite ≥ 3.38）从仓库根目录运行：

```powershell
node --test tools/qa/*.test.js
python -B -m unittest tools.qa.test_package
```

## 代码与资料

照片墙、界面样式、i18n 组织、MCP stdio 协议处理与同步核心改编自 GPT Image Studio（来源提交 `059c826542acdebbb9a51cfbfff2aae15fec2472`，保留 [MIT 声明](licenses/GPT-Image-Studio.txt)）。星图与星表沿用 S50 星野档案，涉及 HYG、OpenNGC、Gaia DR3、D3-Celestial（[许可](public/atlas/D3-Celestial-LICENSE.txt)）与 Astronomy Engine（[许可](licenses/Astronomy-Engine.txt)）。
