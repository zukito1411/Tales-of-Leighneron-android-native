# Tales of Leighneron 2.5D for Android

This repository backs up the standalone Android target and the shared game changes it uses. The native application uses NativeScript views, Android canvas and OpenGL ES. It retains the original Phaser simulation and Three.js presentation.

## Build the APK

Install Git, Node.js 24, Python 3.11 or newer, JDK 21, Android SDK platforms 35 and 36, Build Tools 35.0.1 and 36.0.0, Android SDK Platform-Tools, and Android Emulator. Set `JAVA_HOME` and `ANDROID_HOME`.

```sh
node prepare-native-source.mjs
cd game-source
npm ci
npm ci --prefix android-native
npm run build:apk --prefix android-native
```

The preparation script checks out the original game source and artwork at commit `39ef6bf62a90c5047b0b6c7a6c3e5399e2f954d8`, applies `shared-game.patch`, and adds the Android target. It writes to a new directory. Pass a directory name to prepare another checkout.

The local development APK is generated at `game-source/android-native/platforms/android/app/build/outputs/apk/debug/app-debug.apk`. The separate data packs are written to `game-source/android-native/asset-packs/`. GitHub Actions tests the release build in landscape, starts a new game offline, and verifies Continue after a process restart.

On first launch, choose **Download game files**. The app verifies the original download packs and reuses completed files if a download is interrupted. Play offline after installation.

## Signed Android releases

Builds from `main` publish the signed, non-debuggable APK and its SHA-256 checksum to [GitHub Releases](https://github.com/zukito1411/Tales-of-Leighneron-android-native/releases). The APK uses `com.mernondna.rpg25d`, checks the original Android release certificate, and uses the workflow run number plus 1,000,000 as its version code for in-place updates. First launch downloads the separate packs from [the original asset release](https://github.com/zukito1411/tales-of-leighneron-2-5d/releases/tag/leighneron-assets-v1).

Configure the original Leighneron release identity with the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` repository Actions secrets. The existing `ANDROID_25D_*` and `ANDROID_DEBUG_KEYSTORE_BASE64` secrets also work when they point to the original Leighneron key. The signing step checks the pinned certificate and verifies that the release APK is non-debuggable before publication.

Use Export Save Backup and Import Save Backup to transfer a journey. The browser edition builds separately in the [upstream repository](https://github.com/zukito1411/tales-of-leighneron-2-5d).
