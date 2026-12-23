<p align="center"><img width="88" src="docs/logo.svg" alt="SoulStream"></p>

# SoulStream

[简体中文](README.md) · **English**

Watch your own movies together in two browsers. One Linux server hosts the library and keeps both viewers in sync. Each viewer chooses the original or a live transcode, volume and subtitle preferences independently. The interface is currently in Simplified Chinese.

![Two people watching Valley at Dusk](docs/room.png)

[Watch the short demo](docs/demo.gif) · [License](LICENSE)

## Run with Docker Compose

Download the [prebuilt release](https://github.com/ImSmallSao/SoulStream-OSS/releases/latest) in an empty directory on a Linux x86-64 host with Docker Compose installed.

```sh
curl -fL https://github.com/ImSmallSao/SoulStream-OSS/releases/latest/download/compose.yaml -o compose.yaml
docker compose up -d --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

Open [the local site](http://127.0.0.1:3000/) and sign in as `admin` using the generated password. For VAAPI support, also download compose.gpu.yaml from the matching source release.

### Build from source

From the project directory on a Linux x86-64 host with Docker and Compose installed, run the following commands. The first build requires internet access.

```sh
docker compose up -d --build --wait
docker compose exec -T soulstream cat /data/initial-admin.txt
```

Open [the local site](http://127.0.0.1:3000/), log in as `admin` with the generated password and change it. The password file is then deleted. Create an invitation code in the admin panel for your second viewer. Public registration is off by default.

Copy `.env.example` to `.env` to customize the service. Run `docker compose up -d --wait` after changes.

| Variable | Default | Purpose |
| --- | --- | --- |
| BIND_IP / PORT | 127.0.0.1 / 3000 | Host binding |
| MEDIA_PATH | ./media | Host directory mounted read-only at /media |
| BASE_PATH | / | Public path, for example /cinema |
| PROXY_STRIPS_PREFIX | false | Enable when a reverse proxy removes the public prefix |
| MAX_UPLOAD_SIZE_MB | 51200 | Maximum assembled upload size in MiB |
| HW_ACCEL | auto | Set to cpu to disable hardware acceleration |

For remote viewing use a private network or an HTTPS reverse proxy with WebSocket support. Forward the UI, api, socket.io and streams paths. Allow requests larger than 20 MiB. Only invite trusted users. All members share the library. A private room password controls room entry.

## Watch together

Import a folder from the server or upload a movie. To add external subtitles, select the video and its subtitle files together. External originals stay in place and must remain readable by the container. Moving them may require relinking.

Create a room and send the invitation link to your guest. Either viewer can pause. The host can grant seeking and hand over control on departure. Original playback depends on browser codecs. The live stream uses HLS up to 1080p SDR and reuses matching segments. Automatic quality selection can lower bitrate and frame rate on slow connections. Some Dolby Vision files lack a compatible base layer.

## Optional VAAPI

```sh
export RENDER_GID=$(stat -c %g /dev/dri/renderD128)
docker compose -f compose.yaml -f compose.gpu.yaml up -d --build --wait
```

Use the same two files for upgrades. To select another render node, set VAAPI_DEVICE and use its group ID. Stock FFmpeg attempts VAAPI for SDR and uses CPU tone mapping for HDR. Low-power CPUs may struggle with 4K HDR.

## Backups and development

The soul-data volume holds SQLite, the generated signing key, uploads and subtitle data. Stop the service before copying /data. Keep external originals, configuration and the previous version separately. Avoid `docker compose down -v` as it removes the volume. Restore into a fresh volume if a schema change requires rollback.

For a source build install Node.js 22, npm, FFmpeg with libx264, AAC, zscale and tonemap, and ffprobe. Native SQLite builds may require Python 3, make and g++.

```sh
npm ci --prefix server
npm ci --include=dev --prefix web
npm run build --prefix web
node --test tests/*.test.js
node server/server.js
```

The initial password is stored in data/initial-admin.txt. Use DATA_DIR for persistent state and MEDIA_DIR for external media. IMPORT_DIR enables optional automatic copying and is disabled by default. Keep these directories separate. FFMPEG_DIR selects a Jellyfin FFmpeg installation with tonemapx for live encoding.
