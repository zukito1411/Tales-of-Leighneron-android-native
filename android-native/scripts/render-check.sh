#!/usr/bin/env bash
set -euo pipefail
lab="$RUNNER_TEMP/render-evidence"
mkdir -p "$lab"
sdk="$ANDROID_HOME"
adb=("$sdk/platform-tools/adb" -s emulator-5558)
package=com.mernondna.rpg25d
capture() {
  "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/app.log" || true
  "${adb[@]}" logcat -b crash -d >"$lab/crash.log" || true
  "${adb[@]}" shell dumpsys power >"$lab/power.txt" || true
  "${adb[@]}" shell dumpsys meminfo "$package" >"$lab/memory.txt" || true
  cat "$lab/app.log" | tail -70
  "${adb[@]}" exec-out screencap -p >"$lab/failure.png" || true
}
trap capture ERR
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
"${adb[@]}" root
timeout 40 "${adb[@]}" wait-for-device
"${adb[@]}" shell settings put secure immersive_mode_confirmations confirmed
"${adb[@]}" shell svc power stayon true
"${adb[@]}" shell settings put system screen_off_timeout 1800000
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
"${adb[@]}" shell am force-stop "$package"
"${adb[@]}" pull "/data/user/0/$package/files/app/bundle.mjs" "$lab/runtime.mjs" >/dev/null
python3 android-native/scripts/patch-runtime.py "$lab/runtime.mjs"
"${adb[@]}" push "$lab/runtime.mjs" "/data/user/0/$package/files/app/bundle.mjs" >/dev/null
owner=$("${adb[@]}" shell stat -c '%u:%g' "/data/user/0/$package")
label=$("${adb[@]}" shell ls -Zd "/data/user/0/$package" | awk '{print $1}')
"${adb[@]}" shell chown "$owner" "/data/user/0/$package/files/app/bundle.mjs"
"${adb[@]}" shell chcon "$label" "/data/user/0/$package/files/app/bundle.mjs"
"${adb[@]}" logcat -c
"${adb[@]}" shell am start -n com.mernondna.rpg25d/com.tns.NativeScriptActivity
for _ in $(seq 1 40); do
  "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/app.log"
  if grep -Fq '[render-check] finished' "$lab/app.log"; then break; fi
  if grep -Eq '\[render-check\] failed|Fatal signal|FATAL EXCEPTION' "$lab/app.log"; then cat "$lab/app.log"; exit 1; fi
  sleep 2
done
grep -Fq '[qa-ui] ready' "$lab/app.log"
cat "$lab/app.log" | tail -35
"${adb[@]}" exec-out screencap -p >"$lab/hud.png"
timeout 15 "${adb[@]}" shell uiautomator dump /data/local/tmp/render.xml >/dev/null || true
"${adb[@]}" exec-out cat /data/local/tmp/render.xml >"$lab/hud.xml" || true
grep -Fq '[render-check] finished' "$lab/app.log"

tap() {
  local label=$1
  for _ in $(seq 1 6); do
    "${adb[@]}" shell am broadcast -a com.mernondna.rpg25d.QA -p "$package" --es command click --es label "$label" >/dev/null
    sleep 1
    "${adb[@]}" logcat -d -s 'JS:V' >"$lab/ui.log"
    if grep -Fq "[qa-ui] clicked $label" "$lab/ui.log"; then return; fi
  done
  return 1
}

cache="/data/user/0/$package/no_backup/game-assets-v1"
owner=$("${adb[@]}" shell stat -c '%u:%g' "/data/user/0/$package")
label=$("${adb[@]}" shell ls -Zd "/data/user/0/$package" | awk '{print $1}')
"${adb[@]}" shell mkdir -p "$cache"
python3 - <<'PY' | "${adb[@]}" shell -T "tar -C $cache -xf -"
import json, sys, tarfile
from pathlib import Path
from zipfile import ZipFile
with ZipFile('signed/Tales-of-Leighneron-Native-Android.apk') as apk:
    manifest=json.loads(apk.read('assets/app/native-assets.json'))
written=set()
with tarfile.open(fileobj=sys.stdout.buffer,mode='w|') as archive:
    for path,entry in manifest['files'].items():
        digest=entry['hash']
        if digest in written:
            continue
        source=Path('game-source/public')/path
        with source.open('rb') as data:
            archive.addfile(archive.gettarinfo(source,arcname=digest),data)
        written.add(digest)
PY
"${adb[@]}" shell chown -R "$owner" "$cache"
"${adb[@]}" shell chcon -R "$label" "$cache"
"${adb[@]}" shell cmd connectivity airplane-mode enable
"${adb[@]}" shell svc wifi disable
tap 'Open Game'
sleep 5
tap 'Start New Game'
deadline=$((SECONDS + 850))
previous=
while ((SECONDS < deadline)); do
  "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/game.log"
  if grep -Fq '[android] World ready' "$lab/game.log"; then break; fi
  if grep -Eq 'Fatal signal|FATAL EXCEPTION|Opening the world needs recovery|\[android startup\]' "$lab/game.log"; then cat "$lab/game.log" | tail -80; exit 1; fi
  stage=$(grep -F '[android artwork]' "$lab/game.log" | tail -1 || true)
  if [ -n "$stage" ] && [ "$stage" != "$previous" ]; then printf '%s\n' "$stage"; previous=$stage; fi
  sleep 3
done
grep -Fq '[android] World ready' "$lab/game.log"
tap 'Skip scene · Esc'
for _ in $(seq 1 30); do
  "${adb[@]}" shell am broadcast -a com.mernondna.rpg25d.QA -p "$package" --es command state >/dev/null
  sleep 3
  "${adb[@]}" logcat -d -s 'JS:V' >"$lab/game.log"
  if grep -Fq '[qa-state] playable' "$lab/game.log"; then break; fi
done
grep -Fq '[qa-state] playable' "$lab/game.log"
sleep 15
"${adb[@]}" exec-out screencap -p >"$lab/world.png"
timeout 15 "${adb[@]}" shell uiautomator dump /data/local/tmp/world.xml >/dev/null || true
"${adb[@]}" exec-out cat /data/local/tmp/world.xml >"$lab/world.xml" || true
tap 'World Map'
sleep 5
"${adb[@]}" exec-out screencap -p >"$lab/map.png"
tap 'Regional Map'
sleep 15
"${adb[@]}" exec-out screencap -p >"$lab/regional-map.png"
tap 'Zoom in'
sleep 3
"${adb[@]}" exec-out screencap -p >"$lab/regional-zoom.png"
tap 'Close'
for label in 'Quest Journal' 'Bestiary and lore' 'Gear' 'Status'; do
  tap "$label"
  sleep 2
  tap 'Close'
done
"${adb[@]}" shell input swipe 180 450 215 410 1200
sleep 3
"${adb[@]}" exec-out screencap -p >"$lab/after-movement.png"
"${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/game.log"
grep -E '\[(world-check|qa-state|qa-perf|qa-ui)\]' "$lab/game.log" || true
echo 'Captured the rendered world, original map panel and native HUD.'
