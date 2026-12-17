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

## GitHub Actions

Go to Actions → Build APK → Run workflow on main. Choose the config path or keep `build-config.json`. Download the `apk-creator-apk` artifact from the completed run. It is a debug-signed APK.

## Signing / notifications

Phase 1 builds debug APKs. Release signing is not enabled yet; when added, keystore material and passwords belong in GitHub Secrets only, never in Git. FCM is not configured in Phase 1: `ApkCreator.notify()` reports unsupported and `getFcmToken()` returns null rather than pretending push works.

## Android capabilities

The WebView enables JavaScript and DOM storage, HTML file selection, geolocation callbacks, camera/microphone WebChromeClient permission handling, download handoff, back navigation, safe external HTTP(S) links, and an offline page. Camera/mic capture requires the corresponding selected Android permission and a secure web origin. File selection uses Android's document picker.

## Security

Strict config validation, name/package sanitizing, HTML/ZIP/image size limits, ZIP-slip path checks, and shell-free Gradle invocation are included. Review any remote website before wrapping it; WebView does not make untrusted content safe.

## Layout

- `android-template/`: Kotlin WebView app.
- `engine/`: TypeScript config validation, source staging, icon generation, Gradle build.
- `.github/workflows/build.yml`: manual build and APK artifact upload.
- `docs/`: design notes.

Backend API, MCP server, and full web UI are planned for later phases. See [CONTRIBUTING.md](CONTRIBUTING.md).