# APK Creator

Open-source engine for turning a ZIP website, a single HTML file, or a live website URL into an Android APK. MIT licensed. No ads.

## Phase 1: local APK builds

Requirements: Node.js 20+, JDK 17, Android SDK Platform 35 / Build Tools 35.0.0, and Gradle 8.9+ on PATH. Set `ANDROID_HOME` or `ANDROID_SDK_ROOT`.

```bash
git clone https://github.com/zapchatappsupport-eng/apk-creator.git
cd apk-creator
npm install
npm run build
npm run build:apk
```

Edit `build-config.json`. `source.type` is `zip`, `html`, or `url`. ZIP must contain `index.html` at its root or in one top-level directory. The engine streams ZIP extraction to disk, rejects unsafe paths and symbolic links, and enforces expanded-size and file-count limits. HTML and ZIP source files default to a 1 GiB maximum. URL sources load live in WebView; the remote website's content is not subject to the upload-file limit. Relative source/logo/splash paths are resolved from the config file directory.

App package name is generated if empty. minSdk is fixed at 23 (Android 6.0). Optional logo accepts PNG/JPEG (5 MiB default maximum) and is resized for launcher densities. Splash modes: off/default/custom. Bar modes: color/fullscreen/fullscreen-nav/match-app. Permissions are opt-in; supported: camera, microphone, location, storage, notifications. The Android manifest includes only selected optional permissions (plus INTERNET). Android scoped-storage rules vary by OS version.

Output: `dist/apk-creator.apk`; override with `--output path/app.apk`, config with `--config path/config.json`.

### Local upload/extraction limits

The engine reads these environment variables (values are MiB except file count):

- `MAX_UPLOAD_MB=1024` — maximum HTML or ZIP file size.
- `MAX_LOGO_MB=5` — maximum PNG/JPG logo size.
- `MAX_UNZIPPED_MB=2048` — maximum total expanded ZIP content.
- `MAX_ZIP_FILES=20000` — maximum ZIP entries, including directories.

## GitHub Actions APK build

Go to Actions → Build APK → Run workflow on main. Keep the default `build-config.json` path for the repository sample, or supply another committed config path. Download the `apk-creator-apk` artifact from the completed run. It is a debug-signed APK.

The workflow also accepts an optional base64-encoded JSON config for the backend API. When provided, it uses a temporary workspace file and removes it after the job; the original manual config-path workflow remains available.

## Phase 2: backend API

The API accepts build configuration JSON or multipart file uploads, dispatches the existing GitHub Actions workflow, and exposes a status endpoint. Android compilation remains on GitHub-hosted runners; the API server does not need an Android SDK.

### Requirements and environment

- Node.js 20 or newer.
- A GitHub fine-grained personal access token restricted to this repository with **Actions: Read and write** and **Contents: Read and write** repository permissions. Contents permission is used to create temporary upload releases and publish APK releases.
- Set the variables in `.env` (copy from `.env.example`). `.env` is ignored by Git.

Required:
- `API_SECRET`: random secret of at least 32 characters. Clients send it as `Authorization: Bearer <API_SECRET>`.
- `GITHUB_TOKEN`: fine-grained token described above.

Defaults:
- `PORT=3000`
- `GITHUB_REPOSITORY=zapchatappsupport-eng/apk-creator`
- `GITHUB_WORKFLOW_FILE=build.yml`
- `GITHUB_REF=main`
- `MAX_UPLOAD_MB=1024` — streamed HTML/ZIP upload limit (1 GiB).
- `MAX_LOGO_MB=5` — streamed PNG/JPG logo limit (5 MiB).
- `MAX_UNZIPPED_MB=2048` — ZIP expanded-content limit (2 GiB).
- `MAX_ZIP_FILES=20000` — ZIP entry limit.
- `MAX_CONCURRENT_BUILDS=3` — maximum GitHub Actions builds dispatched at once (allowed range 1–20).
- `MAX_REQUESTS_PER_MINUTE=10` — build requests allowed per client IP per minute.

Optional:
- `CORS_ORIGIN`: exact origin of the browser frontend, e.g. `https://your-frontend.example`. Leave empty for server-to-server calls and local curl testing. Do not use `*` with an authenticated API.

### Start locally

```bash
cp .env.example .env
# Edit .env and set API_SECRET and GITHUB_TOKEN.
npm install
npm run start:api
```

The server listens on `http://localhost:3000` by default. Environment variables must be loaded by your shell/process manager; Node does not automatically read `.env` files. For example, on macOS/Linux you can run `set -a; . ./.env; set +a; npm run start:api`. Use your host's environment-variable/secrets settings in production.

### API endpoints

- `GET /health` — unauthenticated liveness check.
- `POST /api/build` — authenticated build request. JSON body: `{"config": <build-config-json>}`. For uploaded apps, use multipart/form-data with a `config` JSON field, a required `appFile` file field, and an optional `logo` file field. Returns HTTP 202 with a `requestId` and `statusUrl`.
- `GET /api/build/{requestId}` — authenticated status lookup. Returns queued/running/completed status, queue position, GitHub run URL, conclusion, and (on success) a public GitHub Release APK URL.

