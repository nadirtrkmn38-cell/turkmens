"""Roborock harita dosyasını (RR biçimi) arayüzün kullanacağı sade veriye çevirir.

Robot haritayı 5 cm'lik karelerden oluşan bir resim ve ardından gelen bloklar
(istasyon, robot konumu, sanal duvarlar...) olarak yollar. Burada yalnızca 3D ev
için gereken bloklar okunur, bilinmeyen bloklar atlanır.

Koordinatlar robotun kendi koordinatlarıdır: milimetre, +x sağ, +y yukarı.
Açılar derecedir; 0 = +x, artı yön saat yönünün tersi.
"""

from __future__ import annotations

import base64
import struct
from collections.abc import Iterator
from dataclasses import dataclass, field

CELL_MM = 50

# Arayüze giden hücre kodları (web/js/geometry.js ile aynı olmalı).
UNKNOWN = 0
WALL = 1
FLOOR = 2
FILL = 3  # iki odanın arasında kalan, robotun duvar içi saydığı dolgu
ROOM_BASE = 32  # oda hücresi = ROOM_BASE + oda numarası

_BLOCK = struct.Struct('<HHI')

_CHARGER = 1
_IMAGE = 2
_ROBOT = 8
_NO_GO = 9
_WALLS = 10
_NO_MOP = 12
_OBSTACLE_BLOCKS = (13, 14, 15, 16)
_CARPET = 17
_NONCES = 34
_MAP_NONCE_ID = 35


class MapError(ValueError):
    """Harita verisi okunamadı."""


@dataclass
class Pose:
    """Robotun ya da istasyonun yeri. Eski robotlar açı göndermez."""

    x: int
    y: int
    a: int | None = None

    def as_dict(self) -> dict:
        return {'x': self.x, 'y': self.y, 'a': self.a}


@dataclass
class MapData:
    width: int
    height: int
    left: int
    top: int
    cells: bytes
    carpet: bytes | None = None
    charger: Pose | None = None
    robot: Pose | None = None
    no_go: list[list[int]] = field(default_factory=list)
    no_mop: list[list[int]] = field(default_factory=list)
    walls: list[list[int]] = field(default_factory=list)
    obstacles: list[list[int]] = field(default_factory=list)
    nonce: int | None = None

    @property
    def room_ids(self) -> list[int]:
        return sorted({c - ROOM_BASE for c in set(self.cells) if c >= ROOM_BASE})

    def as_dict(self) -> dict:
        """Tarayıcıya gidecek hali."""
        return {
            'w': self.width,
            'h': self.height,
            'left': self.left,
            'top': self.top,
            'res': CELL_MM,
            'cells': base64.b64encode(self.cells).decode(),
            'carpet': base64.b64encode(self.carpet).decode() if self.carpet else None,
            'charger': self.charger.as_dict() if self.charger else None,
            'robot': self.robot.as_dict() if self.robot else None,
            'noGo': self.no_go,
            'noMop': self.no_mop,
            'walls': self.walls,
            'obstacles': self.obstacles,
        }


def iter_blocks(data: bytes, start: int = 0) -> Iterator[tuple[int, bytes, bytes]]:
    """(tür, başlık, içerik) üçlülerini sırayla verir; yarım kalan son bloğu atlar."""
    pos = start
    while pos + _BLOCK.size <= len(data):
        kind, head_len, body_len = _BLOCK.unpack_from(data, pos)
        end = pos + head_len + body_len
        if head_len < _BLOCK.size or end > len(data):
            return
        yield kind, data[pos : pos + head_len], data[pos + head_len : end]
        pos = end


def _pose(body: bytes) -> Pose | None:
    if len(body) < 8:
        return None
    x, y = struct.unpack_from('<ii', body)
    angle = struct.unpack_from('<i', body, 8)[0] if len(body) >= 12 else None
    return Pose(x, y, angle)


