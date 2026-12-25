#!/bin/bash
# Runs the app in a simulator with spoken sample takes, exports a video, and prints small screenshots.
# Use: simulator.sh samples | boot | run
set -euo pipefail
# A ready-made copy, because Homebrew may compile it from source on Intel Macs.
[ -d /tmp/venv ] || python3 -m venv /tmp/venv; /tmp/venv/bin/pip install -q imageio-ffmpeg
tool=$(/tmp/venv/bin/python -c 'import imageio_ffmpeg as f; print(f.get_ffmpeg_exe())')
ffmpeg() { "$tool" -nostdin "$@"; }
step() { echo "STEP $(date +%T) $*"; }
step tools ready
out=/tmp/out; mkdir -p "$out"
app=/tmp/sim/Build/Products/Debug-iphonesimulator/SceneRecorder.app
id=com.onlycityy.scenerecorder

phone=$(xcrun simctl list devices available | grep -E 'iPhone 1[67]' | head -1 | grep -oE '[0-9A-F-]{36}')

case "$1" in
samples)
say -o /tmp/a.aiff "Before you plan next year, look at how you spent this one."
say -o /tmp/b1.aiff "Pick one thing you kept putting off,"
say -o /tmp/b2.aiff "and write down why."
# Take 1 has silence at both ends. Take 2 also has a two second pause, and is a smaller landscape file marked as rotated.
ffmpeg -v error -y -f lavfi -i testsrc2=s=720x1280:r=30 -i /tmp/a.aiff -af "adelay=1500:all=1,apad=pad_dur=2,aresample=48000" -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac "$out/1.mov"
ffmpeg -v error -y -f lavfi -i testsrc2=s=640x360:r=30 -i /tmp/b1.aiff -i /tmp/b2.aiff -filter_complex "[1:a]aresample=48000,adelay=1000:all=1,apad=pad_dur=2[x];[2:a]aresample=48000,apad=pad_dur=1[y];[x][y]concat=n=2:v=0:a=1[a]" -map 0:v -map "[a]" -shortest -c:v libx264 -pix_fmt yuv420p -c:a aac /tmp/flat.mov
ffmpeg -v error -y -display_rotation 90 -i /tmp/flat.mov -c copy "$out/2.mov"

exit;;
boot)
xcrun simctl boot "$phone"; xcrun simctl bootstatus "$phone" >/dev/null
exit;;
esac

xcrun simctl install "$phone" "$app"
data=$(xcrun simctl get_app_container "$phone" $id data)
mkdir -p "$data/Documents"

shot() {
  step "screenshot $1"
  xcrun simctl io "$phone" screenshot "$out/$1.png" >/dev/null 2>&1
  sips -Z 1000 -s format jpeg -s formatOptions 45 "$out/$1.png" --out "$out/$1.jpg" >/dev/null
  echo "IMG $1 $(base64 -i "$out/$1.jpg" | tr -d '\n')"
}
open_app() { xcrun simctl terminate "$phone" $id 2>/dev/null || true; xcrun simctl launch "$phone" $id "$@" >/dev/null; }

xcrun simctl privacy "$phone" grant camera $id; xcrun simctl privacy "$phone" grant microphone $id
open_app; sleep 5; shot home
cp "$out/1.mov" "$out/2.mov" "$data/Documents/"
open_app -selfcheck review; sleep 35; shot review
open_app -selfcheck record; sleep 25; shot record
open_app -selfcheck finish; sleep 5
for _ in $(seq 150); do ls "$data"/Documents/Videos/*.mp4 2>/dev/null | grep -v working && break; sleep 3; done
sleep 3; shot finish

python3 - "$data/Documents/projects.json" <<'P'
import json, sys
for s in json.load(open(sys.argv[1]))[0]["scenes"]:
    for t in s["takes"]: print("BARS", [round(b, 1) for b in t["waveform"]]); print("TAKE", round(t["duration"], 2), t["keep"], t["pauses"])
P
video=$(ls "$data"/Documents/Videos/*.mp4 | grep -v working | head -1)
ffmpeg -v info -i "$video" -af silencedetect=noise=-40dB:d=0.4 -f null - 2>&1 | grep -E 'silence_|Duration|Stream' || true
ffmpeg -v error -y -i "$video" -vf "fps=1,scale=200:-1,tile=8x1" -frames:v 1 -q:v 6 "$out/frames.jpg"
echo "IMG frames $(base64 -i "$out/frames.jpg" | tr -d '\n')"
