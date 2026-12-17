# Phase 1 architecture

The CLI validates a strict JSON config with Zod, copies the Android template to a temporary directory, stages local assets or records a live URL, generates launcher density icons, injects only selected optional manifest permissions, and runs Gradle assembleDebug without shell interpolation.

Limits: single HTML 5 MiB; ZIP 50 MiB compressed / 200 MiB expanded; logo and custom splash 10 MiB. ZIP entry paths are normalized and traversal paths rejected.

## Deliberate Phase 1 limitations

FCM and token registration are not implemented until the backend phase. Release signing is not enabled. match-app currently uses the configured bar colors rather than extracting a site's theme color. Pull-to-refresh is not included in this minimal shell. Notifications and storage are reserved config selections; notification runtime behavior and broad legacy storage access are not claimed.