def _shapes(head: bytes, body: bytes, numbers: int) -> list[list[int]]:
    """`numbers` adet u16'dan oluşan şekiller (sanal duvar 4, bölge 8 sayı)."""
    size = numbers * 2
    count = struct.unpack_from('<H', head, 8)[0] if len(head) >= 10 else len(body) // size
    count = min(count, len(body) // size)
    return [list(struct.unpack_from(f'<{numbers}H', body, i * size)) for i in range(count)]


def _obstacles(head: bytes, body: bytes) -> list[list[int]]:
    count = struct.unpack_from('<H', head, 8)[0] if len(head) >= 10 else 0
    if not count or len(body) % count:
        return []
    size = len(body) // count
    if size < 4:
        return []
    out = []
    for i in range(count):
        x, y = struct.unpack_from('<HH', body, i * size)
        kind = struct.unpack_from('<H', body, i * size + 4)[0] if size >= 6 else 0
        out.append([x, y, kind])
    return out


def _cell_table() -> bytes:
    """Robotun piksel değerini arayüz koduna çeviren 256'lık tablo."""
    table = bytearray(256)
    for value in range(256):
        if value == 0:
            code = UNKNOWN
        elif value == 1:
            code = WALL
        elif value == 255 or value == 7:
            code = FLOOR
        elif value & 7 == 1:
            code = WALL
        elif value & 7 == 0:
            code = FILL
        elif value & 7 == 7:
            code = ROOM_BASE + (value >> 3)
        else:
            code = UNKNOWN
        table[value] = code
    return bytes(table)


_CELLS = _cell_table()


def _crop(cells: bytes, width: int, height: int) -> tuple[int, int, int, int]:
    """Boş kenarları atan pencere: x0, y0, genişlik, yükseklik."""
    rows = [y for y in range(height) if any(cells[y * width : (y + 1) * width])]
    if not rows:
        raise MapError('harita boş')
    x0, x1 = width, -1
    for y in range(rows[0], rows[-1] + 1):
        row = cells[y * width : (y + 1) * width]
        left = width - len(row.lstrip(b'\0'))
        right = len(row.rstrip(b'\0')) - 1
        if right >= 0:
            x0, x1 = min(x0, left), max(x1, right)
    return x0, rows[0], x1 - x0 + 1, rows[-1] - rows[0] + 1


def _cut(cells: bytes, width: int, box: tuple[int, int, int, int]) -> bytes:
    x0, y0, w, h = box
    return b''.join(cells[(y0 + y) * width + x0 : (y0 + y) * width + x0 + w] for y in range(h))


def parse_map(raw: bytes) -> MapData:
    """Açılmış (gzip'i çözülmüş) harita dosyasını okur."""
    if raw[:2] != b'rr' or len(raw) < 4:
        raise MapError('beklenen harita biçimi değil')
    blocks = list(iter_blocks(raw, struct.unpack_from('<H', raw, 2)[0]))

    image = next(((h, b) for k, h, b in blocks if k == _IMAGE), None)
    if image is None or len(image[0]) < 24:
        raise MapError('haritada resim yok')
    top, left, height, width = struct.unpack('<iiii', image[0][-16:])
    if width <= 0 or height <= 0 or width * height > len(image[1]):
        raise MapError('harita boyutu tutarsız')
    cells = image[1][: width * height].translate(_CELLS)
    box = _crop(cells, width, height)

    data = MapData(box[2], box[3], left + box[0], top + box[1], _cut(cells, width, box))
    for kind, head, body in blocks:
        if kind == _CHARGER:
            data.charger = _pose(body)
        elif kind == _ROBOT:
            data.robot = _pose(body)
        elif kind == _NO_GO:
            data.no_go = _shapes(head, body, 8)
        elif kind == _NO_MOP:
            data.no_mop = _shapes(head, body, 8)
        elif kind == _WALLS:
            data.walls = _shapes(head, body, 4)
        elif kind in _OBSTACLE_BLOCKS:
            data.obstacles.extend(_obstacles(head, body))
        elif kind == _CARPET and len(body) >= width * height:
            carpet = bytes(1 if c & 1 else 0 for c in _cut(body, width, box))
            data.carpet = carpet if any(carpet) else None
        elif kind == _NONCES:
            data.nonce = _map_nonce(head, body)
    return data


def _map_nonce(head: bytes, body: bytes) -> int | None:
    count = struct.unpack_from('<I', head, 8)[0] if len(head) >= 12 else 0
    for i in range(min(count, len(body) // 5)):
        kind, nonce = struct.unpack_from('<BI', body, i * 5)
        if kind == _MAP_NONCE_ID:
            return nonce
    return None


def robot_pose_from_blocks(data: bytes) -> Pose | None:
    """`get_dynamic_map_diff` yanıtındaki `robot_data` içinden robotun yeri."""
    for kind, _head, body in iter_blocks(data):
        if kind == _ROBOT:
            return _pose(body)
    return None
