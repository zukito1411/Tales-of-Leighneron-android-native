#!/usr/bin/env bash
set -euo pipefail

version=1000028
package=com.mernondna.rpg25d
lab=${RUNNER_TEMP:?}/leighneron-downloads
sdk=${ANDROID_HOME:?}
adb=("$sdk/platform-tools/adb" -s emulator-5558)
tools="$sdk/build-tools/36.0.0"
export ANDROID_AVD_HOME="$lab/avd"
apk="$lab/leighneron.apk"
appdata="/data/user/0/$package"
cache="$appdata/no_backup/game-assets-v1"
mkdir -p "$lab" "$ANDROID_AVD_HOME"

failed() {
  timeout 12 "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' 2>/dev/null | tail -100 || true
  timeout 12 "${adb[@]}" logcat -b crash -d 2>/dev/null | tail -40 || true
  if [ -s "$lab/screen.xml" ]; then
    python3 - "$lab/screen.xml" <<'PY' || true
import sys
from xml.etree.ElementTree import parse
for node in parse(sys.argv[1]).iter("node"):
    label = node.get("content-desc") or node.get("text")
    if label:
        print(node.get("class"), node.get("enabled"), node.get("clickable"), node.get("bounds"), label)
PY
  fi
}
trap failed ERR

start_game() {
  "${adb[@]}" logcat -c
  "${adb[@]}" shell am start -n "$package/com.tns.NativeScriptActivity"
}

find_button() {
  local label=$1
  timeout 15 "${adb[@]}" shell uiautomator dump /data/local/tmp/leighneron.xml >/dev/null &&
  timeout 8 "${adb[@]}" exec-out cat /data/local/tmp/leighneron.xml >"$lab/screen.xml" &&
  python3 - "$lab/screen.xml" "$label" <<'PY'
import re
import sys
from xml.etree.ElementTree import parse
root = parse(sys.argv[1]).getroot()
if root.get("rotation") not in ("1", "3"):
    sys.exit("Expected the game in landscape")
for node in root.iter("node"):
    if node.get("package") == "com.mernondna.rpg25d" and node.get("class", "").endswith("Button") and node.get("enabled") == "true" and sys.argv[2] in (node.get("content-desc"), node.get("text")):
        x0, y0, x1, y1 = map(int, re.findall(r"\d+", node.get("bounds")))
        if x1 > x0 and y1 > y0:
            print((x0+x1)//2, (y0+y1)//2)
            sys.exit(0)
sys.exit(1)
PY
}

tap_button() {
  local label=$1 point x y
  for _ in $(seq 1 10); do
    if point=$(find_button "$label"); then
      read -r x y <<< "$point"
      printf 'Tapping %s at %s,%s\n' "$label" "$x" "$y"
      "${adb[@]}" shell input tap "$x" "$y"
      return
    fi
    sleep 3
  done
  printf 'Missing button %s\n' "$label" >&2
  return 1
}

wait_for_log() {
  local target=$1 deadline=$((SECONDS + $2)) next_status=$((SECONDS + 35))
  local retries=0 point x y stage= previous= cached= previous_count=
  while ((SECONDS < deadline)); do
    timeout 12 "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' >"$lab/active.log"
    if grep -Fq "$target" "$lab/active.log"; then
      printf 'Reached %s\n' "$target"
      return
    fi
    if grep -Eq 'Fatal signal|FATAL EXCEPTION|\[android startup\]|Opening the world needs recovery' "$lab/active.log"; then break; fi
    stage=$(grep -F '[android artwork]' "$lab/active.log" | tail -1 || true)
    if [ -n "$stage" ] && [ "$stage" != "$previous" ]; then
      printf '%s\n' "$stage"
      previous=$stage
    fi
    if [ "${3:-}" = resume ] && ((SECONDS >= next_status && retries < 3)); then
      next_status=$((SECONDS + 35))
      cached=$("${adb[@]}" shell "ls -1 '$cache' 2>/dev/null | wc -l")
      printf 'Downloaded cache has %s files or partial archives so far.\n' "$cached"
      if [ "$cached" = "$previous_count" ] && point=$(find_button 'Resume download'); then
        read -r x y <<< "$point"
        "${adb[@]}" shell input tap "$x" "$y"
        retries=$((retries + 1))
        echo 'Resumed an interrupted download from the in-app screen'
      fi
      previous_count=$cached
    fi
    sleep 4
  done
  printf 'Android did not reach %s\n' "$target" >&2
  return 1
}

case "${1:?Pass a test phase}" in
  boot)
    "$sdk/cmdline-tools/latest/bin/sdkmanager" 'platform-tools' 'build-tools;36.0.0' 'emulator' 'system-images;android-35;google_apis;x86_64'
    sudo chmod 0666 /dev/kvm
    "$sdk/emulator/emulator" -accel-check
    printf 'no\n' | "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n leighneron-downloads -k 'system-images;android-35;google_apis;x86_64'
    cat >> "$ANDROID_AVD_HOME/leighneron-downloads.avd/config.ini" <<'AVD'