Example JSON URL build:

```bash
curl http://localhost:3000/health
curl -X POST http://localhost:3000/api/build \
  -H "Authorization: Bearer $API_SECRET" \
  -H "Content-Type: application/json" \
  --data-binary @build-request.json
```

Example multipart upload (the config file contains a complete build config with `source.type` set to `zip`):

```bash
curl -X POST http://localhost:3000/api/build \
  -H "Authorization: Bearer $API_SECRET" \
  -F 'config=<build-config-upload.json;type=application/json' \
  -F 'appFile=@my-website.zip' \
  -F 'logo=@my-logo.png'
```

The backend streams each incoming file to a temporary disk directory and enforces byte limits during the stream; it never buffers the whole upload in RAM. HTML and ZIP uploads default to 1 GiB (`MAX_UPLOAD_MB=1024`); the optional PNG/JPG logo defaults to 5 MiB (`MAX_LOGO_MB=5`). These limits can be changed with environment variables. ZIP uploads are checked for unsafe paths, symbolic links, excessive entry counts, and excessive declared expanded size before dispatch. The build engine then extracts entries one at a time to disk and enforces the expanded-size cap against actual decompressed bytes, protecting against ZIP bombs. Defaults are 2 GiB expanded and 20,000 entries.

Uploads are streamed from disk to a temporary draft GitHub Release asset because workflow-dispatch inputs cannot carry large files. The workflow downloads the assets, uses them from its temporary workspace, and deletes the temporary upload release and local workspace files even if the build fails. The backend deletes its local temporary upload directory after the release upload finishes. A successful APK is published as a public GitHub Release asset tagged `apk-{requestId}`. Since this repository is public, its `browser_download_url` works without GitHub login and is returned by `GET /api/build/{requestId}` as `downloadUrl`. The workflow keeps the 50 newest `apk-` releases and deletes older ones.

For JSON requests, `zip` and `html` sources must still be repository-relative paths committed to the selected branch. URL requests continue to use JSON and do not need an `appFile`; the remote website itself is not constrained by `MAX_UPLOAD_MB`.

### Configure limits for self-hosting

Set `MAX_UPLOAD_MB` and `MAX_LOGO_MB` in the backend host's environment. Also add matching GitHub Actions **repository variables** named `MAX_UPLOAD_MB`, `MAX_LOGO_MB`, `MAX_UNZIPPED_MB`, and `MAX_ZIP_FILES` if you want the runner-side engine limits changed; the workflow defaults to 1024, 5, 2048, and 20000 respectively. Keep the backend upload limits and workflow runner limits aligned.

### Security and operational notes

- Never commit `.env`, GitHub tokens, API secrets, keystores, or signing passwords.
- Never send `GITHUB_TOKEN` to a browser. Keep it only in the backend host's secret store.
- The API requires a 32+ character API secret, checks it with a constant-time comparison, validates build configuration, streams uploads to disk with per-file limits, validates file signatures, rejects ZIP-slip paths and ZIP symlinks, limits ZIP expansion and entry count, limits requests per client IP per minute, and caps the in-memory queue at 100 waiting requests (per server process). It dispatches up to `MAX_CONCURRENT_BUILDS` builds at once (default 3); additional requests wait in the queue. The rate limiter, queue, and concurrency counter are per process and reset on restart; run a single backend instance unless you add shared coordination.
- Deploy the API behind HTTPS. Configure a single exact `CORS_ORIGIN` if a browser frontend needs cross-origin access.
- The in-memory rate limit is per process and resets on restart; production deployments with multiple instances should add shared rate limiting and durable job tracking.
- GitHub release assets are temporary storage for uploaded files. The backend token needs Contents: Read and write; do not expose it to clients.

## Signing / notifications

Phase 1 builds debug APKs. Release signing is not enabled yet; when added, keystore material and passwords belong in GitHub Secrets only, never in Git. FCM is not configured in Phase 1: `ApkCreator.notify()` reports unsupported and `getFcmToken()` returns null rather than pretending push works.

## Android capabilities

The WebView enables JavaScript and DOM storage, HTML file selection, geolocation callbacks, camera/microphone WebChromeClient permission handling, download handoff, back navigation, safe external HTTP(S) links, and an offline page. Camera/mic capture requires the corresponding selected Android permission and a secure web origin. File selection uses Android's document picker.

## Security

Strict config validation, name/package sanitizing, HTML/ZIP/image size limits, ZIP-slip path checks, and shell-free Gradle invocation are included. Review any remote website before wrapping it; WebView does not make untrusted content safe.

## Layout

- `android-template/`: Kotlin WebView app.
- `engine/`: TypeScript config validation, source staging, icon generation, Gradle build.
- `backend/`: authenticated API that orchestrates GitHub Actions APK builds.
- `.github/workflows/build.yml`: manual and backend-triggered build, artifact upload.
- `docs/`: design notes.

See [CONTRIBUTING.md](CONTRIBUTING.md).
