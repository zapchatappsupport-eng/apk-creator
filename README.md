# The APK Creator

A lightweight HTML/ZIP/website-to-Android-APK demo. The website UI is served by Vercel; each APK is built on a fresh GitHub Actions runner from the Android WebView template.

## Required Vercel environment variable

Set `GITHUB_TOKEN` for Production and Preview. It must be a fine-grained token scoped to this repository with **Contents: Read and write** and **Actions: Read and write**. Never expose this value to browser code or logs.

## Build flow

1. Vercel receives the upload and creates a temporary draft release.
2. Vercel dispatches `.github/workflows/build.yml`.
3. GitHub Actions prepares the Android project and runs Gradle.
4. The workflow publishes `app.apk` and removes the temporary source release.
