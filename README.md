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

Edit `build-config.json`. `source.type` is `zip`, `html`, or `url`. ZIP must contain `index.html` at its root or in one top-level directory. The engine streams ZIP extraction to disk, rejects unsafe paths and symbolic links, and enforces expanded-size and file-count limits. HTML and ZIP source files default to a 50 MiB maximum. URL sources load live in WebView; the remote website's content is not subject to the upload-file limit. Relative source/logo/splash paths are resolved from the config file directory.

App package name is generated if empty. minSdk is fixed at 23 (Android 6.0). Optional logo accepts PNG/JPEG (5 MiB default maximum) and is resized for launcher densities. Splash modes: off/default/custom. Bar modes: color/fullscreen/fullscreen-nav/match-app. Permissions are opt-in; supported: camera, microphone, location, storage, notifications. The Android manifest includes only selected optional permissions (plus INTERNET). Android scoped-storage rules vary by OS version.

Output: `dist/apk-creator.apk`; override with `--output path/app.apk`, config with `--config path/config.json`.

### Local upload/extraction limits

The engine reads these environment variables (values are MiB except file count):

- `MAX_UPLOAD_MB=50` — maximum HTML or ZIP file size (50 MiB).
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
- `GITHUB_TOKEN`: fine-grained token described above.
- `FIREBASE_SERVICE_ACCOUNT_JSON`: optional Firebase service-account JSON (one-line JSON) for automatic APK build-complete / build-failed push notifications. Create a service account for the same Firebase project used by the Android app and keep this value only in Render secrets; never commit it or put it in the app. Required by the backend to dispatch GitHub Actions and manage upload/APK releases.
- `API_SECRET`: optional for public builds; keep a random 32+ character value only for protected `/api/admin/*` routes when admin management endpoints are enabled. Never put it in browser code.

Defaults:
- `PORT=3000`
- `GITHUB_REPOSITORY=zapchatappsupport-eng/apk-creator`
- `GITHUB_WORKFLOW_FILE=build.yml`
- `GITHUB_REF=main`
- `MAX_UPLOAD_MB=50` — streamed HTML/ZIP upload limit (50 MiB).
- `MAX_LOGO_MB=5` — streamed PNG/JPG logo limit (5 MiB).
- `MAX_UNZIPPED_MB=2048` — ZIP expanded-content limit (2 GiB).
- `MAX_ZIP_FILES=20000` — ZIP entry limit.
- `MAX_CONCURRENT_BUILDS=3` — maximum GitHub Actions builds dispatched at once (allowed range 1–20).
- `MAX_REQUESTS_PER_MINUTE=10` — build submissions allowed per client IP per minute.
- `MAX_BUILDS_PER_IP_PER_DAY=10` — accepted build submissions per client IP per UTC day.
- `MAX_STATUS_REQUESTS_PER_MINUTE=120` — public status polls allowed per client IP per minute.

Optional:
- `CORS_ORIGIN`: optional comma-separated exact browser origins. Leave blank when using the test page served by Render itself or a separate Vercel download-only landing page. Set it only when a browser page on another origin calls the Render API; do not include URL paths.

### Start locally

```bash
cp .env.example .env
# Edit .env and set GITHUB_TOKEN; API_SECRET is only for admin routes.
npm install
npm run start:api
```

The server listens on `http://localhost:3000` by default. Open `GET /` for the simple phone-friendly test page. Environment variables must be loaded by your shell/process manager; Node does not automatically read `.env` files. For example, on macOS/Linux you can run `set -a; . ./.env; set +a; npm run start:api`. Use your host's environment-variable/secrets settings in production.

### Deploy on Render (phone-friendly)

1. In Render, choose **New → Web Service**, connect this GitHub repository, and select branch `main`.
2. Runtime: **Node**. Build command: `npm install`. Start command: `npm run start:api`. Health check path: `/health`.
3. Add these environment variables in Render (do not add secrets to Vercel/browser code):
   - `GITHUB_TOKEN`: repository-scoped fine-grained token with Actions Read/Write and Contents Read/Write.
   - `GITHUB_REPOSITORY=zapchatappsupport-eng/apk-creator`
   - `GITHUB_WORKFLOW_FILE=build.yml`
   - `GITHUB_REF=main`
   - `MAX_UPLOAD_MB=50`, `MAX_LOGO_MB=5`, `MAX_UNZIPPED_MB=2048`, `MAX_ZIP_FILES=20000`
   - `MAX_CONCURRENT_BUILDS=3`, `MAX_REQUESTS_PER_MINUTE=10`, `MAX_BUILDS_PER_IP_PER_DAY=10`, `MAX_STATUS_REQUESTS_PER_MINUTE=120`
   - `CORS_ORIGIN` can be left blank for the Render-hosted test page. Set exact origins only if another website directly calls the API.
   - `API_SECRET` is optional until protected admin routes are enabled. If set, keep it only in Render's environment.
