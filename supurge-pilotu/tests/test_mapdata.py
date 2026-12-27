from __future__ import annotations

import base64
import struct

import pytest

from pilot.mapdata import FILL, FLOOR, ROOM_BASE, UNKNOWN, WALL, MapError, parse_map, robot_pose_from_blocks

from .fake_robot import FakeS8, at, block, map_file


def image(rows: list[list[int]], left: int = 500, top: int = 600) -> bytes:
    """rows[0] haritanın en altıdır (en küçük y)."""
    body = bytes(v for row in rows for v in row)
    return block(2, body, struct.pack('<Iiiii', 0, top, left, len(rows), len(rows[0])))


def test_pikseller_arayuz_kodlarina_cevrilir_ve_bos_kenar_atilir():
    data = parse_map(
        map_file(
            [
                image(
                    [
                        [0, 0, 0, 0, 0, 0],
                        [0, 1, 1, 1, 1, 0],
                        [0, 1, 16 * 8 + 7, 255, 1, 0],
                        [0, 1, 16 * 8, 16 * 8 + 1, 1, 0],
                    ]
                )
            ]
        )
    )
    assert (data.width, data.height, data.left, data.top) == (4, 3, 501, 601)
    assert list(data.cells) == [
        *(WALL, WALL, WALL, WALL),
        *(WALL, ROOM_BASE + 16, FLOOR, WALL),
        *(WALL, FILL, WALL, WALL),
    ]
    assert data.room_ids == [16]
    assert UNKNOWN not in data.cells


def test_robot_istasyon_ve_bolgeler_okunur():
    data = parse_map(
        map_file(
            [
                image([[1, 1], [1, 135]]),
                block(1, struct.pack('<ii', 25000, 30000)),
                block(8, struct.pack('<iii', 25100, 30200, -90)),
                block(9, struct.pack('<8H', *range(8)), struct.pack('<I', 1)),
                block(10, struct.pack('<8H', *range(10, 18)), struct.pack('<I', 2)),
                block(12, struct.pack('<8H', *range(20, 28)), struct.pack('<I', 1)),
                block(99, b'bilinmeyen'),
                block(34, struct.pack('<BIBI', 3, 5, 35, 4_000_000_000), struct.pack('<I', 2)),
            ]
        )
    )
    assert data.charger.as_dict() == {'x': 25000, 'y': 30000, 'a': None}
    assert data.robot.as_dict() == {'x': 25100, 'y': 30200, 'a': -90}
    assert data.no_go == [list(range(8))]
    assert data.walls == [[10, 11, 12, 13], [14, 15, 16, 17]]
    assert data.no_mop == [list(range(20, 28))]
    assert data.nonce == 4_000_000_000


def test_sahte_robotun_haritasi_okunur():
    data = parse_map(FakeS8()('get_map_v1'))
    assert data.room_ids == [16, 17, 18]
    assert (data.charger.x, data.charger.y) == at(0.25, 2.0)
    sent = data.as_dict()
    assert len(base64.b64decode(sent['cells'])) == sent['w'] * sent['h']


@pytest.mark.parametrize(
    'raw',
    [
        b'',
        b'zz' + bytes(40),
        map_file([]),
        map_file([image([[0, 0], [0, 0]])]),
        map_file([block(2, bytes(4), struct.pack('<Iiiii', 0, 0, 0, 50, 50))]),
    ],
)
def test_bozuk_ya_da_bos_harita_anlasilir_hata_verir(raw):
    with pytest.raises(MapError):
        parse_map(raw)


def test_yarim_kalan_dosya_cokmez():
    raw = FakeS8()('get_map_v1')
    for size in range(0, len(raw), 997):
        try:
            parse_map(raw[:size])
        except MapError:
            pass


def test_kucuk_konum_yanitindan_robotun_yeri():
    blocks = block(77, b'x') + block(8, struct.pack('<iii', 1, 2, 3))
    assert robot_pose_from_blocks(blocks).as_dict() == {'x': 1, 'y': 2, 'a': 3}
    assert robot_pose_from_blocks(block(77, b'x')) is None
