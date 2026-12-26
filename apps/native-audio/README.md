# Shared mobile audio

Charts and Slides use the same player. On a compatible host the frontend probes
the device over the existing main-frame audio bridge. A browser, PWA or older
host uses Web Audio. The interface, personal mixes and offline store stay in
the web app. On iOS and Android, existing voices continue through multitasking gestures
and app switches. The native host paces status replies every 50 ms so refills
do not depend on JavaScript timers. Starting a new voice requires the foreground.
If the system suspends the web view entirely, playback can still exhaust its PCM buffer.
Android runs a media playback service while playing and retires the mixer after 15 seconds without a status request.

The web player reads WAV windows. For MP3 and AAC in M4A, the player
probes the native decoder bridge before loading tracks and pads. Android
uses MediaExtractor and MediaCodec. iOS uses AudioToolbox. Decoder workers
request 64 KiB pages through the existing authenticated range cache, which
can fetch larger blocks or serve offline downloads. The decoder accepts no
paths, URLs or credentials. Older wrappers and unsupported formats keep the
browser's full-file decoding path.

The player prepares roughly four seconds of compressed audio before playback.
It resamples PCM windows to the device rate and sends interleaved stereo
PCM16 per stem. A single frame includes every stem, with silence for shorter
parts. The WebView still coordinates reads and PCM transfer, so the native
decoders alone cannot guarantee indefinite playback if the WebView suspends.

Each track, outgoing song or pad owns an independent voice. The shared C mixer
uses two seconds of ring capacity per voice, capped at 96 MiB in total. It
starts after up to 400 ms of PCM is queued, polls progress every 50 ms and
stops a starved voice as a unit. The native output thread applies the mix,
samples meters before mute, combines overlapping voices and clamps the final
output. See `src/stream.h` for the control protocol. Only the control thread
allocates voice storage. Device callbacks render planar float on iOS and the
Android writer converts interleaved floats to PCM16.

## Device checks

1. Turn down the physical outputs. Verify the numbered diagnostic tones.
2. Assign click and guide to separate outputs, then play a full WAV song from
   Charts. Check routing, mute, solo, meters, pause, seeking and natural end.
3. Start a second song over the first song's tail. Crossfade two pads and let
   one loop. Confirm the two master faders stay independent.
4. Repeat with downloaded audio offline and test an MP3 or M4A track.
5. In Slides, try a playlist containing both Media and Songs entries, then
   trigger a stop action with a fade from another service item.
6. Check disconnect, reconnect and backgrounding with live feeds muted.

### Apple decoder smoke test

Run from the repository root on macOS with FFmpeg and Xcode command line tools.
The test requests two adjacent windows, seeks to 44 seconds and the final two seconds, then checks that
the first window repeats and that startup didn't require the full file.

```sh
work=$(mktemp -d)
swiftc apps/ios/Epsilon/NativeDecoder.swift apps/ios/Tests/Decoder/main.swift -o "$work/check"
for ext in mp3 m4a; do
  ffmpeg -nostdin -loglevel error -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=80' -ac 2 -b:a 160k "$work/song.$ext"
  "$work/check" "$work/song.$ext"
done
```