4. Do not set `PORT`; Render supplies it. After deploy, open the Render service URL to use the test page at `/`.
5. In the Vercel frontend, call the Render URL directly for both `POST /api/build` and status polling. For HTML/ZIP, send `FormData` with `config`, `appFile`, and optional `logo`; do not route file uploads through a Vercel function.

The current per-IP counters, daily cap, queue, and concurrency tracking are in-memory and reset when the Render process restarts. Keep one backend instance for this version. Render free instances may sleep when idle, and large uploads should be tested progressively against the host's request/body limits.

### API endpoints

- `GET /` — plain phone-friendly test page. Choose HTML, ZIP, or URL, enter an app name, optionally attach a PNG/JPG logo, and create an APK.
- `GET /health` — unauthenticated liveness check.
- `POST /api/build` — public build request; no `API_SECRET` or Authorization header. JSON body: `{"config": <build-config-json>}`. For uploaded apps, use multipart/form-data with a `config` JSON field, a required `appFile` file field, and an optional `logo` file field. Returns HTTP 202 with a `requestId` and `statusUrl`.
- `GET /api/build/{requestId}` — public status lookup; no secret required. Returns queued/running/completed status, queue position, GitHub run URL, conclusion, and public APK URL.
- `/api/admin/*` — reserved for admin-only operations; requires `Authorization: Bearer <API_SECRET>`. Current build/status endpoints are public.

Example JSON URL build:

```bash
curl http://localhost:3000/health
curl -X POST http://localhost:3000/api/build \
  -H "Content-Type: application/json" \
  --data-binary @build-request.json
```

Example multipart upload (the config file contains a complete build config with `source.type` set to `zip`):

```bash
curl -X POST http://localhost:3000/api/build \
  -F 'config=<build-config-upload.json;type=application/json' \
  -F 'appFile=@my-website.zip' \
  -F 'logo=@my-logo.png'
```

The backend streams each incoming file to a temporary disk directory and enforces byte limits during the stream; it never buffers the whole upload in RAM. HTML and ZIP uploads default to 50 MiB (`MAX_UPLOAD_MB=50`); the optional PNG/JPG logo defaults to 5 MiB (`MAX_LOGO_MB=5`). These limits can be changed with environment variables. ZIP uploads are checked for unsafe paths, symbolic links, excessive entry counts, and excessive declared expanded size before dispatch. The build engine then extracts entries one at a time to disk and enforces the expanded-size cap against actual decompressed bytes, protecting against ZIP bombs. Defaults are 2 GiB expanded and 20,000 entries.

Uploads are streamed from disk to a temporary draft GitHub Release asset because workflow-dispatch inputs cannot carry large files. The workflow downloads the assets, uses them from its temporary workspace, and deletes the temporary upload release and local workspace files even if the build fails. The backend deletes its local temporary upload directory after the release upload finishes. A successful APK is published as a public GitHub Release asset tagged `apk-{requestId}`. Since this repository is public, its `browser_download_url` works without GitHub login and is returned by `GET /api/build/{requestId}` as `downloadUrl`. The workflow keeps the 50 newest `apk-` releases and deletes older ones.

For JSON requests, `zip` and `html` sources must still be repository-relative paths committed to the selected branch. URL requests continue to use JSON and do not need an `appFile`; the remote website itself is not constrained by `MAX_UPLOAD_MB`.


### Vercel MCP connector and per-user keys

The Vercel project exposes the shared connector URL at `https://theapkcreator.vercel.app/mcp` and rewrites it to the `api/mcp.js` function. A signed-in Android user can generate a unique key in the account dashboard. The app stores only the SHA-256 hash in that user's `users/{uid}/mcpKeys/current` Firestore document; the raw key is shown once. Regenerating the key replaces the previous hash.

Required Vercel Production environment variables:
- `FIREBASE_SERVICE_ACCOUNT_JSON`: one-line Firebase Admin service-account JSON for the same Firebase project. Keep it in Vercel's encrypted environment variables only.
- `APK_CREATOR_BACKEND_URL`: the HTTPS base URL of the deployed Node backend (the Render Web Service URL). The Android app fetches this setting automatically from `/api/config`; users do not enter a backend URL.
- `MCP_PROXY_SECRET`: a random secret of at least 32 characters. Set the exact same value in Vercel and the Render backend; it prevents clients from bypassing per-user MCP authentication by calling the backend directly.

Publish `firebase/firestore.rules` to the Firebase project so each signed-in user can manage only their own MCP key document. The MCP function checks the presented Bearer key against the stored hash and verifies ownership of build IDs before allowing status/download lookups. MCP clients must send `Authorization: Bearer <user-api-key>` (or `X-API-Key`). Opening `/mcp` in a browser shows the key verification page; verifying there does not automatically configure the external MCP client, which must also be given the same key through its authentication settings.

