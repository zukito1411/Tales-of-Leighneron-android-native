#!/usr/bin/env bash
set -euo pipefail

unsigned=${1:?Pass the unsigned release APK to test}
sdk=${ANDROID_HOME:?Set ANDROID_HOME}
qa_root=$(mktemp -d)
serial=emulator-5558
package=com.mernondna.rpg25d
adb=("$sdk/platform-tools/adb" -s "$serial")
tools="$sdk/build-tools/36.0.0"
emulator_pid=
cleanup() {
  local result=$?
  if (( result != 0 )); then
    timeout 8 "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' 2>/dev/null | tail -100 || true
    timeout 8 "${adb[@]}" logcat -b crash -d 2>/dev/null | tail -65 || true
    timeout 8 "${adb[@]}" logcat -d -s 'ActivityManager:I' 'lmkd:I' 2>/dev/null | grep -F "$package" | tail -20 || true
    if [ -f "$qa_root/screen.xml" ]; then
      python3 - "$qa_root/screen.xml" <<'PY' || true
import sys
import xml.etree.ElementTree as ET

for node in ET.parse(sys.argv[1]).iter("node"):
    label = node.get("content-desc") or node.get("text")
    if label:
        print(node.get("package"), node.get("enabled"), node.get("bounds"), label)
PY
    fi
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

# Exercise the real HUD commit independently of the long world preload.
# This modified APK only runs on this disposable emulator.
mkdir -p "$qa_root/source"
(cd "$qa_root/source" && unzip -q "$unsigned" assets/app/src_App_tsx.mjs assets/app/bundle.mjs)
python3 - "$qa_root/source/assets/app/src_App_tsx.mjs" <<'ISOLATE'
from pathlib import Path
import sys
p = Path(sys.argv[1])
s = p.read_text()
start = 'function GameCanvas({ onReady, onExit, onRetry, onTryAgain, retryAvailable }) {'
assert s.count(start) == 1
s=s.replace(start, start + """
    (0,node_modules_react.useEffect)(() => {setTimeout(() => {console.log('[qa] mounting original HUD');onReady();},1000);},[]);
    return null;
""")
p.write_text(s)
p=p.with_name('bundle.mjs')
s=p.read_text()
for marker, line in [
("function createNode(tag, props = {}) {", "console.log('[qa create]',tag,props.className);"),
("function update(node, previous, next) {", "console.log('[qa props]',node.localName,next.className);"),
("function append(parent, child) {", "console.log('[qa append]',parent.localName,parent.className,child.localName,child.className);"),
("function renderSvg(svg) {", "console.log('[qa svg]',svg.getAttribute('viewBox'));"),
("  resetAfterCommit() {", "console.log('[qa commit]');"),
]:
    assert s.count(marker)==1,(marker,s.count(marker))
    s=s.replace(marker,marker+line)
p.write_text(s)
ISOLATE
cp "$unsigned" "$qa_root/isolation.apk"
(cd "$qa_root/source" && zip -q "$qa_root/isolation.apk" assets/app/*.mjs)
unsigned="$qa_root/isolation.apk"

# Use the release variant with a throwaway certificate for the emulator.
# The publish job applies the private, pinned certificate separately.
"$tools/aapt2" dump badging "$unsigned" > "$qa_root/apk.txt"
grep -Fq "package: name='$package'" "$qa_root/apk.txt"
if grep -q '^application-debuggable' "$qa_root/apk.txt"; then
  echo 'The APK under test must be a release build.' >&2
  exit 1
fi
apk="$qa_root/test-release.apk"
keytool -genkeypair -keystore "$qa_root/test.jks" -alias emulator -keyalg RSA -keysize 2048 \
  -storepass emulator-test -dname CN=LeighneronEmulatorTest -validity 2 > /dev/null 2>&1
"$tools/apksigner" sign --ks "$qa_root/test.jks" --ks-key-alias emulator \
  --ks-pass pass:emulator-test --out "$apk" "$unsigned"

sudo chmod 0666 /dev/kvm
"$sdk/emulator/emulator" -accel-check
image='system-images;android-37.0;google_apis;x86_64'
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
"${adb[@]}" shell wm user-rotation lock 0
"${adb[@]}" shell svc data disable
"${adb[@]}" shell svc wifi disable
"${adb[@]}" root
timeout 30 "${adb[@]}" wait-for-device
test "$("${adb[@]}" shell id -u)" = 0
"${adb[@]}" install --no-incremental "$apk"

wait_for_log() {
  local message=$1
  local seconds=$2
  local deadline=$((SECONDS + seconds))
  local last_stage= stage=
  while (( SECONDS < deadline )); do
    "${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' > "$qa_root/app.log"
    if grep -Fq "$message" "$qa_root/app.log"; then return; fi
    if grep -Eq 'FATAL EXCEPTION|Fatal signal|\[android startup\]' "$qa_root/app.log"; then break; fi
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

screen() {
  "${adb[@]}" shell uiautomator dump /data/local/tmp/leighneron-screen.xml > /dev/null || return
  "${adb[@]}" exec-out cat /data/local/tmp/leighneron-screen.xml > "$qa_root/screen.xml"
}

tap_menu_button() {
  local name=$1 point action x y
  for _ in $(seq 1 8); do
    if screen && point=$(python3 - "$qa_root/screen.xml" "$name" <<'PY'
import re
import sys
import xml.etree.ElementTree as ET

root = ET.parse(sys.argv[1]).getroot()
if root.get("rotation") not in {"1", "3"}:
    sys.exit("Leighneron did not open in landscape")
nodes = list(root.iter("node"))
immersive_prompt = any(node.get("package") == "android" and node.get("text") == "Viewing full screen" for node in nodes)
for node in nodes:
    if node.get("enabled") != "true":
        continue
    labels = (node.get("content-desc"), node.get("text"))
    if immersive_prompt and node.get("package") == "android" and "Got it" in labels:
        action = "dismiss"
    elif not immersive_prompt and node.get("package") == "com.mernondna.rpg25d" and sys.argv[2] in labels:
        action = "select"
    else:
        continue
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds", "")))
    if x2 > x1 and y2 > y1:
        print(action, (x1 + x2) // 2, (y1 + y2) // 2)
        break
else:
    sys.exit(1)
PY
    ); then
      read -r action x y <<< "$point"
      "${adb[@]}" shell input tap "$x" "$y"
      if [[ "$action" == select ]]; then return; fi
    fi
    sleep 2
  done
  printf 'Could not find the enabled %s button in landscape.\n' "$name" >&2
  return 1
}

start_game
wait_for_log '[android] Waiting for game file download' 120
screen
grep -Eq 'rotation="[13]"' "$qa_root/screen.xml"
echo 'Verified the clean-install download prompt'

# The build already checked each archive and source file. Install the same
# source bytes into the test device's cache for an offline gameplay check.
"${adb[@]}" shell am force-stop "$package"
data_dir="/data/user/0/$package"
cache="$data_dir/no_backup/game-assets-v1"
owner=$("${adb[@]}" shell stat -c '%u:%g' "$data_dir")
label=$("${adb[@]}" shell ls -Zd "$data_dir/no_backup" | awk '{print $1}')
"${adb[@]}" shell mkdir -p "$cache"
python3 - <<'PY' | "${adb[@]}" shell -T "tar -C $cache -xf -"
import json
import sys
import tarfile
from pathlib import Path

manifest = json.loads(Path("android-native/generated/native-assets.json").read_text())
written = set()
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|") as archive:
    for name, record in manifest["files"].items():
        digest = record["hash"]
        if digest in written:
            continue
        source = Path("public") / name
        entry = archive.gettarinfo(source, arcname=digest)
        with source.open("rb") as data:
            archive.addfile(entry, data)
        written.add(digest)
PY
"${adb[@]}" shell chown -R "$owner" "$cache"
"${adb[@]}" shell chcon -R "$label" "$cache"
start_game
wait_for_log '[android] Game menu mounted' 120
echo 'Opened the title menu offline from verified game files'
tap_menu_button 'Start New Game'
capture_frame(){
  "${adb[@]}" exec-out screencap -p > "$qa_root/$1.png"
  python3 - "$qa_root/$1.png" "$1" <<'PYFRAME'
import base64, io, sys
from PIL import Image
image=Image.open(sys.argv[1]).convert('RGB')
image.thumbnail((640,360))
image.save(buffer:=io.BytesIO(),format='JPEG',quality=80)
print('QA_IMAGE_'+sys.argv[2]+' '+base64.b64encode(buffer.getvalue()).decode())
PYFRAME
}
sleep 18
capture_frame hud
"${adb[@]}" logcat -d -s 'JS:V' 'AndroidRuntime:E' 'libc:F' | tail -130
timeout 10 "${adb[@]}" shell uiautomator dump /data/local/tmp/hud.xml || true
"${adb[@]}" shell cat /data/local/tmp/hud.xml | cut -c1-16000 || true

"${adb[@]}" logcat -b crash -d | head -140 || true
"${adb[@]}" logcat -d | grep -Ei 'panicked|abort message|JNI DETECTED|nativescript|\[qa|F DEBUG' | tail -180 || true
"${adb[@]}" shell pidof "$package"
