# AstroLab Sync

可选的单用户、多设备同步服务。桌面端独立可用，默认无服务地址和定时任务。此服务沿用 Studio Sync v2 的修订号、文件校验、增量游标和三方合并。它使用独立的 astrolab-sync 服务标识和天文数据模型。请使用新的服务目录、域名路径与设备令牌，不要接入 GPT Image Studio 的服务或数据库。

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

Linux 构建可在项目根运行 `cargo build --locked -p astrolab-sync --release --features server --bin astrolab-sync-server`。使用同名环境变量启动生成的程序。当前交付的可执行文件仅适用于 Windows x64。

## 客户端

在多设备同步页填写地址、对应设备 ID 和原始令牌，确认范围后手动同步。可选择将令牌记入 Windows 凭据管理器。新设备可从空库接收图片、观测、解算、补拍建议、已选计划和收藏备注。机位、界面偏好、MCP 开关和令牌仅留本机。不要在备注输入不希望同步的内容。

两端均离线修改同一条记录时，冲突暂存到本地。对比后选择保留本机或采用服务端，保留本机时再同步一次。一个图组连同其版本、覆盖和时段作为一条记录，收藏备注按图片拆分，计划按整张清单同步。此版本不做同步删除，无后台常驻客户端，不同步 NAS 原片。每次最多 10,000 条变更或 31 MiB 变更元数据，单张 PNG 上限 128 MiB。

停服后备份整个服务数据目录和设备令牌摘要文件。服务实例标识变化或游标回退时应优先检查备份，客户端会拒绝异常同步。不要把服务端的数据目录与桌面端的 data 混用。
