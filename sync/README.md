# AstroLab Sync

可选的单用户、多设备同步服务。桌面端独立可用，默认无服务地址和定时任务。此服务沿用 Studio Sync v2 的修订号、文件校验、增量游标和三方合并。它使用独立的 astrolab-sync 服务标识和天文数据模型。请使用新的服务目录、域名路径与设备令牌，不要接入 GPT Image Studio 的服务或数据库。

本版使用 AstroLab Sync 协议 5。协议 4 客户端要求所有作品都有固定坐标，无法读取日月成品。客户端检查 `/health` 时遇到协议不符会在传输前停止，服务端拒绝不同协议的推送。

## 从协议 4 升级

1. 暂停所有设备的自动同步，关闭桌面端、CLI 和 MCP。停服后备份整个服务数据目录、令牌摘要文件和旧程序。各设备分别备份同一时刻的本地图库和旧程序，包含尚存的 WAL。
2. 先升级服务端，沿用原服务数据卷、实例标识和令牌文件。核对 `/health` 的协议号为 5。再成套升级各设备上的桌面端、CLI 和 MCP。首次可写打开会把本地库从版本 3 升至 4，仅重建视图，保留作品和同步基线。
3. 逐台运行 `astro.exe verify`，手动同步并核对冲突后再恢复自动同步。若需回滚，先停服、停用全部客户端，单独保留升级后的新增资料，成套恢复升级前的服务端、各端数据和对应旧程序。旧版无法读取新版库，切勿仅降低版本号。

设备、地点和拍摄参数分别按 `devices/{id}`、`sites/{id}`、`captures/{id}` 同步。`supportedMountModes` 可列出 `altaz` 和 `equatorial`，时段的 `mountMode` 可省略。深空拍摄编号仍由作品 ID、开始时间、目标生成。录像以全库唯一的 `recordingId` 关联一条拍摄参数，编号取 `capture_id("", recordingId, "")`。

