# Android

Back to [development.md](development.md).

The app talks to the pedal over Wi-Fi/Ethernet only: Bluetooth LE (btleplug) and USB serial are not built for Android.

## CI
`release.yml` has an `android` job (every tag, or a manual run with the `android` box ticked, optionally with the `desktop` box unticked). It installs the SDK and NDK 27, builds an APK for all four ABIs (JDK 17), signs it, uploads it as the `android-apk` workflow artifact and, on a tag, attaches it to the draft release. With the `ANDROID_KEYSTORE`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS` secrets it signs with your key; without them it uses a throwaway key (fine for test installs, but later builds cannot update it). The generated project lives in `app/src-tauri/gen/android` (committed; the job only runs `tauri android init` if it is missing).

## Building locally
One-time: `brew install --cask android-commandlinetools`, then
```bash
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools" "ndk;27.0.12077973"
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android i686-linux-android
```
Build (JDK 17 or newer; if `cargo` is Homebrew's, put `~/.rustup/toolchains/stable-aarch64-apple-darwin/bin` first on `PATH`):
```bash
export NDK_HOME=$ANDROID_HOME/ndk/27.0.12077973 JAVA_HOME=$(/usr/libexec/java_home -v 21)
cd app && pnpm tauri android build --apk --target aarch64 --ci
```
The output is an unsigned APK under `src-tauri/gen/android/app/build/outputs/apk/`. Sign it with `zipalign` and `apksigner` from `$ANDROID_HOME/build-tools/34.0.0` before installing (`adb install`).

## Known gaps
- Never run on a device or emulator yet (the APK has only been built in CI; nothing here is verified on Android).
- Not built for Android: Bluetooth, USB serial, MIDI input, the in-app updater and the TONE3000 sign-in (it opens the system browser; see [tone3000.md](tone3000.md)). Updates are manual (install a new APK, signed with the same key).
- mDNS discovery may need a Wi-Fi multicast lock on real devices (the manifest has the permissions; the lock is not taken). Entering the pedal's address by hand works regardless.

## MIDI bridge
Android has no MIDI input yet: `midir` has no Android backend, so the Settings > MIDI bridge reports that it is not available. It would need Android's MIDI API through a Kotlin or JNI plugin.
