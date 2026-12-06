#!/usr/bin/env bash
set -euo pipefail
lab="$RUNNER_TEMP/render-evidence"
mkdir -p "$lab"
sdk="$ANDROID_HOME"
adb=("$sdk/platform-tools/adb" -s emulator-5558)
export ANDROID_AVD_HOME="$RUNNER_TEMP/render-avd"
mkdir -p "$ANDROID_AVD_HOME"
"$sdk/cmdline-tools/latest/bin/sdkmanager" 'emulator' 'platform-tools' 'system-images;android-35;google_apis;x86_64'
sudo chmod 0666 /dev/kvm
printf 'no\n' | "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n render -k 'system-images;android-35;google_apis;x86_64'
cat >> "$ANDROID_AVD_HOME/render.avd/config.ini" <<'AVD'
hw.lcd.width=600
hw.lcd.height=1080
hw.lcd.density=260
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader
AVD
nohup "$sdk/emulator/emulator" @render -port 5558 -accel on -cores 2 -memory 4096 \
  -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader -no-metrics \
  >"$lab/emulator.log" 2>&1 </dev/null &
timeout 150 "${adb[@]}" wait-for-device
for _ in $(seq 1 60); do
  if [ "$("${adb[@]}" shell getprop sys.boot_completed)" = 1 ]; then break; fi
  sleep 2
done
test "$("${adb[@]}" shell getprop sys.boot_completed)" = 1
"${adb[@]}" shell settings put secure immersive_mode_confirmations confirmed
"${adb[@]}" shell wm dismiss-keyguard
"${adb[@]}" install --no-incremental signed/Tales-of-Leighneron-Native-Android.apk
"${adb[@]}" logcat -c
"${adb[@]}" shell am start -n com.mernondna.rpg25d/com.tns.NativeScriptActivity
for _ in $(seq 1 50); do
  "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/app.log"
  if grep -Fq '[render-check] finished' "$lab/app.log"; then break; fi
  if grep -Eq '\[render-check\] failed|Fatal signal|FATAL EXCEPTION' "$lab/app.log"; then cat "$lab/app.log"; exit 1; fi
  sleep 3
done
cat "$lab/app.log" | tail -35
"${adb[@]}" exec-out screencap -p >"$lab/hud.png"
timeout 15 "${adb[@]}" shell uiautomator dump /data/local/tmp/render.xml >/dev/null || true
"${adb[@]}" exec-out cat /data/local/tmp/render.xml >"$lab/hud.xml" || true
grep -Fq '[render-check] finished' "$lab/app.log"
