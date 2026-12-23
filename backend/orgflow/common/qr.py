"""QR code encoder (ISO/IEC 18004), standard library only.

Scope: byte mode (UTF-8), error correction level M, versions 1 to 10 (up to 213 bytes). That
is enough for an ``otpauth://`` address. The result is the module matrix without a quiet
zone (clients add four light modules around it). Nothing here logs or stores its input.
"""

from __future__ import annotations

from collections.abc import Callable
from math import ceil

MAX_VERSION = 10

# Level M, per version: (error correction codewords per block, ((block count, data codewords
# per block), ...)). ISO/IEC 18004 table 9.
_BLOCKS: dict[int, tuple[int, tuple[tuple[int, int], ...]]] = {
    1: (10, ((1, 16),)),
    2: (16, ((1, 28),)),
    3: (26, ((1, 44),)),
    4: (18, ((2, 32),)),
    5: (24, ((2, 43),)),
    6: (16, ((4, 27),)),
    7: (18, ((4, 31),)),
    8: (22, ((2, 38), (2, 39))),
    9: (22, ((3, 36), (2, 37))),
    10: (26, ((4, 43), (1, 44))),
}
# Alignment pattern centre coordinates (annex E).
_ALIGNMENT: dict[int, tuple[int, ...]] = {
    1: (),
    2: (6, 18),
    3: (6, 22),
    4: (6, 26),
    5: (6, 30),
    6: (6, 34),
    7: (6, 22, 38),
    8: (6, 24, 42),
    9: (6, 26, 46),
    10: (6, 28, 50),
}
_FORMAT_LEVEL_M = 0b00


class QrTooLong(ValueError):
    """The text does not fit in version 10 at level M."""


def _data_codewords(version: int) -> int:
    return sum(n * size for n, size in _BLOCKS[version][1])


def capacity(version: int) -> int:
    """Largest number of bytes that fits in ``version`` (mode 4 bits, count 8 or 16 bits)."""
    count_bits = 8 if version <= 9 else 16
    return (_data_codewords(version) * 8 - 4 - count_bits) // 8


def pick_version(length: int) -> int:
    for version in range(1, MAX_VERSION + 1):
        if length <= capacity(version):
            return version
    raise QrTooLong(f"{length} bytes do not fit in a version {MAX_VERSION} code")


# --- Reed-Solomon over GF(256), primitive polynomial x^8+x^4+x^3+x^2+1 (0x11D) -------------

_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _mul(a: int, b: int) -> int:
    return 0 if a == 0 or b == 0 else _EXP[_LOG[a] + _LOG[b]]


def generator(degree: int) -> list[int]:
    """Generator polynomial (x - a^0)(x - a^1)...(x - a^(degree-1)), highest power first,
    without the leading 1."""
    poly = [1]
    for i in range(degree):
        nxt = poly + [0]
        for j, coef in enumerate(poly):
            nxt[j + 1] ^= _mul(coef, _EXP[i])
        poly = nxt
    return poly[1:]


def ecc(data: list[int], degree: int) -> list[int]:
    """Remainder of data(x) * x^degree divided by the generator polynomial."""
    gen = generator(degree)
    rem = [0] * degree
    for byte in data:
        factor = byte ^ rem.pop(0)
        rem.append(0)
        for i, coef in enumerate(gen):
            rem[i] ^= _mul(coef, factor)
    return rem


# --- Bit stream and block interleaving ---------------------------------------------------


def _codewords(raw: bytes, version: int) -> list[int]:
    capacity_bits = _data_codewords(version) * 8
    bits = "0100" + format(len(raw), "08b" if version <= 9 else "016b")
    bits += "".join(format(b, "08b") for b in raw)
    bits += "0" * min(4, capacity_bits - len(bits))  # terminator
    bits += "0" * (-len(bits) % 8)
    data = [int(bits[i : i + 8], 2) for i in range(0, len(bits), 8)]
    pad = (0xEC, 0x11)  # alternating pad codewords
    while len(data) < capacity_bits // 8:
        data.append(pad[0])
        pad = pad[::-1]
    return data


def _interleave(data: list[int], version: int) -> list[int]:
    ecc_len, groups = _BLOCKS[version]
    blocks: list[list[int]] = []
    pos = 0
    for count, size in groups:
        for _ in range(count):
            blocks.append(data[pos : pos + size])
            pos += size
    ecc_blocks = [ecc(b, ecc_len) for b in blocks]
    out: list[int] = []
    for i in range(max(len(b) for b in blocks)):
        out.extend(b[i] for b in blocks if i < len(b))
    for i in range(ecc_len):
        out.extend(b[i] for b in ecc_blocks)
    return out


# --- Matrix construction -----------------------------------------------------------------


def format_bits(mask: int) -> int:
    """15 format information bits for level M and ``mask`` (BCH(15,5), xor 0x5412)."""
    data = (_FORMAT_LEVEL_M << 3) | mask
    rem = data
    for _ in range(10):
        rem = (rem << 1) ^ ((rem >> 9) * 0x537)
    return ((data << 10) | rem) ^ 0x5412


def version_bits(version: int) -> int:
    """18 version information bits (BCH(18,6)); used from version 7."""
    rem = version
    for _ in range(12):
        rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
    return (version << 12) | rem


