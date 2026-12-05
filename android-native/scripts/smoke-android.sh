#!/usr/bin/env bash
set -euo pipefail

apk=${1:?Pass the APK to test}
sdk=${ANDROID_HOME:?Set ANDROID_HOME}
qa_root=$(mktemp -d)
serial=emulator-5558
package=com.mernondna.rpg25d
adb=("$sdk/platform-tools/adb" -s "$serial")
emulator_pid=
cleanup() {
  local result=$?
  if (( result != 0 )); then
    timeout 8 "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' 2>/dev/null | tail -100 || true
    timeout 8 "${adb[@]}" logcat -d -s 'ActivityManager:I' 'lmkd:I' 2>/dev/null | grep -F "$package" | tail -20 || true
    if [ -f "$qa_root/emulator.log" ]; then tail -45 "$qa_root/emulator.log"; fi
  fi
  if [ -n "$emulator_pid" ]; then
    kill "$emulator_pid" 2>/dev/null || true
    wait "$emulator_pid" 2>/dev/null || true
  fi
  rm -rf -- "$qa_root"
  exit "$result"
}
trap cleanup EXIT

sudo chmod 0666 /dev/kvm
"$sdk/emulator/emulator" -accel-check
image='system-images;android-35;google_apis;x86_64'
"$sdk/cmdline-tools/latest/bin/sdkmanager" "$image"
export ANDROID_AVD_HOME="$qa_root/avd"
mkdir -p "$ANDROID_AVD_HOME"
printf 'no\n' | "$sdk/cmdline-tools/latest/bin/avdmanager" create avd -n leighneron-smoke -k "$image"
cat >> "$ANDROID_AVD_HOME/leighneron-smoke.avd/config.ini" <<'AVD'
hw.lcd.width=600
hw.lcd.height=1080
hw.lcd.density=260
hw.gpu.enabled=yes
hw.gpu.mode=swiftshader
disk.dataPartition.size=4294967296
AVD
"$sdk/platform-tools/adb" start-server
"$sdk/emulator/emulator" @leighneron-smoke -port 5558 -accel on -cores 2 -memory 4096 \
  -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader -no-metrics \
  > "$qa_root/emulator.log" 2>&1 &
emulator_pid=$!

timeout 120 "${adb[@]}" wait-for-device
for _ in $(seq 1 90); do
  if [ "$("${adb[@]}" shell getprop sys.boot_completed)" = 1 ]; then break; fi
  sleep 2
done
test "$("${adb[@]}" shell getprop sys.boot_completed)" = 1
"${adb[@]}" shell input keyevent KEYCODE_WAKEUP
"${adb[@]}" shell wm dismiss-keyguard
"${adb[@]}" shell wm size 600x1080
"${adb[@]}" shell wm density 260
"${adb[@]}" shell svc data disable
"${adb[@]}" shell svc wifi disable
"${adb[@]}" install -t "$apk"

wait_for_log() {
  local message=$1
  local seconds=$2
  local deadline=$((SECONDS + seconds))
  local last_stage= stage=
  while (( SECONDS < deadline )); do
    "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' > "$qa_root/app.log"
    if grep -Fq "$message" "$qa_root/app.log"; then return; fi
    if grep -Eq 'FATAL EXCEPTION|\[android startup\]' "$qa_root/app.log"; then break; fi
    stage=$(grep -F '[android artwork]' "$qa_root/app.log" | tail -1 || true)
    if [ -n "$stage" ] && [ "$stage" != "$last_stage" ]; then
      printf '%s\n' "$stage"
      last_stage=$stage
    fi
    sleep 3
  done
  printf 'Android did not reach the expected screen or game state. Expected %s\n' "$message" >&2
  return 1
}

start_game() {
  "${adb[@]}" logcat -c
  "${adb[@]}" shell am start -n "$package/com.tns.NativeScriptActivity"
}

start_game
wait_for_log '[android] Waiting for game file download' 120
echo 'Verified the clean-install download prompt'

# The build already checked each archive and source file. Install the same
# source bytes into the test device's cache for an offline gameplay check.
"${adb[@]}" shell am force-stop "$package"
"${adb[@]}" shell "run-as $package mkdir -p no_backup/game-assets-v1"
uid=$("${adb[@]}" shell "run-as $package id -u" | tr -d '\r')
python3 - "$uid" <<'PY' | "${adb[@]}" shell -T "run-as $package tar -C no_backup/game-assets-v1 -xf -"
import json
import sys
import tarfile
from pathlib import Path

uid = int(sys.argv[1])
manifest = json.loads(Path("android-native/generated/native-assets.json").read_text())
written = set()
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
    for name, record in manifest["files"].items():
        digest = record["hash"]
        if digest in written:
            continue
        source = Path("public") / name
        entry = archive.gettarinfo(source, arcname=digest)
        entry.uid = entry.gid = uid
        entry.uname = entry.gname = ""
        with source.open("rb") as data:
            archive.addfile(entry, data)
        written.add(digest)
PY
start_game
wait_for_log '[android] Game menu mounted' 120
echo 'Opened the title menu offline from verified game files'
sleep 5
"${adb[@]}" shell input tap 300 866
wait_for_log '[android] World ready' 1200
echo 'Started a new game and rendered the first world frame offline'
