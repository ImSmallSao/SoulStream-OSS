<p align="center"><img width="88" src="docs/logo.svg" alt="SoulStream"></p>

# SoulStream

[简体中文](README.md) · **English**

Watch your own movies together in two browsers. One Linux server hosts the library and keeps both viewers in sync. Each viewer chooses the original or a live transcode, volume and subtitle preferences independently. The interface is currently in Simplified Chinese.

![Two people watching Valley at Dusk](docs/room.png)

[Watch the short demo](docs/demo.gif) · [License](LICENSE)

## Run with Docker Compose

### Build this checkout

Build from source to try this branch. Prebuilt images follow published releases.

From the project directory on a Linux x86-64 host with Docker and Compose installed, run the following commands. The first build requires internet access.

```sh
docker compose up -d --build --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

Open [the local site](http://127.0.0.1:3000/), log in as `admin` with the generated password and change it. The password file is then deleted. Create an invitation code in the admin panel for your second viewer. Public registration is off by default.

### Use the latest release

Download the [prebuilt release](https://github.com/ImSmallSao/SoulStream-OSS/releases/latest) in an empty directory on a Linux x86-64 host with Docker Compose installed.

```sh
curl -fL https://github.com/ImSmallSao/SoulStream-OSS/releases/latest/download/compose.yaml -o compose.yaml
docker compose up -d --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

Open [the local site](http://127.0.0.1:3000/) and sign in as `admin` using the generated password. For VAAPI support, also download compose.gpu.yaml from the matching source release.

## Configuration

Copy `.env.example` to `.env` to customize the service. Run `docker compose up -d --wait` after changes.

| Variable | Default | Purpose |
| --- | --- | --- |
| BIND_IP / PORT | 127.0.0.1 / 3000 | Host binding |
| MEDIA_PATH | ./media | Host directory mounted read-only at /media |
| BASE_PATH | / | Public path, for example /cinema |
| PROXY_STRIPS_PREFIX | false | Enable when a reverse proxy removes the public prefix |
| MAX_UPLOAD_SIZE_MB | 51200 | Maximum assembled upload size in MiB |
| HW_ACCEL | auto | Set to cpu to disable hardware acceleration |
| LIVE_MAX_WORKERS | 2 | Concurrent live HLS encoders, 1 or 2 |
| LIVE_CACHE_MIB | 224 | Completed segment cache, 32 to 1024 MiB |
| LIVE_PREFETCH_SECONDS | 88 | Target buffer ceiling including the player, 0 to 88 seconds. Below 4 disables prefetch |
| VAAPI_DEVICE | /dev/dri/renderD128 | Host render node for the GPU override |
| RENDER_GID | unset | Group ID for the GPU override |

For remote viewing use a private network or an HTTPS reverse proxy with WebSocket support. Forward the UI, api, socket.io and streams paths. Allow requests larger than 20 MiB. Only invite trusted users. All members share the library. A private room password controls room entry.

## Watch together

Import a folder from the server or upload a movie. To add external subtitles, select the video and its subtitle files together. External originals stay in place and must remain readable by the container. Moving them may require relinking.

The library can read local artwork and titles from matching NFO files. Each account saves its own resume position. Invite another account by username to create a room just for two. The guest can join from their home screen. Public and password rooms are also available.

By default, a buffering viewer can trigger a shared pause. Both players resume once they are ready at the same position. A manual pause cancels automatic resume. Either viewer can pause. The host can grant seeking and hand over control on departure. Original playback depends on browser codecs. The live stream uses HLS up to 1080p SDR and reuses matching segments. Automatic quality selection can lower bitrate and frame rate on slow connections. Some Dolby Vision files lack a compatible base layer.

## Tuning live playback

Matching segment requests share one encode. Different tiers can run in parallel and may converge under sustained load. The server adjusts prefetch based on playback and network feedback. A manual pause stops prefetch, and the last viewer leaving cancels outstanding work. Completed segments expire within 150 seconds.

On constrained machines try `LIVE_MAX_WORKERS=1`, `LIVE_CACHE_MIB=64` and `LIVE_PREFETCH_SECONDS=12`. Different tiers then queue for one encoder. Allow extra memory for FFmpeg, Node.js and uploads. Administrators can inspect cache hits, active jobs, hardware fallback and recent buffering events in the live transcoding panel.

## Optional VAAPI

```sh
export RENDER_GID=$(stat -c %g /dev/dri/renderD128)
docker compose -f compose.yaml -f compose.gpu.yaml up -d --build --wait
```

Use the same two files for upgrades. To select another render node, set VAAPI_DEVICE and use its group ID. Stock FFmpeg attempts VAAPI for SDR and uses CPU tone mapping for HDR. Low-power CPUs may struggle with 4K HDR.

## Backups and development

The soul-data volume holds SQLite, the generated signing key, uploads and subtitle data. Stop the service before copying /data. Keep external originals, configuration and the previous version separately. Avoid `docker compose down -v` as it removes the volume. Restore into a fresh volume if a schema change requires rollback.

To upgrade from v0.1.0, finish uploads and end active sessions before taking a backup. Keep the Compose project name, volume and media mount consistent. Run `docker compose up -d --build --wait` from the new checkout. Startup adds playback history and room settings to SQLite and indexes adjacent NFO files in batches. The first search waits for indexing to finish. Refresh both browsers to load the updated player and sync protocol.

For a source build install Node.js 22, npm, FFmpeg with libx264, AAC, zscale and tonemap, and ffprobe. Native SQLite builds may require Python 3, make and g++.

```sh
npm ci --prefix server
npm ci --include=dev --prefix web
npm run build --prefix web
node --test tests/*.test.js
node server/server.js
```

The initial password is stored in data/initial-admin.txt. Use DATA_DIR for persistent state and MEDIA_DIR for external media. IMPORT_DIR enables optional automatic copying and is disabled by default. Keep these directories separate. FFMPEG_DIR selects a Jellyfin FFmpeg installation with tonemapx for live encoding.

### Optional two-browser tests

After the web build, run the following commands. The tests create a temporary library and a synthetic clip, then use two isolated Chromium contexts. The last command limits the second browser to about 4.3 Mbps.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.txt
.venv/bin/python -m playwright install chromium
.venv/bin/python tests/playback.py
BASE_PATH=/cinema SLOW_MBPS=4.3 .venv/bin/python tests/playback.py steady
```
