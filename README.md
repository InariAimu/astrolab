# AstroLab

Windows x64 便携天文摄影档案。启动 AstroLab.exe 即可浏览作品、观测日志和交互星图。仓库仅提供源代码和公共资源，首次启动时图库为空。桌面端使用 Tauri 2、React、TypeScript 和系统 WebView2，SQLite 引擎随程序编译。日常使用无需 Python、Node、Rust、NAS 或常驻服务。

- [使用、批量导入、备份与 MCP](GUIDE.md)
- [自托管 AstroLab Sync](sync/README.md)
- [数据库表和视图](src-tauri/src/schema.sql)
- [星图适配代码](public/atlas/app.js) 与 [照片墙](src/PhotoWall.tsx)

## 数据流

用 `astro import` 按清单导入 PNG 和 WebP，或恢复便携包的 data 目录、用 AstroLab Sync 同步已有图库。空库也可以查看星图并制定观测计划。运行期通过 Tauri 命令和本地文件协议读取数据。星图只内置星表、星历和绘制逻辑，作品、覆盖、计划和拍摄地点来自数据库。

SQLite 按作品组保存完整解算及版本，使用 JSON 视图展开 works、observations、images 和 patches。一个作品组内的像素变换和覆盖网格一起保存、一起同步。作品库支持按作品、目标和观测夜浏览，通过堆叠角标进入组内图集，用胶片带对比版本。多目标作品按实际观测时段统计曝光。星图可切换同目标作品，并按拍摄地点的开阔地、地平线剖面或局部天窗预演可拍时段。

收藏与备注按图片版本独立。可在桌面端或授权本机 Agent 补录设备、地点和观测参数。自托管同步包含拍摄地点和窗口的完整数据，包括私密地点。私密地点的坐标对 MCP 隐藏。默认地点、预演选择、连接基线和导入时附带的原片索引仅保存在本机。

## 构建

在有 Windows C++ 编译工具、Rust、Node.js 和 npm 的开发机上执行下列命令。构建目录 dist 由前端构建生成，桌面程序编译时会嵌入它。

```powershell
npm ci
npm run build
cargo build --release --locked --workspace --features astrolab-sync/server
cargo test --locked --workspace --features astrolab-sync/server
```

将 target/release 下的 AstroLab.exe、astro.exe、astrolab-mcp.exe 一起放进一个新文件夹。已有图库可在应用关闭时把 data 目录一起复制到新文件夹，运行下列命令校验。astrolab-sync-server.exe 仅供自托管服务使用。

```powershell
.\astro.exe stats
.\astro.exe verify
```

开发时可在单次进程设置 ASTROLAB_DATA_DIR 绝对路径来隔离数据。可选的 MCP 验收脚本依赖原始 S50 测试快照及对应的便携目录。脚本只读交付库，在临时副本中测试 MCP 权限。打包脚本和验收脚本需要 Python 的 SQLite 版本至少为 3.38。以下命令从项目根运行。

```powershell
$kit = Read-Host "请输入测试快照对应的便携目录"
$atlas = Read-Host "请输入对应的星野档案目录"
python -B tools/qa/check_mcp.py "$kit" "$atlas"
```

## 代码与资料

照片墙、界面样式、MCP stdio 协议处理和同步核心改编自 GPT Image Studio，来源版本 059c826542acdebbb9a51cfbfff2aae15fec2472，保留 [MIT 声明](licenses/GPT-Image-Studio.txt)。星图和本地星表沿用独立的 S50 星野档案，涉及 HYG、OpenNGC、Gaia DR3、D3-Celestial 和 Astronomy Engine。私人图片、位置和资料仅供本人使用。portable、output、测试数据及凭据均排除在版本控制之外。