`works/{id}` 缺省按 `deepSky` 校验。`moon` 和 `sun` 在协议中使用空的 `times` 数组，可携带 `videoSessions` 和各图片独立的 `selections`。跨作品共享编号时，天体类型与录像元数据须完全一致。客户端与服务端均拒绝非法枚举、设备、拍摄参数及日月结构中的未知字段、悬空引用和矛盾帧数。传输的文件仅限成品 PNG、WebP。具体字段和清单见[日月成品导入](../docs/guide.md#架台模式与日月成品)。

## 在 Windows 上自托管

将服务程序和本说明单独放在服务器上的可写目录。服务器无需安装桌面端。以下 PowerShell 示例在当前进程中设置路径，默认只监听回环地址。为每台电脑准备独立令牌。示例需要 Python 3 生成初始配置，运行服务本身无需 Python。首次创建用独占写入，已有配置不会被覆盖。请在私密终端保存打印的设备令牌。

```powershell
python -c "import json,secrets,hashlib; d={i:secrets.token_urlsafe(32) for i in ('laptop','desktop')}; f=open('devices.json','x'); json.dump({i:hashlib.sha256(t.encode()).hexdigest() for i,t in d.items()},f); f.close(); print(d)"
$env:ASTROLAB_SYNC_DATA = Join-Path $PWD 'data'
$env:ASTROLAB_SYNC_TOKENS = Join-Path $PWD 'devices.json'
$env:ASTROLAB_SYNC_BIND = '127.0.0.1:8091'
.\astrolab-sync-server.exe
```

在同机访问 http://127.0.0.1:8091/health 可以查看服务标识和协议号。远程使用时，在已有 HTTPS 反向代理后指向该端口，保留 Authorization 请求头、GET、HEAD、PUT、POST 及原路径，允许最大 128 MiB 文件。客户端不跟随重定向。HTTP 明文仅建议用于本机验证。令牌文件是设备 ID 到 SHA-256 的映射，服务每次请求读取该文件。每个有效设备都可以访问同一用户的整套图库。

Linux 构建可在项目根运行 `cargo build --locked -p astrolab-sync --release --features server --bin astrolab-sync-server`。使用同名环境变量启动生成的程序。Windows 构建的 EXE 不能放进 Linux 容器。

## Docker 和 Nginx

从工作区根目录构建静态 Linux 服务端。下面命令适用于 Linux x86_64 主机，需要安装 musl 工具链及 Rust 目标。构建上下文只放二进制和 Dockerfile，避免将数据与凭据发给镜像构建器。

```sh
rustup target add x86_64-unknown-linux-musl
cargo build --release --locked -p astrolab-sync --features server --bin astrolab-sync-server --target x86_64-unknown-linux-musl
mkdir -p output/astrolab-sync/build
cp sync/Dockerfile target/x86_64-unknown-linux-musl/release/astrolab-sync-server output/astrolab-sync/build/
cp sync/compose.yaml output/astrolab-sync/
cd output/astrolab-sync
docker build --network=none -t astrolab-sync:0.1.0-p5 build
```

部署目录中准备权限受限的 data、secrets、backups，按上文生成 secrets/devices.json。仅服务用户可写 data，secrets 以只读方式挂载。在 .env 中按主机调整 SYNC_UID、SYNC_GID、SYNC_PORT 和 PROXY_NETWORK。先让 Nginx 加入同一现有 Docker 网络。执行 `docker compose config --quiet` 及 `docker compose up -d`。默认只绑定宿主机回环地址的 18091 端口。

将 [nginx-location.conf](nginx-location.conf) 加入对应的 HTTPS server 块，在既有回退路由前插入。备份原配置，运行 nginx -t 成功后热重载。检查 /astrolab/health 返回 astrolab-sync 和协议 5，未授权 /astrolab/v1/changes?after=0 应返回 401。保留原同步实例和数据卷，升级时切勿删除数据目录。

## 客户端

在多设备同步页填写地址、对应设备 ID 和原始令牌，或导入单独签发给本机的 UTF-8 JSON。点击保存设置将令牌记入 Windows 凭据管理器。首次点击立即同步。enabled 为 true 时桌面端每 300 秒同步，发生冲突时自动暂停。可从标题栏查看进度及手动同步。

```json
{"config":{"url":"https://sync.example.com/astrolab","deviceId":"pc-second","enabled":true},"token":"<替换为设备专属随机令牌>"}
```

命令行 `astro.exe sync` 从标准输入读取相同 JSON 并同步一次，令牌留空时读取系统凭据。指定 `--remember` 则在成功后保存连接。请勿在命令行参数、日志或 Git 中记录令牌。

新设备可从空库接收图片、观测、解算、补拍建议、已选计划和收藏备注。拍摄地点和全部窗口也会同步，包括 `private: true` 的经纬度、海拔、遮挡点集和说明。私密标记用于 MCP 脱敏和便携打包，所有授权同步设备仍可读取完整数据。默认设备、默认地点、当前星图地点和窗口、界面偏好、MCP 开关和令牌仅留本机。不要在备注输入不希望同步的内容。

两端均离线修改同一条记录时，冲突暂存到本地。对比后选择保留本机或采用服务端，保留本机时再同步一次。一个图组连同其版本、覆盖和时段作为一条记录，收藏备注按图片拆分，计划按整张清单同步。此版本不做同步删除，无后台常驻客户端，不同步 NAS 原片。

拍摄计划沿用协议 4 的 `plans/queue`，最多保存 1000 项（含已完成）。作品的 `patches` 提供建议，按作品 ID 和补拍点 ID 匹配已加入的任务。计划中的 `goal` 是用户设定的有效曝光秒数，`completed` 为 `true` 表示已完成，缺省为待拍。移除时同步更新后的 `items` 列表，保留作品本身的建议。时段预演按各端当前选择计算。

## 协议 5 数据限制

- 一次提交最多 10,000 条变更，变更列表不超过 31 MiB。元数据 HTTP 请求上限 32 MiB，下载分页最多 200 条、约 30 MiB。单条 `works/*` JSON 上限 4 MiB，其他记录 1 MiB。
- 同组主图和版本可以混用 PNG、WebP，路径为 `assets/<64 位小写 SHA-256>.png` 或 `.webp`。每张 1 至 134,217,728 字节（128 MiB），最多 67,108,864 像素。服务端独立流式接收图片并核对长度上限和摘要，接收作品记录时还会比对图片长度和 `bytes`。客户端导入、校验及接收时检查真实格式与尺寸，原字节不转码。
- 桌面端同步成功后只在本机保存原图校验记录。与同步基线一致的作品，原图的内容寻址路径、字节数、修改时间和声明尺寸均相符时可复用校验结果。记录不参与协议交换。设置中的完整检查与 `astro.exe verify` 均跳过缓存，逐张校验。
- 每张图的 `grid` 为宽高，均为 1 至 1024 的整数。`depth` 按行存放小端 UInt16 帧数，原始长度必须恰好为宽 × 高 × 2 字节。导入时用 zlib 压缩后取标准 Base64 并加 `z1:` 前缀，也能读取未压缩的原始 Base64。每组解压后合计不超过 16 MiB。`range` 是从小到大排列的两个 0 至 65535 的整数。三项同时提供或一并省略。
- 作品 `targets`、主图 `mainTargets`（清单中写 `main.targets`）、版本 `targets` 均为可选的 1 至 32 项标签数组。主图和版本可带 `role`（featured、stack、variant、archive）与 `group` 短标签，均随整组作品合并。标签和版本不产生额外观测或曝光。
- 地点的 `windows` 最多 16 项，随地点整条合并。`open` 可覆盖最低高度，`horizon` 接受 2 至 360 个方位与高度点，`polygon` 接受 3 至 128 个顶点。清单示例见[使用说明](../GUIDE.md)。
- 只同步作品、图像、观测、设备、地点、拍摄参数、收藏备注及计划。导入清单中的 `local` 和源文件路径只写入本机数据库。公开文本字段中的内容会同步。

停服后备份整个服务数据目录和设备令牌摘要文件。服务实例标识变化或游标回退时应优先检查备份，客户端会拒绝异常同步。不要把服务端的数据目录与桌面端的 data 混用。
