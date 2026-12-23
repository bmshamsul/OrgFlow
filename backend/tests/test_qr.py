"""QR encoder checks. The golden matrices were decoded back to their text with an independent
decoder (zxing-cpp, a throwaway environment outside the repository) before being committed."""

import json
from pathlib import Path

import pytest

from orgflow.common import qr

GOLDEN = json.loads((Path(__file__).parent / "fixtures" / "qr_golden.json").read_text())


@pytest.mark.parametrize("text", list(GOLDEN))
def test_matrix_matches_the_decoded_golden_one(text: str) -> None:
    assert qr.to_rows(qr.encode(text)) == GOLDEN[text]


def test_reed_solomon_matches_the_worked_example() -> None:
    # "HELLO WORLD", version 1, level M (data codewords as in the widely used worked example).
    data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17]
    assert qr.ecc(data, 10) == [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]
    assert qr.generator(10) == [216, 194, 159, 111, 199, 94, 95, 113, 157, 193]


def test_format_information_for_known_masks() -> None:
    assert qr.format_bits(0) == 0b101010000010010  # level M, mask 0 (annex C table)
    assert qr.format_bits(5) == 0b100000011001110  # level M, mask 5


def test_version_information_for_version_7() -> None:
    assert qr.version_bits(7) == 0b000111110010010100


def test_version_selection_boundaries() -> None:
    caps = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]
    assert [qr.capacity(v) for v in range(1, 11)] == caps
    for version, cap in enumerate(caps, start=1):
        assert qr.pick_version(cap) == version
        if version < 10:
            assert qr.pick_version(cap + 1) == version + 1
    assert len(qr.encode("a" * 14)) == 21
    assert len(qr.encode("a" * 15)) == 25
    assert len(qr.encode("a" * 213)) == 57


def test_too_long_input_is_refused() -> None:
    with pytest.raises(qr.QrTooLong):
        qr.encode("a" * 214)


def test_function_patterns_are_in_place() -> None:
    m = qr.encode("HELLO")
    n = len(m)
    assert all(m[6][x] == (x % 2 == 0) for x in range(8, n - 8))  # timing row
    assert m[n - 8][8] is True  # dark module
    assert all(m[0][x] for x in range(7))  # top edge of the first finder