class _Grid:
    def __init__(self, version: int) -> None:
        self.size = version * 4 + 17
        self.dark = [[False] * self.size for _ in range(self.size)]
        self.fixed = [[False] * self.size for _ in range(self.size)]  # function modules
        self._draw_function_patterns(version)

    def _set(self, x: int, y: int, value: bool) -> None:
        self.dark[y][x] = value
        self.fixed[y][x] = True

    def _draw_function_patterns(self, version: int) -> None:
        size = self.size
        for i in range(size):  # timing patterns
            self._set(6, i, i % 2 == 0)
            self._set(i, 6, i % 2 == 0)
        for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):  # finders with separators
            for dy in range(-4, 5):
                for dx in range(-4, 5):
                    x, y = cx + dx, cy + dy
                    if 0 <= x < size and 0 <= y < size:
                        ring = max(abs(dx), abs(dy))
                        self._set(x, y, ring not in (2, 4))
        centres = _ALIGNMENT[version]
        for cy in centres:
            for cx in centres:
                if (cx, cy) in ((6, 6), (6, centres[-1]), (centres[-1], 6)):
                    continue  # would overlap a finder pattern
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self._set(cx + dx, cy + dy, max(abs(dx), abs(dy)) != 1)
        self.draw_format(0)  # reserves the format areas
        if version >= 7:
            bits = version_bits(version)
            for i in range(18):
                bit = bool((bits >> i) & 1)
                a, b = size - 11 + i % 3, i // 3
                self._set(a, b, bit)
                self._set(b, a, bit)

    def draw_format(self, mask: int) -> None:
        bits, size = format_bits(mask), self.size

        def bit(i: int) -> bool:
            return bool((bits >> i) & 1)

        for i in range(6):
            self._set(8, i, bit(i))
        self._set(8, 7, bit(6))
        self._set(8, 8, bit(7))
        self._set(7, 8, bit(8))
        for i in range(9, 15):
            self._set(14 - i, 8, bit(i))
        for i in range(8):
            self._set(size - 1 - i, 8, bit(i))
        for i in range(8, 15):
            self._set(8, size - 15 + i, bit(i))
        self._set(8, size - 8, True)  # the always-dark module

    def place(self, codewords: list[int]) -> None:
        """Zigzag the bits upward and downward in two-module columns, right to left."""
        bits = [(cw >> (7 - k)) & 1 for cw in codewords for k in range(8)]
        i, size = 0, self.size
        right = size - 1
        while right > 0:
            if right == 6:
                right = 5  # column 6 is the vertical timing pattern
            upward = ((right + 1) & 2) == 0
            for vert in range(size):
                y = size - 1 - vert if upward else vert
                for x in (right, right - 1):
                    if not self.fixed[y][x] and i < len(bits):
                        self.dark[y][x] = bool(bits[i])
                        i += 1
            right -= 2


_MASKS: tuple[Callable[[int, int], bool], ...] = (
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: x * y % 2 + x * y % 3 == 0,
    lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
)


def _masked(grid: _Grid, mask: int) -> list[list[bool]]:
    test, size = _MASKS[mask], grid.size
    return [
        [grid.dark[y][x] ^ (not grid.fixed[y][x] and test(x, y)) for x in range(size)]
        for y in range(size)
    ]


def penalty(m: list[list[bool]]) -> int:
    """Total penalty of the four rules of clause 7.8.3."""
    size, score = len(m), 0
    lines = [row for row in m] + [[m[y][x] for y in range(size)] for x in range(size)]
    pattern_a = [True, False, True, True, True, False, True, False, False, False, False]
    pattern_b = pattern_a[::-1]
    for line in lines:
        run = 1  # rule 1: runs of five or more
        for i in range(1, size):
            if line[i] == line[i - 1]:
                run += 1
            else:
                score += run - 2 if run >= 5 else 0
                run = 1
        score += run - 2 if run >= 5 else 0
        for i in range(size - 10):  # rule 3: 1:1:3:1:1 finder-like pattern with 4 light
            window = line[i : i + 11]
            if window == pattern_a or window == pattern_b:
                score += 40
    for y in range(size - 1):  # rule 2: 2x2 blocks of one colour
        for x in range(size - 1):
            if m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                score += 3
    dark, total = sum(map(sum, m)), size * size  # rule 4: dark share away from 50 %
    score += (ceil(abs(dark * 20 - total * 10) / total) - 1) * 10
    return score


def encode(text: str) -> list[list[bool]]:
    """Module matrix (True = dark) for ``text``; raises ``QrTooLong`` when it does not fit."""
    raw = text.encode("utf-8")
    version = pick_version(len(raw))
    grid = _Grid(version)
    grid.place(_interleave(_codewords(raw, version), version))
    best = min(range(8), key=lambda mask: penalty(_with_format(grid, mask)))
    return _with_format(grid, best)


def _with_format(grid: _Grid, mask: int) -> list[list[bool]]:
    grid.draw_format(mask)
    masked = _masked(grid, mask)
    size = grid.size  # format modules are function modules: copy them unmasked
    return [[masked[y][x] for x in range(size)] for y in range(size)]


def to_rows(matrix: list[list[bool]]) -> list[str]:
    """Rows as strings of ``0`` and ``1`` (the API form)."""
    return ["".join("1" if cell else "0" for cell in row) for row in matrix]
