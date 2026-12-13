"""Teste offline (fără hardware): parser NDEF + înțelegerea răspunsului vocal.
Rulare: ~/facepass/venv/bin/python -m pytest -q ~/facepass/backend/tests  (sau direct cu python)
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

from backend.services.nfc_rc522 import NfcReader, build_ndef_text_tlv, parse_ndef_text  # noqa: E402
from backend.services.voice_io import understand  # noqa: E402

NAMES = ["Jianu Ioan", "Popescu Maria", "Ionescu Andrei", "Stan Mihai"]


def test_ndef_text_basic():
    assert parse_ndef_text(build_ndef_text_tlv("Jianu Ioan")) == ["Jianu Ioan"]


def test_ndef_as_written_by_phone_on_mifare_classic():
    # Sectorul 1 așa cum îl scrie NXP TagWriter: NULL TLV-uri, NDEF TLV, record Text „en”, terminator, zero-uri
    record = bytes([0xD1, 0x01, 0x0D, 0x54, 0x02]) + b"en" + b"Jianu Ioan"
    data = b"\x00\x00\x03" + bytes([len(record)]) + record + b"\xFE" + b"\x00" * 20
    assert parse_ndef_text(data) == ["Jianu Ioan"]


def test_ndef_diacritics_and_empty():
    assert parse_ndef_text(build_ndef_text_tlv("Ștefan Țăranu")) == ["Ștefan Țăranu"]
    assert parse_ndef_text(b"\x00" * 48) == []
    assert parse_ndef_text(b"\x03\x00\xFE") == []


def test_simulated_reader():
    r = NfcReader(hw_api_url="http://127.0.0.1:9")    # port închis => doar simulare
    r.simulate("Jianu Ioan")
    card = r.wait_for_card(1)
    assert card and card.text == "Jianu Ioan" and card.source == "simulated"


def test_understand():
    assert understand("Mă numesc Ioan Jianu", NAMES).name == "Jianu Ioan"
    assert understand("vreau să scanez cardul", NAMES).kind == "card"
    assert understand("Gigel Frone", NAMES).kind == "unknown"
    assert understand("Mă numesc și Ianu Ioan.", NAMES).name == "Jianu Ioan"     # STT a despărțit „Jianu”
    assert understand("Ioan", NAMES).kind == "unknown"                           # un singur nume nu ajunge
    assert understand("Elena Dumitru", ["Dumitrescu Elena"]).kind == "unknown"   # alt nume de familie
    assert understand("Gianlu Iwan", NAMES).name == "Jianu Ioan"                 # transcriere reală Whisper


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("OK", name)