The Vercel MCP function proxies tool calls to the Node backend. The backend must be deployed and reachable before build tools can run. Set `MCP_PROXY_SECRET` in the Render backend environment as well. Do not expose the Firebase service account, proxy secret, or GitHub token in the Android app or browser.

### MCP endpoint

The backend also exposes a JSON-RPC MCP endpoint at `POST /api/mcp`. It supports `initialize`, `tools/list`, and `tools/call` with these tools:

- `create_apk_build` — submit a validated build config. URL sources and repository-relative committed HTML/ZIP sources work through this tool; local file uploads should use the normal multipart `POST /api/build` endpoint.
- `get_build_status` — retrieve queue/build status and the GitHub Actions run URL by request ID.
- `get_apk_download` — retrieve the public `app.apk` download URL after a successful build.

The download tool returns the actual public APK asset URL rather than embedding a large APK binary in the JSON-RPC response. The same URL can be opened or downloaded by the MCP client.

### Configure limits for self-hosting

Set `MAX_UPLOAD_MB` and `MAX_LOGO_MB` in the backend host's environment. Also add matching GitHub Actions **repository variables** named `MAX_UPLOAD_MB`, `MAX_LOGO_MB`, `MAX_UNZIPPED_MB`, and `MAX_ZIP_FILES` if you want the runner-side engine limits changed; the workflow defaults to 50, 5, 2048, and 20000 respectively. Keep the backend upload limits and workflow runner limits aligned.

### Security and operational notes

- Never commit `.env`, GitHub tokens, API secrets, keystores, or signing passwords.
- Never send `GITHUB_TOKEN` to a browser. Keep it only in the backend host's secret store.
- Public build and status endpoints do not require `API_SECRET`. They enforce per-IP minute limits, a configurable daily build cap, upload/logo/ZIP limits, and build concurrency/queue limits. The API secret is reserved for `/api/admin/*` management routes and must never be exposed to browser code. Uploads are streamed to disk with per-file limits; file signatures are checked; ZIP-slip paths and ZIP symlinks are rejected; the in-memory queue is capped at 100 waiting requests (per server process). It dispatches up to `MAX_CONCURRENT_BUILDS` builds at once (default 3); additional requests wait in the queue. The rate limiter, queue, and concurrency counter are per process and reset on restart; run a single backend instance unless you add shared coordination.
- Deploy the API behind HTTPS. Set `CORS_ORIGIN` to a comma-separated allowlist of exact Vercel frontend origins. Browser uploads should use the Render backend URL directly; do not proxy large upload bodies through Vercel.
- Per-IP minute counters, daily build counters, the queue, and concurrency tracking are in memory per process and reset on restart. Use one backend instance for this implementation; multiple instances need shared rate limiting, daily counters, queue coordination, and durable job tracking.
- GitHub release assets are temporary storage for uploaded files. The backend token needs Contents: Read and write; do not expose it to clients.

## Signing / notifications

Phase 1 builds debug APKs. Release signing is not enabled yet; when added, keystore material and passwords belong in GitHub Secrets only, never in Git. The Creator Android app registers an FCM device token after Google sign-in and can display incoming push messages. For automatic build-complete / build-failed notifications, configure `FIREBASE_SERVICE_ACCOUNT_JSON` in the Render backend environment; the app sends its current FCM token with each build request. Firestore device-token sync uses `firebase/firestore.rules`; publish those rules in the Firebase Console if you want device tokens mirrored to Firestore. If the service-account variable is absent, builds still work but automatic push delivery is disabled. The generated WebView apps do not yet have their own FCM integration: `ApkCreator.notify()` reports unsupported and `getFcmToken()` returns null.

## Android capabilities

The WebView enables JavaScript and DOM storage, HTML file selection, geolocation callbacks, camera/microphone WebChromeClient permission handling, download handoff, back navigation, safe external HTTP(S) links, and an offline page. Camera/mic capture requires the corresponding selected Android permission and a secure web origin. File selection uses Android's document picker.

## Security

Strict config validation, name/package sanitizing, HTML/ZIP/image size limits, ZIP-slip path checks, and shell-free Gradle invocation are included. Review any remote website before wrapping it; WebView does not make untrusted content safe.

## Layout

- `android-template/`: Kotlin WebView app.
- `engine/`: TypeScript config validation, source staging, icon generation, Gradle build.
- `backend/`: public build/status API with a protected admin route boundary, orchestrating GitHub Actions APK builds.
- `.github/workflows/build.yml`: manual and backend-triggered build, artifact upload.
- `docs/`: design notes.

See [CONTRIBUTING.md](CONTRIBUTING.md).
