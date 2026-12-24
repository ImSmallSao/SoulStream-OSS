<p align="center"><img width="88" src="docs/logo.svg" alt="SoulStream"></p>

# SoulStream

**简体中文** · [English](README.en.md)

在自己的 Linux 服务器上搭建双人同步影院。由一台服务器提供影片，两个人在浏览器打开同一个房间，就可以同步播放、暂停和跳转。各自可选原片或实时转码、独立设置音量和字幕。适合家庭和小范围可信用户使用。

- 可创建只限指定账号加入的双人房间。受邀者登录后可从首页进入，双方分别保存续播进度。也可创建公开房间或密码房间。
- 默认在对方缓冲时同步等待。两端在同一进度就绪后自动续播，手动暂停会取消自动续播。房主可关闭等待、设置成员能否拖动进度条，离开后可自动交接。
- 片库支持自定义片名、搜索同名 NFO 文件中的标题和读取本地封面。手机端支持横屏、调整画面比例、聊天和字幕样式。
- 支持分片上传、外部目录只读导入、文件夹和回收站。可加载外挂字幕及部分 MKV 内封字幕。
- 原片保留原始规格，实际播放取决于浏览器和设备解码能力。实时转码最高 1080p SDR，按需生成 HLS 分片，不预转整部电影。同一片源相同档位和时间段可复用分片。
- 1080p 提供约 2.5、5、8 Mbps 三档视频码率。标准和高画质保留常见源帧率，流畅档可将 60 fps 降为 30 fps。服务器持续过载时会尝试合并档位。
- HDR10 和 HLG 可映射到 SDR。部分杜比视界片源缺少兼容基础层，无法保证正常转码。

![双人观影房间](docs/room.png)

<details>
<summary>查看双人同步播放、暂停和聊天演示</summary>

![同步观影演示](docs/demo.gif)

</details>

## 快速启动

### 构建当前源码

要体验这个分支的功能，请使用源码构建。预构建镜像对应最近一次正式发布。

目标环境为 Linux x86-64，已安装 Docker 和 Compose 插件。在源码根目录执行以下命令。首次构建需联网下载镜像和依赖。

```sh
docker compose up -d --build --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

在服务器本机打开 [http://127.0.0.1:3000/](http://127.0.0.1:3000/)，用账号 `admin` 和第二条命令显示的随机密码登录并修改密码。初始密码文件随后删除。默认关闭公开注册，在管理后台生成邀请码给另一位观众。

要添加已有影片，可先将 `.env.example` 复制为 `.env`，设置 `MEDIA_PATH=/srv/movies` 后执行 `docker compose up -d --wait`。从页面的服务器导入入口选取文件夹或影片与字幕。容器以非 root 用户运行，需有读取文件和进入目录的权限。引用导入保留外部原片，移动或替换文件后可能需要重新关联。删除片库记录不会删除外部原片。

默认仅监听本机。局域网访问可将 `BIND_IP` 设为服务器的局域网 IP，限制可访问的设备。跨网络观影建议通过私有网络或带 HTTPS 的反向代理访问。此版本未进行完整的公网安全审计，请仅邀请可信用户。每个账号都能访问共享片库，私密房间密码只限制加入房间。

### 使用已发布版本

下载[预构建镜像](https://github.com/ImSmallSao/SoulStream-OSS/releases/latest)。在安装了 Docker Compose 的 Linux x86-64 主机上新建空目录，在其中运行以下命令。

```sh
curl -fL https://github.com/ImSmallSao/SoulStream-OSS/releases/latest/download/compose.yaml -o compose.yaml
docker compose up -d --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

