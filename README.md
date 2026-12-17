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

Edit `build-config.json`. `source.type` is `zip`, `html`, or `url`. ZIP must contain `index.html` at its root or in one top-level directory (50 MiB compressed / 200 MiB expanded max). HTML is limited to 5 MiB. URL must be HTTP(S) and loads live in WebView. Relative source/logo/splash paths are resolved from the config file directory.

App package name is generated if empty. minSdk is fixed at 23 (Android 6.0). Optional logo accepts PNG/JPEG/WebP (10 MiB max) and is resized for launcher densities. Splash modes: off/default/custom. Bar modes: color/fullscreen/fullscreen-nav/match-app. Permissions are opt-in; supported: camera, microphone, location, storage, notifications. The Android manifest includes only selected optional permissions (plus INTERNET). Android scoped-storage rules vary by OS version.

Output: `dist/apk-creator.apk`; override with `--output path/app.apk`, config with `--config path/config.json`.

## GitHub Actions APK build

Go to Actions → Build APK → Run workflow on main. Keep the default `build-config.json` path for the repository sample, or supply another committed config path. Download the `apk-creator-apk` artifact from the completed run. It is a debug-signed APK.

The workflow also accepts an optional base64-encoded JSON config for the backend API. When provided, it uses a temporary workspace file and removes it after the job; the original manual config-path workflow remains available.

## Phase 2: backend API

The API accepts build configuration JSON, dispatches the existing GitHub Actions workflow, and exposes a status endpoint. Android compilation remains on GitHub-hosted runners; the API server does not need an Android SDK.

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
- `POST /api/build` — authenticated build request. Body: `{"config": <build-config-json>}`. Returns HTTP 202 with a `requestId` and `statusUrl`.
- `GET /api/build/{requestId}` — authenticated status lookup. Returns queued/running/completed status, queue position, GitHub run URL, conclusion, and (on success) a public GitHub Release APK URL.

Example:

```bash
curl http://localhost:3000/health

curl -X POST http://localhost:3000/api/build \
  -H "Authorization: Bearer $API_SECRET" \
  -H "Content-Type: application/json" \
  --data-binary @build-request.json
```

Example `build-request.json`:

```json
{
  "config": {
    "source": {"type": "url", "value": "https://example.com"},
    "app": {"name": "Example Site", "logo": "", "packageName": "", "versionName": "1.0.0", "versionCode": 1, "minSdk": 23},
    "splash": {"mode": "default", "image": null},
    "bars": {"mode": "color", "top": "#000000", "bottom": "#000000"},
    "notifications": {"enabled": false},
    "permissions": []
  }
}
```

Poll the returned status URL with the same Bearer token. The workflow can take several minutes; the initial API response only means the dispatch was accepted, not that an APK has already been built.

For JSON requests, `zip` and `html` sources must still be repository-relative paths committed to the selected branch. For uploaded files, send `multipart/form-data` with a JSON `config` field and an `appFile` file field. Set `config.source.type` to `html` or `zip`; HTML is limited to 5 MiB, ZIP to 20 MiB compressed, and an optional `logo` file to 2 MiB (PNG/JPG only). ZIP entries are checked for path traversal and must contain `index.html`. Uploaded assets are stored in a short-lived draft release named `upload-<requestId>`, downloaded by the workflow, and deleted after the build. URL requests continue to use JSON and do not need an appFile.

### Security and operational notes

- Never commit `.env`, GitHub tokens, API secrets, keystores, or signing passwords.
- Never send `GITHUB_TOKEN` to a browser. Keep it only in the backend host's secret store.
- The API requires a 32+ character API secret, checks it with a constant-time comparison, validates build configuration, validates upload file types and sizes, rejects ZIP-slip paths, limits requests to 10 per minute per IP, and caps the in-memory queue at 20 waiting requests (per server process). The API runs one queued build at a time.
- Deploy the API behind HTTPS. Configure a single exact `CORS_ORIGIN` if a browser frontend needs cross-origin access.
- The in-memory rate limit is per process and resets on restart; production deployments with multiple instances should add shared rate limiting and durable job tracking.
- GitHub artifact download URLs require GitHub authentication for private repositories and expire according to GitHub's artifact retention policy.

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
