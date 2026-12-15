"""Convert the pinned CMU dictionary from ARPAbet into Piper IPA tokens."""
from pathlib import Path
import sys

phones = dict(zip(
    "AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH".split(),
    "ɑː æ ʌ ɔː aʊ aɪ b tʃ d ð ɛ ɜː eɪ f ɡ h ɪ iː dʒ k l m n ŋ oʊ ɔɪ p ɹ s ʃ t θ ʊ uː v w j z ʒ".split(),
))


def convert(symbol):
    if symbol == "AH0":
        return "ə"
    if symbol == "ER0":
        return "ɚ"
    stress = {"1": "ˈ", "2": "ˌ"}.get(symbol[-1], "")
    return stress + phones[symbol.rstrip("012")]


with Path(sys.argv[2]).open("w", encoding="utf-8", newline="\n") as out:
    for entry in Path(sys.argv[1]).read_text(encoding="utf-8").splitlines():
        words = entry.split("#", 1)[0].split()
        if not words or words[0].endswith(")"):
            continue
        ipa = "".join(convert(code) for code in words[1:])
        out.write(words[0] + " || " + " ".join(ipa) + "\n")
