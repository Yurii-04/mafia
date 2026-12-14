#!/usr/bin/env bash
# Builds the bake-off clips in inputs/audio/ (16 kHz mono wav): the same audio for every model.
#   - ru_*: Russian lines in the game's own voices (make_audio.ts, needs the TTS server from .env)
#   - uk_*: Ukrainian lines from our voices (.voice-samples, made by `npm run voice:check`)
#   - silence: 8 s of nothing, to see each model's idle motion
# Run from the repo root: bash experiments/avatar-bakeoff/prepare_inputs.sh
set -euo pipefail
node --env-file=.env experiments/avatar-bakeoff/make_audio.ts

cd "$(dirname "$0")"
AUDIO=inputs/audio
SAMPLES=../../.voice-samples
to_wav() { ffmpeg -y -v error -i "$1" -ac 1 -ar 16000 -c:a pcm_s16le "$2"; }

for voice in andriy iryna; do
  src="$SAMPLES/$voice-eleven_v4.mp3"
  [[ -f $src ]] && to_wav "$src" "$AUDIO/uk_$voice.wav" || echo "skip $src (not found)"
done

ffmpeg -y -v error -f lavfi -i anullsrc=r=16000:cl=mono -t 8 -c:a pcm_s16le "$AUDIO/silence.wav"
ls -l "$AUDIO"
