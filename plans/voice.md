# Offline voice search and walking directions

## Search by voice

Tap the microphone and grant audio permission. Say a place, address or category. Pause to search.
Tap the microphone again or type to cancel. Audio stays in memory on the device for one request.
The app stops capture after 15 seconds or when it leaves the foreground.
The app downloads [NVIDIA Nemotron Speech Streaming English 0.6B](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b).
The installer checks [file sizes and SHA-256 digests](../android/voice/models.txt) before it activates each model.
Voice search needs about 632 MiB. The first launch schedules setup on an unmetered connection.
Android resumes interrupted transfers. Open **Maps → Offline voice** to check progress.
The files stay in private storage across updates. Clearing app data removes them. Type a place during setup.
Review the [model and runtime notices](../android/voice/licenses/Notice.txt).
Check the transcript before selecting a destination. Voice search cannot share a location or start navigation.


## Spoken walking directions

Android downloads [Bryce Beattie’s public-domain LJSpeech medium voice](https://brycebeattie.com/files/tts/).
The APK uses the [sherpa-onnx quantized Piper model](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models).
The build converts [CMUdict](https://github.com/cmusphinx/cmudict/tree/74790861f652b15e4ac49015a90074ad62a27690) pronunciations to IPA and checks each asset.
The voice download needs about 19 MiB. The app includes pronunciation data and short fallback clips. No microphone access or account is required to hear a turn.
Names outside the English dictionary may sound incomplete. Check the street label on the map.

Select a route. Open **Steps** and tap an instruction to preview its street name and distance.
Select **Start voice** and keep the map visible. Allow precise location while using the app.
Use **Mute** to silence the current cue. Stop guidance before leaving the route.

## Model source and behavior

The [framework speech plan](https://github.com/moqui/mr-moqui/blob/1159ef9cc7d89d488f2a2e78ef6521bf9cf04d36/plans/archive/Machine-Learning.md#210-desktop-and-mobile)
defines the device model store and the Android speech bridge.
The [model catalog](https://github.com/moqui/mr-moqui/blob/1159ef9cc7d89d488f2a2e78ef6521bf9cf04d36/runtime/components/base/framework/ml/catalog.json)
pins [Qwen3 TTS 0.6B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice/tree/85e237c12c027371202489a0ec509ded67b5e4b5)
and lists Apache 2.0 for code and weights. The catalog selects Ryan by default.
Clients without the bundled voice use the first fully installed TTS model in catalog order. Android runs the model on the CPU in the foreground.
The framework checks model file hashes. Only the user starts the download.

[Navigation](../android/offline/navigation.js) builds sentences from the maneuver, street name and distance.
It calls the device speech bridge directly. Route text never goes to the server or a browser speech service.
The phone prepares up to two upcoming turns and keeps up to eight generated recordings in memory.
Each turn can use a separate advance warning. The app clips long street names and omits generic road classes.
It discards route recordings when guidance stops or the route changes.

Android delivers one complete WAV per request. The first request can take several seconds.
Live turns use a packaged English cue if synthesis is late, unavailable or fails.
Packaged cues omit street names. A step preview can wait for synthesis.
With the screen locked, the guidance service speaks. It uses the phone's system voice with street names when the phone has one.
Without a system voice it plays the bundled clips: the turn, off route, back on route and the end of the route.
Advance warnings depend on the travel mode and speed: 50 m when walking, 200 and 50 m by bike, and up to 1 km and 300 m by car.
**Mute** in navigation silences the page and the service.

## Device checks

1. Start offline. Check the fallback clips. Connect to Wi-Fi and let setup finish. Preview two named turns.
2. Disconnect the phone. Change areas and verify the same model works without a new download.
3. Mute during a preview, then reroute. Verify that no late recording from the old route plays.
4. Simulate a failed synthesis request. Verify that packaged cues still play.
5. Check GPS loss and a forced off-route change. Confirm that the next instruction belongs to the updated route.
