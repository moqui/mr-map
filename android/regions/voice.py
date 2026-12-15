"""Compile an offline cue bank from a locally installed English Piper model."""
import base64
import io
import json
import sys
import wave
from pathlib import Path
from piper import PiperVoice

phrases = {
    'start':'Walking guidance started. Follow the highlighted route.',
    'left':'Turn left.', 'right':'Turn right.', 'straight':'Continue straight.',
    'back':'Make a U turn.', 'slightLeft':'Bear left.', 'slightRight':'Bear right.',
    'ahead':'In fifty meters,', 'end':'End of the mapped route. Check the destination pin.',
    'lost':'Off route. Check your position.', 'reroute':'Route updated.',
    'pause':'Guidance paused. Waiting for a more accurate position.',
    'onRoute':'Back on route.',
    'ahead100':'In one hundred meters,', 'ahead200':'In two hundred meters,',
    'ahead300':'In three hundred meters,', 'ahead500':'In five hundred meters,', 'ahead1000':'In one kilometer,'
}
voice = PiperVoice.load(sys.argv[1])
# Keep the cues already in the bank. Add only the missing ones.
out = Path(sys.argv[2])
bank = json.loads(out.read_text()) if out.exists() else {}
for key, phrase in phrases.items():
    if key in bank:
        continue
    data = io.BytesIO()
    with wave.open(data, "wb") as wav:
        voice.synthesize_wav(phrase, wav)
    bank[key] = base64.b64encode(data.getvalue()).decode()
Path(sys.argv[2]).write_text(json.dumps(bank))
