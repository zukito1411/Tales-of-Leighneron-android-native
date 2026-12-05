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
wait_for_log 'Optimizing atlases' 1100
capture_frame loading
wait_for_log '[android] World ready' 1000
sleep 18
capture_frame story
# Skip the original prologue with its upper-right Skip control.
"${adb[@]}" shell input tap 980 37
sleep 25
capture_frame world
# Collect the render/main thread stacks if the view is stuck.
pid=$("${adb[@]}" shell pidof "$package" | tr -d '\r')
timeout 12 "${adb[@]}" shell debuggerd -b "$pid" > "$qa_root/threads.txt" || true
sed -n '1,68p' "$qa_root/threads.txt"
"${adb[@]}" logcat -b crash -d | head -85 || true
"${adb[@]}" logcat -d -s 'JS:V' | tail -35
timeout 10 "${adb[@]}" shell uiautomator dump /data/local/tmp/world.xml || true
"${adb[@]}" shell cat /data/local/tmp/world.xml | cut -c1-10000 || true
python3 - "$qa_root" <<'PIXELS'
from PIL import Image
import sys
from pathlib import Path
root=Path(sys.argv[1])
im=Image.open(root/'loading.png').convert('RGB')
w,h=im.size
def gold(rgb):
    r,g,b=rgb
    return r>=174 and g>=130 and b>=58 and 8<=r-g<=55 and 40<=g-b<=91
fraction=max(sum(gold(im.getpixel((x,y))) for x in range(w//12,w*3//5)) / (w*3//5-w//12) for y in range(h*5//8,h-3))
print('Gold fill coverage:', fraction)
assert fraction>.80, 'Missing gold loading fill'
im=Image.open(root/'world.png').convert('RGB')
w,h=im.size
colors=im.crop((w*3//10,h//4,w*7//10,h*3//4)).resize((96,80)).quantize(colors=64).getcolors()
print('World colors and dominant share:',len(colors),max(count for count,_ in colors)/7680)
assert len(colors)>=16 and max(count for count,_ in colors)<6400, 'Blank world'
PIXELS
tap_menu_button 'Show menu buttons'
tap_menu_button 'Hide menu buttons'
capture_frame playable
