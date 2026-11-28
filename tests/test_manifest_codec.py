import base64
import binascii
import copy

import pytest

from app import codec
from app.manifest import ManifestError, fingerprint, load_preset, validate
from conftest import make_manifest

PRESET_HASHES = {
    "campus-12": ("8c5acd1de616b16d1133d1ce181f1b3d9b94acfa203160bbe24b3284eb33b8fe", 0x8C5A),
    "a320-mro-12": ("b156720ebf32569036dac6f9bc58d3d5e28ed8a4103852678293bd67cb9074a5", 0xB156),
    "power-block-26": ("ea3610e2a9806b3f93da268a5c0c7692f88ebe4cf42d20ad717fb11eaa14c190", 0xEA36),
}
VECTORS = [
    (0x8C5A, 42, 0, [0] * 12, (255, 255), "AYxaKgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD__2jJ"),
    (0x8C5A, 42, 1, [0] * 6 + [1, 1] + [0] * 4, (7, 6), "AYxaKgEAACQAAAAAAAAAAAAAAAAAAAAAAAAAAAAHBsVb"),
    (0x8C5A, 42, 2, [0] * 6 + [1, 4] + [0] * 4, (7, 255), "AYxaKgIAAIQAAAAAAAAAAAAAAAAAAAAAAAAAAAAH_ya7"),
]
V64 = [0] * 64
for k, v in {0: 1, 1: 4, 2: 2, 7: 5, 8: 3, 31: 1, 63: 4}.items():
    V64[k] = v
VECTORS.append((0x1234, 42, 17, V64, (63, 1), "ARI0KhGhAKADAAAAAAAAACAAAAAAAAAAAAAAAIA_ARTN"))


@pytest.mark.parametrize("n", [6, 8, 12, 26, 64])
def test_import_sizes_ok(n):
    m = validate(make_manifest(n, floors=("A", "B")))
    assert len(m["zones"]) == n


@pytest.mark.parametrize("n", [5, 65])
def test_import_sizes_rejected(n):
    with pytest.raises(ManifestError) as e:
        validate(make_manifest(n))
    assert e.value.field == "$.zones"


def test_duplicate_slot_and_bad_fields():
    m = make_manifest(8)
    m["zones"][3]["slot"] = 2
    with pytest.raises(ManifestError) as e:
        validate(m)
    assert e.value.field == "$.zones[3].slot"
    m = make_manifest(8); m["zones"][0]["extra"] = 1
    with pytest.raises(ManifestError, match="not allowed"):
        validate(m)
    m = make_manifest(8); m["zones"][0]["floor"] = "nope"
    with pytest.raises(ManifestError, match="existing floor"):
        validate(m)
    m = make_manifest(8); m["zones"][0]["rect"] = [0, 0, 0, 2]
    with pytest.raises(ManifestError, match="positive"):
        validate(m)
    m = make_manifest(8); m["zones"][0]["name"] = "Bad\u0007name"
    with pytest.raises(ManifestError, match="control"):
        validate(m)


@pytest.mark.parametrize("pid", list(PRESET_HASHES))
def test_preset_fingerprints(pid):
    assert fingerprint(load_preset(pid)) == PRESET_HASHES[pid]


def test_fingerprint_sensitivity():
    m = load_preset("campus-12")
    m2 = copy.deepcopy(m); m2["zones"][0]["name"] = "Glass Meeting Room B"
    m3 = copy.deepcopy(m); m3["zones"][0]["slot"], m3["zones"][1]["slot"] = 1, 0
    assert fingerprint(validate(m2))[0] != fingerprint(m)[0]
    assert fingerprint(validate(m3))[0] != fingerprint(m)[0]
    m4 = copy.deepcopy(m); m4["floors"].reverse()   # floor order in file does not matter
    assert fingerprint(validate(m4))[0] == fingerprint(m)[0]


def test_crc_reference():
    assert codec.crc16(b"123456789") == 0x29B1 == binascii.crc_hqx(b"123456789", 0xFFFF)


@pytest.mark.parametrize("h,sid,seq,codes,delta,expect", VECTORS)
def test_vectors(h, sid, seq, codes, delta, expect):
    assert codec.encode(h, sid, seq, codes, delta) == expect
    d = codec.decode(expect, len(codes))
    assert d["codes"] == codes and tuple(d["delta"]) == delta and d["session_id"] == sid and d["revision_seq"] == seq


def _raw(s):
    return bytearray(base64.urlsafe_b64decode(s))


def _enc(raw, fix_crc=True):
    if fix_crc:
        c = codec.crc16(bytes(raw[:31])); raw[31], raw[32] = c >> 8, c & 0xFF
    return base64.urlsafe_b64encode(bytes(raw)).decode()


def test_corruption_rejected():
    good = VECTORS[2][5]
    raw = _raw(good); raw[10] ^= 0x01
    with pytest.raises(codec.PacketError, match="CRC"):
        codec.decode(_enc(raw, fix_crc=False), 12)
    raw = _raw(good); raw[31] ^= 0xFF
    with pytest.raises(codec.PacketError, match="CRC"):
        codec.decode(_enc(raw, fix_crc=False), 12)
    raw = _raw(good); raw[29], raw[30] = 0xFF, 3            # [FF, x]
    with pytest.raises(codec.PacketError, match="delta"):
        codec.decode(_enc(raw), 12)
    raw = _raw(good); raw[29] = 40                           # out of range for 12 zones
    with pytest.raises(codec.PacketError, match="delta"):
        codec.decode(_enc(raw), 12)
    raw = _raw(good); raw[28] |= 0x80                         # non-zero tail beyond slot 11
    with pytest.raises(codec.PacketError, match="tail"):
        codec.decode(_enc(raw), 12)
    raw = _raw(good); raw[5] |= 0b111                         # slot 0 -> reserved code 7
    with pytest.raises(codec.PacketError, match="reserved"):
        codec.decode(_enc(raw), 12)
    raw = _raw(good); raw[0] = 2
    with pytest.raises(codec.PacketError, match="version"):
        codec.decode(_enc(raw), 12)
    with pytest.raises(codec.PacketError):
        codec.decode(good + "=", 12)
    with pytest.raises(codec.PacketError):
        codec.decode(good[:-1], 12)
