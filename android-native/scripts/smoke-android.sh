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
evidence="${RUNNER_TEMP:-/tmp}/android-startup-evidence"
mkdir -p "$evidence"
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
  timeout 10 "${adb[@]}" exec-out screencap -p > "$evidence/final.png" 2>/dev/null || true
  cp "$qa_root/"*.log "$qa_root/"*.png "$qa_root/"*.xml "$evidence/" 2>/dev/null || true
  if [ -n "$emulator_pid" ]; then
    kill "$emulator_pid" 2>/dev/null || true
    wait "$emulator_pid" 2>/dev/null || true
  fi
  rm -rf -- "$qa_root"
  exit "$result"
}
trap cleanup EXIT

# Each Actions job runs on a fresh host with its own Android SDK installation.
timeout -k 15 360 "$sdk/cmdline-tools/latest/bin/sdkmanager" 'emulator' 'platform-tools' 'build-tools;36.0.0'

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
timeout -k 15 360 "$sdk/cmdline-tools/latest/bin/sdkmanager" "$image"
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
"${adb[@]}" shell settings put secure immersive_mode_confirmations confirmed
"${adb[@]}" shell svc power stayon true
"${adb[@]}" shell settings put system screen_off_timeout 3600000
"${adb[@]}" shell svc data disable
"${adb[@]}" shell svc wifi disable
for attempt in 1 2 3; do "${adb[@]}" root && break; sleep 3; done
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
  timeout 12 "${adb[@]}" shell uiautomator dump /data/local/tmp/leighneron-screen.xml > /dev/null || return
  "${adb[@]}" exec-out cat /data/local/tmp/leighneron-screen.xml > "$qa_root/screen.xml"
}

tap_menu_button() {
  local name=$1 point action x y
  local match_mode=${2:-exact}
  local deadline=$((SECONDS + 180))
  while (( SECONDS < deadline )); do
    if screen && point=$(python3 - "$qa_root/screen.xml" "$name" "$match_mode" <<'PY'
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
    elif not immersive_prompt and node.get("package") == "com.mernondna.rpg25d" and (sys.argv[2] in labels or sys.argv[3] == 'prefix' and any(label and label.startswith(sys.argv[2]) for label in labels)):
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

wait_for_log 'Optimizing atlases' 850
"${adb[@]}" exec-out screencap -p > "$qa_root/loading.png"
wait_for_log '[android] World ready' 850
# A slow first GPU frame can delay the separate story-image decode.
for attempt in $(seq 1 30); do
  sleep 2
  "${adb[@]}" exec-out screencap -p > "$qa_root/story.png"
  if python3 - "$qa_root/story.png" <<'STORY'
from PIL import Image
import sys
im=Image.open(sys.argv[1]).convert('RGB');w,h=im.size
colors=im.crop((w*.03,h*.2,w*.28,h*.75)).resize((96,80)).quantize(colors=64).getcolors()
sys.exit(0 if len(colors)>=16 and max(n for n,_ in colors)<6450 else 1)
STORY
  then break; fi
done
# Tap the original Skip control using the emulator's fixed landscape viewport.
"${adb[@]}" shell input tap 980 38
# The original return transition waits for visible terrain before enabling HUD.
tap_menu_button 'World Map'
sleep 3
"${adb[@]}" exec-out screencap -p > "$qa_root/map.png"
screen
cp "$qa_root/screen.xml" "$qa_root/map.xml"
python3 - "$qa_root/map.xml" <<'LABELS'
import re, sys
import xml.etree.ElementTree as ET
nodes=list(ET.parse(sys.argv[1]).iter('node'))
for name in ('Highmere', 'Oakmere'):
    labels=[n for n in nodes if n.get('text') == name]
    assert labels, name+' destination is missing'
    assert any((lambda b:b[2]-b[0]>=30 and b[3]-b[1]>=10)(list(map(int,re.findall(r'\d+',n.get('bounds',''))))) for n in labels), name+' destination text is clipped'
print('Destination labels have readable native bounds')
LABELS
tap_menu_button Highmere prefix
sleep 2
"${adb[@]}" exec-out screencap -p > "$qa_root/destination.png"
tap_menu_button Cancel
tap_menu_button Close
sleep 3
"${adb[@]}" exec-out screencap -p > "$qa_root/world.png"
python3 - "$qa_root" <<'PIXELS'
from pathlib import Path
from PIL import Image
import sys
root=Path(sys.argv[1])
im=Image.open(root/'loading.png').convert('RGB')
w,h=im.size
fraction=max(sum(r>=174 and g>=130 and b>=58 and 8<=r-g<=55 and 40<=g-b<=91
                 for r,g,b in (im.getpixel((x,y)) for x in range(w//12,w*3//5)))
             /(w*3//5-w//12) for y in range(h*5//8,h-3))
print('Gold loading fill coverage',fraction)
assert fraction>.8,'Loading meter has no visible gold fill'
for name,box in [('story',(0.03,0.2,0.28,0.75)),('world',(0.3,0.25,0.7,0.75))]:
    im=Image.open(root/(name+'.png')).convert('RGB')
    w,h=im.size
    colors=im.crop(tuple(int(v*d) for v,d in zip(box,[w,h,w,h]))).resize((96,80)).quantize(colors=64).getcolors()
    dominant=max(count for count,_ in colors)/7680
    print(name,'colors',len(colors),'dominant share',dominant)
    assert len(colors)>=16 and dominant<.84,name+' screen is blank'
PIXELS
"${adb[@]}" shell pidof "$package"
save_key=$(printf '%s' 'mernondna-25d-save-v1' | base64 -w0)
checkpoint="$data_dir/files/game-storage/entry-$save_key"
"${adb[@]}" exec-out cat "$checkpoint" > "$qa_root/before-move.json"
jq -e '.version == 7 and .state.level >= 1' "$qa_root/before-move.json" > /dev/null
# Real pointer input must move the character and reach the autosave checkpoint.
"${adb[@]}" shell input swipe 145 467 205 430 1800
sleep 16
"${adb[@]}" exec-out cat "$checkpoint" > "$qa_root/after-move.json"
python3 - "$qa_root" <<'MOVE'
import json, math, sys
from pathlib import Path
root=Path(sys.argv[1])
a=json.loads((root/'before-move.json').read_text())['state']
b=json.loads((root/'after-move.json').read_text())['state']
distance=math.hypot(a['worldX']-b['worldX'],a['worldY']-b['worldY'])
print('Saved movement distance',distance)
assert distance>2,'Joystick did not move the character'
MOVE
echo 'Verified the gold loading meter, original story artwork, world, pointer movement and map'

# Continue must restore the same journey from persistent storage after restart.
"${adb[@]}" shell am force-stop "$package"
start_game
wait_for_log '[android] Game menu mounted' 120
tap_menu_button Continue
wait_for_log '[android] World ready' 850
sleep 6
"${adb[@]}" shell pidof "$package"
"${adb[@]}" exec-out screencap -p > "$qa_root/continued.png"
echo 'Continued the saved game offline after restarting the app'