打开 [本机页面](http://127.0.0.1:3000/)，使用账号 `admin` 和随机密码登录。若要使用下面的核显扩展配置，请同时从对应版本的源码中取得 `compose.gpu.yaml`。

## 配置

在项目根目录编辑 `.env`，修改后重新执行 Compose 启动命令。默认配置不需要填写任何密钥。

| 选项 | 默认值 | 用途 |
| --- | --- | --- |
| BIND_IP / PORT | 127.0.0.1 / 3000 | Compose 宿主机地址和端口 |
| MEDIA_PATH | ./media | 只读挂载到容器 /media 的宿主机目录 |
| BASE_PATH | / | 浏览器路径前缀，例如 /cinema，访问 /cinema/ |
| PROXY_STRIPS_PREFIX | false | 反向代理去掉前缀后再转发时设为 true |
| MAX_UPLOAD_SIZE_MB | 51200 | 单部影片合并时的上限，单位 MiB |
| HW_ACCEL | auto | 有可用设备时尝试 VAAPI，设为 cpu 可关闭 |
| LIVE_MAX_WORKERS | 2 | 实时 HLS 转码并发上限，允许 1 或 2 |
| LIVE_CACHE_MIB | 224 | 已生成分片的内存缓存上限，32 至 1024 MiB |
| LIVE_PREFETCH_SECONDS | 88 | 连续预备时长目标上限，含客户端已缓冲内容，0 至 88 秒。小于 4 秒时仅按需生成 |
| VAAPI_DEVICE | /dev/dri/renderD128 | GPU 扩展配置中宿主机的渲染设备 |
| RENDER_GID | 无 | GPU 扩展配置需要的设备组编号 |

反向代理应同时转发页面、`api/`、`streams/` 和 `socket.io/`，保留 Cookie、Range、查询参数和 WebSocket 升级头。允许超过 20 MiB 的单次分片请求。开启去前缀模式时，直接请求后端的健康检查路径为 `/api/health`。关闭时需带上前缀。

### 调整转码资源

两端选择相同档位、相同片段时会共用转码结果。不同档位可以并行生成，编码持续偏慢且缓存不足时会尝试合并档位。空闲时按网络状况提前生成分片。手动暂停会停止提前准备，房间清空会取消剩余任务。已完成的分片在内存中最多保留 150 秒。

低配置主机可先尝试 `LIVE_MAX_WORKERS=1`、`LIVE_CACHE_MIB=64` 和 `LIVE_PREFETCH_SECONDS=12`。只有一路并发时，不同档位需要排队。缓存上限仅涵盖已生成的分片，FFmpeg、Node.js 和上传缓冲还需要额外内存。管理员可以在首页的“实时转码”中查看任务、缓存命中、核显回退和最近的同步等待原因。

### 可选的核显加速

```sh
export RENDER_GID=$(stat -c %g /dev/dri/renderD128)
docker compose -f compose.yaml -f compose.gpu.yaml up -d --build --wait
```

将组编号写入 `.env` 后可省去 export，后续更新继续带上两个 Compose 文件。播放时在转码面板检查实际使用的 GPU 或 CPU。默认容器使用系统 FFmpeg，SDR 可尝试 VAAPI，HDR 走 CPU 色调映射。硬件或驱动不兼容时会回退 CPU。低功耗设备可能无法实时处理 4K HDR。

### 数据、升级和回退

容器命名卷 `soul-data` 挂载在 `/data`，保存 SQLite、登录签名密钥、上传原片和字幕缓存。不要将媒体目录指向这个卷。外部媒体需另行备份。升级前保留旧版源码、配置、镜像和完整卷备份。不要使用 `docker compose down -v`，它会删除卷。

```sh
umask 077
docker compose stop
docker compose cp soulstream:/data/. "./backup-$(date +%Y%m%d-%H%M%S)"
docker compose start
```

从 v0.1.0 升级前请先结束观影并完成上传。切换到新版源码，保持相同的 Compose 项目名、数据卷和媒体挂载路径，执行 `docker compose up -d --build --wait`。服务启动时会为 SQLite 增加续播记录和房间设置，并分批读取已导入影片的同名 NFO。首次搜索会等待索引完成。升级后请双方刷新页面，加载配套的播放器和同步协议。

回退时停止新版，切回旧版。若数据库格式已变化，请先单独保存新数据，再将备份恢复到空卷，避免混用两个时期的数据库和 WAL 文件。备份包含私人数据，不能提交到 Git。

## 源码运行与测试

使用 Linux、Node.js 22、npm、FFmpeg 和 ffprobe。系统 FFmpeg 需支持 libx264、AAC、zscale 和 tonemap。编译 SQLite 原生模块时可能还需要 Python 3、make 和 g++。

```sh
npm ci --prefix server
npm ci --include=dev --prefix web
npm run build --prefix web
node --test tests/*.test.js
node server/server.js
```

初始密码位于 `data/initial-admin.txt`。源码运行按进程环境、`server/.env`、根目录 `.env` 的优先级读取配置。相对数据路径从 server 目录解析，建议使用绝对路径。

- `HOST` 控制源码服务监听地址。`DATA_DIR` 默认是项目中的 data 目录。老部署可单独配置 `DB_PATH`、`UPLOAD_DIR`、`STREAM_DIR` 和 `JWT_SECRET`，保留原有数据和登录状态。
- `MEDIA_DIR` 是手动引用导入的根目录，默认位于 data/media。可选的 `IMPORT_DIR` 会定期扫描并复制影片到上传目录，默认关闭。不要将这两项设为同一目录。
- `FFMPEG_DIR` 可指定含 ffmpeg、lib、lib/dri 和 tonemapx 滤镜的 Jellyfin FFmpeg 目录，供实时转码使用。仍需系统 FFmpeg 和 ffprobe 处理探测及字幕。
- 迁移前在独立端口使用一致性数据库副本、单独的数据目录和测试密钥，关闭自动扫描。检查登录、播放、字幕、同步和旧版回退后再切换。不要让两个实例共用可写目录。

### 可选的双浏览器测试

先完成前端构建。测试脚本会生成短测试片、使用临时数据库并启动两个独立的 Chromium 浏览器上下文。用以下命令在单独的 Python 环境中测试缓冲恢复、拖动、手动暂停和离房。最后一项将第二端下载速度限制在约 4.3 Mbps。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.txt
.venv/bin/python -m playwright install chromium
.venv/bin/python tests/playback.py
BASE_PATH=/cinema SLOW_MBPS=4.3 .venv/bin/python tests/playback.py steady
```

## 许可证

项目源码采用 [MIT](LICENSE)。第三方依赖适用各自许可证。本仓库不包含电影、字幕、数据库、密钥或 FFmpeg 二进制文件。