hw.lcd.width=600
hw.lcd.height=1080
hw.lcd.density=260
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader
disk.dataPartition.size=6442450944
AVD
    "$sdk/platform-tools/adb" start-server
    nohup "$sdk/emulator/emulator" @leighneron-downloads -port 5558 -accel on -cores 2 -memory 4096 \
      -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader -no-metrics \
      >"$lab/emulator.log" 2>&1 </dev/null &
    printf '%s\n' "$!" >"$lab/emulator.pid"
    timeout 150 "${adb[@]}" wait-for-device
    for _ in $(seq 1 75); do
      if [ "$("${adb[@]}" shell getprop sys.boot_completed)" = 1 ]; then break; fi
      sleep 2
    done
    test "$("${adb[@]}" shell getprop sys.boot_completed)" = 1
    "${adb[@]}" root
    timeout 45 "${adb[@]}" wait-for-device
    test "$("${adb[@]}" shell id -u)" = 0
    "${adb[@]}" shell input keyevent KEYCODE_WAKEUP
    "${adb[@]}" shell wm dismiss-keyguard
    "${adb[@]}" shell wm user-rotation lock 0
    "${adb[@]}" shell settings put secure immersive_mode_confirmations confirmed
    ;;
  install)
    tag="android-v0.2.0-build.$version"
    base=https://github.com/zukito1411/Tales-of-Leighneron-android-native/releases/download
    name=Tales-of-Leighneron-Native-Android.apk
    deadline=$((SECONDS + 710))
    until curl -fsSL --max-time 20 "$base/$tag/$name.sha256" -o "$lab/checksum" 2>/dev/null; do
      if ((SECONDS >= deadline)); then echo 'The signed APK release did not publish in time' >&2; exit 1; fi
      sleep 12
    done
    curl -fsSL --retry 3 --max-time 150 "$base/$tag/$name" -o "$apk"
    hash=$(awk '{print $1; exit}' "$lab/checksum")
    printf '%s  %s\n' "$hash" "$apk" | sha256sum -c -
    "$tools/aapt2" dump badging "$apk" >"$lab/apk-info"
    grep -Fq "package: name='$package' versionCode='$version'" "$lab/apk-info"
    if grep -q '^application-debuggable' "$lab/apk-info"; then
      echo 'Expected a production APK' >&2
      exit 1
    fi
    "$tools/apksigner" verify --print-certs "$apk" |
      grep -F 'f6038aae2de1869db6d35b09dd63a1a9fa94ec058d9788d526686036f43edd6f'
    timeout 120 "${adb[@]}" install --no-incremental "$apk"
    ;;
  download)
    start_game
    wait_for_log '[android] Waiting for game file download' 150
    tap_button 'Download game files'
    for _ in $(seq 1 8); do
      if "${adb[@]}" shell test -d "$cache"; then break; fi
      sleep 2
    done
    "${adb[@]}" shell test -d "$cache"
    wait_for_log '[android] Game menu mounted' 600 resume
    python3 - "$apk" "$cache" "$lab" <<'PY'
import json
from pathlib import Path
import sys
from zipfile import ZipFile
with ZipFile(sys.argv[1]) as apk:
    entries=json.loads(apk.read("assets/app/native-assets.json"))["files"]
cache, lab = sys.argv[2], Path(sys.argv[3])
digests=sorted({file["hash"] for file in entries.values()})
(lab/"files.sha256").write_text("".join(f"{digest}  {cache}/{digest}\n" for digest in digests))
(lab/"damage-hash").write_text(entries["assets/ui/actions/attack_warning.png"]["hash"]+"\n")
PY
    "${adb[@]}" push "$lab/files.sha256" /data/local/tmp/leighneron-files.sha256
    "${adb[@]}" shell sha256sum -c /data/local/tmp/leighneron-files.sha256 >"$lab/downloaded-checksums"
    printf 'The Android app downloaded and unpacked %s verified files.\n' "$(wc -l <"$lab/downloaded-checksums")"
    ;;
  repair)
    read -r digest <"$lab/damage-hash"
    "${adb[@]}" shell am force-stop "$package"
    original=$("${adb[@]}" shell stat -c %s "$cache/$digest")
    "${adb[@]}" shell "printf X | dd of='$cache/$digest' bs=1 count=1 conv=notrunc"
    test "$("${adb[@]}" shell stat -c %s "$cache/$digest")" = "$original"
    test "$("${adb[@]}" shell sha256sum "$cache/$digest" | awk '{print $1}')" != "$digest"
    start_game
    wait_for_log '[android] Waiting for game file download' 160
    tap_button 'Repair game files'
    wait_for_log '[android] Game menu mounted' 180 resume
    test "$("${adb[@]}" shell sha256sum "$cache/$digest" | awk '{print $1}')" = "$digest"
    echo 'The Android app repaired the damaged image and restored the landscape title menu.'
    ;;
  play)
    "${adb[@]}" shell cmd connectivity airplane-mode enable
    "${adb[@]}" shell svc wifi disable
    test "$("${adb[@]}" shell settings get global airplane_mode_on)" = 1
    "${adb[@]}" logcat -c
    tap_button 'Start New Game'
    wait_for_log '[android] World ready' 850
    "${adb[@]}" shell pidof "$package"
    key=$(printf '%s' 'mernondna-25d-save-v1' | base64 -w0)
    "${adb[@]}" exec-out cat "$appdata/files/game-storage/entry-$key" | jq -e '.version == 7 and .state.level >= 1' >/dev/null
    echo 'Start New Game rendered and saved the world offline with the assets downloaded by the app.'
    ;;
  cleanup)
    timeout 15 "${adb[@]}" emu kill >/dev/null 2>&1 || true
    if [ -f "$lab/emulator.pid" ]; then
      read -r pid <"$lab/emulator.pid"
      if [[ "$(ps -p "$pid" -o args= 2>/dev/null || true)" == *"@leighneron-downloads"* ]]; then
        kill "$pid" 2>/dev/null || true
      fi
    fi
    ;;
esac
