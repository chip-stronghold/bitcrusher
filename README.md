# BITCRUSHER

A no-build, single-page web app that records up to 5 seconds of microphone audio and crunches it into Street Fighter II / SNES-era game-audio textures. Download the result as a 16-bit WAV.

Pure HTML, CSS, and ES modules. No frameworks, no bundler, no npm.

Either tap **REC** to capture from the mic, or tap **LOAD SOUND FX** to upload an existing audio file (WAV / MP3 / M4A / OGG — anything `AudioContext.decodeAudioData` accepts). Both paths feed the same processing pipeline, so presets and sliders work the same on a recording or an uploaded sample.

Three modes are available via the top tab strip:

- **BITCRUSHER** — quantize bit depth + sample-and-hold decimation. 5-second recording cap.
- **GRANNY VO** — voice processor that pitches up, adds vibrato/wobble, thins the EQ, and softly saturates. Built for cutting old-lady character VO lines. 15-second recording cap. No bitcrushing applied.
- **HAMSTER** — cartoon rodent voice done the Alvin-and-the-Chipmunks way: varispeed (tape speed-up), so pitch, formants, and talking speed rise together. The SPEED slider controls how much of the natural speed-up to keep. Speak slowly on the take for best results. 10-second recording cap.
- **NEWS 1960** — vintage newsreader / newsreel voice: ribbon-mic chest, narrow broadcast band with a mid honk, valve saturation, a heavy levelling amp into a peak limiter, plus tape wow and hiss/hum/crackle. Presets NETWORK (studio desk), NEWSREEL (cinema bulletin), WIRELESS (AM radio). Sliders: BAND, SQUASH, NOISE, WOW. 15-second recording cap.
- **OCTOPUS** — funny underwater cartoon voice: optional pitch-up (length kept), a muffled resonant lowpass that slowly sweeps like light through water, a gurgly warble/tremolo, and bubble blips. Presets SNORKEL (just wet, no pitch), OCTOPUS (classic), BABY (tiny octo). Sliders: PITCH, DEPTH, GURGLE, BUBBLES. 10-second recording cap.

## Run locally

The mic API requires a secure context, so you can't just `open index.html` (mic on `file://` is blocked on most platforms). Serve over HTTP locally and visit it in a browser:

```sh
python3 -m http.server 8080
# then open http://localhost:8080
```

Desktop browsers allow mic access on `http://localhost`. iOS Safari requires HTTPS — use the GitHub Pages deploy or a local HTTPS proxy.

## Deploy

Push to a GitHub repo and turn on **Pages → Deploy from branch (main / root)**. The site is fully static.

## Bitcrusher presets

| Name      | Bits | Sample rate |
|-----------|------|-------------|
| Clean     | 16   | 44 100 Hz   |
| SNES      | 8    | 16 000 Hz   |
| Arcade    | 6    | 11 025 Hz   |
| Destroyed | 4    | 8 000 Hz    |

## Granny VO presets

| Name   | Pitch (semitones) | Wobble | Rate    | Age |
|--------|-------------------|--------|---------|-----|
| Sweet  | +4                | 18 %   | 4.8 Hz  | 35 %|
| Cranky | +5                | 32 %   | 5.5 Hz  | 65 %|
| Witch  | +7                | 55 %   | 6.4 Hz  | 95 %|

## Hamster presets

| Name    | Pitch (semitones) | Speed | Squeak |
|---------|-------------------|-------|--------|
| Squeak  | +8                | 45 %  | 35 %   |
| Classic | +12               | 70 %  | 55 %   |
| Zoomies | +15               | 100 % | 75 %   |

Speed = how much of the tape speed-up to keep. 100 % is the pure chipmunk effect (cleanest, fastest talker, shortest output); lower values stretch the audio back toward its original duration before the speed-up, trading a little quality for pacing.

Sliders in either mode override the preset; selecting a preset snaps all values back. Moving a slider flips the preset menu to **Custom**.

## How it works

1. `getUserMedia` grabs raw mic audio.
2. An `AudioWorkletNode` (or `ScriptProcessorNode` fallback) captures Float32 PCM into a buffer — `MediaRecorder` is intentionally avoided because its lossy encoders smooth out the high-frequency content the crusher needs.
3. **Bitcrusher mode:** `crusher.js` runs two effects in series with no anti-aliasing — bit-depth quantization, then sample-and-hold decimation at the target rate.
4. **Granny VO mode:** `granny.js` runs a granular pitch shifter (PSOLA-lite — Hann-windowed grains read from the source at `factor` samples per output sample, hopping forward at the input rate so duration is preserved). Pitch factor is vibrato-modulated by an LFO. The shifted buffer is then run through native Web Audio nodes — highpass → peaking EQ → lowpass → soft-clip waveshaper → compressor — all rendered offline.
5. **Hamster mode:** `hamster.js` is a varispeed (tape speed-up) effect — a WSOLA time-stretch first recovers duration according to the SPEED setting (splice points chosen by cross-correlation so grain boundaries land where waveforms align), then a linear-interpolation resample shifts pitch, formants, and tempo together. At SPEED = 100 % the stretch is skipped entirely and the output is a pure, artifact-free resample. The offline graph after the shift is gentle: highpass, small nasal (~1.9 kHz) and squeak (~4.6 kHz) peaks, lowpass, mild soft-clip, compression.
6. `wav-encoder.js` writes a 44-byte RIFF header and 16-bit PCM samples into a `Blob`.
7. The `Blob` becomes both the `<audio>` source and the download link.

Re-rendering happens entirely from the stored source buffer, so changing a preset never re-records (and never re-decodes).

The download filename embeds the source name and mode settings — e.g. `bitcrush-laser-zap-4b-8000hz-20260602-113802.wav` or `granny-grandma-line-cranky-20260615-142340.wav`.
