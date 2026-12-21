# AstroLab

Windows x64 便携天文摄影档案。启动 AstroLab.exe 即可浏览作品、观测日志和交互星图。仓库仅提供源代码和公共资源，首次启动时图库为空。桌面端使用 Tauri 2、React、TypeScript 和系统 WebView2，SQLite 引擎随程序编译。日常使用无需 Python、Node、Rust、NAS 或常驻服务。

- [使用、备份与 MCP](GUIDE.md)
- [自托管 AstroLab Sync](sync/README.md)
- [数据库表和视图](src-tauri/src/schema.sql)
- [星图适配代码](public/atlas/app.js) 与 [照片墙](src/PhotoWall.tsx)

## 数据流

首次从 S50 星野档案的三个索引文件和图片目录导入。Rust 读取 JSON 赋值中的数据，核对观测、坐标、网格和图片尺寸，复制到以 SHA-256 命名的资产库，读回核验后在事务内登记。运行期通过 Tauri 命令和本地文件协议读取数据。星图只内置星表、星历和绘制逻辑，作品、覆盖、计划和机位来自数据库。

SQLite 按作品组保存完整解算及版本，使用 JSON 视图展开 works、observations、images 和 patches。一个作品组内的像素变换和覆盖网格一起保存、一起同步。收藏与备注按图片版本独立，计划按整张清单处理。机位和连接基线单独保存在 local 表。当前记录为作品级和观测时段级，未索引逐帧原片。

## 构建

在有 Windows C++ 编译工具、Rust、Node.js 和 npm 的开发机上执行下列命令。构建目录 dist 由前端构建生成，桌面程序编译时会嵌入它。

```powershell
npm ci
npm run build
cargo build --release --locked --workspace --features astrolab-sync/server
cargo test --release --locked -p astrolab --test sync
```

将 target/release 下的 AstroLab.exe、astro.exe、astrolab-mcp.exe 一起放进一个新文件夹。空库可由桌面导入，也可在新文件夹中运行以下命令。astrolab-sync-server.exe 仅供自托管服务使用。

```powershell
$atlas = Read-Host "请输入星野档案目录"
.\astro.exe import "$atlas"
.\astro.exe verify
```

开发时可在单次进程设置 ASTROLAB_DATA_DIR 绝对路径来隔离数据。可选的 MCP 验收脚本依赖原始 S50 测试快照及已导入该快照的便携目录。脚本只读交付库，在临时目录测试导入和 MCP 权限。以下命令从项目根运行。

```powershell
$kit = Read-Host "请输入已导入测试快照的便携目录"
$atlas = Read-Host "请输入对应的星野档案目录"
python -B tools/qa/check_mcp.py "$kit" "$atlas"
```

## 代码与资料

照片墙、界面样式、MCP stdio 协议处理和同步核心改编自 GPT Image Studio，来源版本 059c826542acdebbb9a51cfbfff2aae15fec2472，保留 [MIT 声明](licenses/GPT-Image-Studio.txt)。星图和本地星表沿用独立的 S50 星野档案，涉及 HYG、OpenNGC、Gaia DR3、D3-Celestial 和 Astronomy Engine。私人图片、位置和资料仅供本人使用。portable、output、测试数据及凭据均排除在版本控制之外。
