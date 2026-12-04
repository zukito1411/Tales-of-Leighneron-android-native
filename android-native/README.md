# Tales of Leighneron 2.5D for Android

This target builds a standalone Android app and separate shipping art and audio packs. It uses NativeScript views, native canvas and OpenGL ES. The shared Phaser simulation, Three.js presentation, React screens and save validation are built directly from `src/`.

## Build

Install Node.js 24, Python 3.11 or newer, JDK 21, Android platforms 35 and 36, and Build Tools 35.0.1 and 36.0.0. From the repository root:

```sh
npm ci
npm ci --prefix android-native
npm run build:apk --prefix android-native
```

The generated APK is under `android-native/platforms/android/app/build/outputs/apk/debug/`. The asset ZIPs are in `android-native/asset-packs/`. The game prompts for the original downloads on first launch and plays offline once they are verified.

A release must use the existing Android signing certificate and an increasing version code for `com.mernondna.rpg25d`.

Use Export Save Backup on the previous build and Import Save Backup on the native build to transfer a journey. The native build reads the shared save format and keeps a verified export in Android Downloads.

The existing browser target continues to build through `npm run build` at the repository root.
