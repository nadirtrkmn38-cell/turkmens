"""Testler için gerçek S8 gibi davranan sahte robot.

Komutları robotun yaptığı gibi uygular: hareket komutu yalnızca verilen süre kadar geçerlidir,
eski sıra numaralı komut yok sayılır, robot duvara çarpınca durur. Haritayı gerçek dosya
biçiminde üretir. `simulator()` onu python-roborock kütüphanesinin arkasına yerleştirir; böylece
testler kütüphanenin gerçek kodundan geçer.
"""

from __future__ import annotations

import asyncio
import base64
import math
import struct
import time
from collections.abc import Callable
from typing import Any

from roborock.data import HomeDataProduct, RoborockCategory
from roborock.data.v1.v1_code_mappings import RoborockStateCode
from roborock.testing import V1VacuumSimulator

CELL = 50
LEFT = TOP = 480  # hücre; robotların haritası da 25 metre civarından başlar
RADIUS = 175

# [oda numarası, x0, y0, x1, y1] metre
HOME = [
    (16, 0, 0, 5.6, 4.0),
    (17, 5.7, 0, 9.0, 4.0),
    (18, 0, 4.1, 9.0, 5.3),
    (18, 2.0, 4.0, 2.9, 4.1),  # kapılar
    (18, 7.0, 4.0, 7.9, 4.1),
]
ROOMS = {16: 'Salon', 17: 'Mutfak', 18: 'Koridor'}


def at(x: float, y: float) -> tuple[int, int]:
    """Evdeki bir noktanın (metre) robot koordinatı (mm)."""
    return round(LEFT * CELL + x * 1000), round(TOP * CELL + y * 1000)


def rasterize(areas: list[tuple[int, float, float, float, float]]) -> tuple[bytes, int, int]:
    """Dikdörtgenlerden robotun piksel haritası: oda = numara*8+7, duvar = 1, dışarısı = 0."""
    w = round(max(a[3] for a in areas) * 1000 / CELL) + 4
    h = round(max(a[4] for a in areas) * 1000 / CELL) + 4
    px = bytearray(w * h)
    for room, x0, y0, x1, y1 in areas:
        for y in range(round(y0 * 1000 / CELL), round(y1 * 1000 / CELL)):
            for x in range(round(x0 * 1000 / CELL), round(x1 * 1000 / CELL)):
                px[(y + 2) * w + x + 2] = room * 8 + 7
    floor = bytes(px)
    for y in range(h):
        for x in range(w):
            if floor[y * w + x]:
                continue
            near = (
                floor[j * w + i]
                for j in range(max(0, y - 1), min(h, y + 2))
                for i in range(max(0, x - 1), min(w, x + 2))
            )
            if any(near):
                px[y * w + x] = 1
    return bytes(px), w, h


def block(kind: int, body: bytes, extra: bytes = b'') -> bytes:
    return struct.pack('<HHI', kind, 8 + len(extra), len(body)) + extra + body


def map_file(blocks: list[bytes]) -> bytes:
    body = b''.join(blocks)
    return struct.pack('<2sHIHHII', b'rr', 20, len(body), 1, 0, 0, 0) + body


class FakeS8:
    def __init__(self, *, docked: bool = True, diff: bool = False, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self.diff = diff  # get_dynamic_map_diff destekleniyor mu
        self.state = 8 if docked else 3
        self.error = 0
        self.battery = 87
        self.refuse: dict[str, int] = {}  # komut adı -> kaç kez "action locked" yanıtı verilecek
        self.freeze_pose = False  # kumanda kipinde konum bildirmeyen sürüm
        self.has_map = True
        self.log: list[tuple[float, str, Any]] = []
        self.nonce = 7001

        self.pixels, self.w, self.h = rasterize(HOME)
        self.dock = (*at(0.25, 2.0), 0)
        self.x, self.y = (float(v) for v in at(0.25, 2.0))
        self.a = 0.0  # radyan
        self.shown = self._pose()
        self.v = self.omega = 0.0
        self.until = -1e9
        self.seq = 0
        self.target: tuple[float, float] | None = None
        self.bumped = False
        self._t = clock()

    # ---------------------------------------------------------------- fizik

    def settle(self) -> None:
        """Geçen süreyi küçük adımlarla uygular."""
        now = self.clock()
        while self._t < now:
            dt = min(0.02, now - self._t)
            self._t += dt
            if self.state == 4 and self._t <= self.until:
                self.a += self.omega * dt
                step = self.v * 1000 * dt
                self._advance(math.cos(self.a) * step, math.sin(self.a) * step)
            elif self.state in (6, 16) and self.target:
                dx, dy = self.target[0] - self.x, self.target[1] - self.y
                left = math.hypot(dx, dy)
                step = min(left, 300 * dt)
                if left > 1:
                    self.a = math.atan2(dy, dx)
                    self.x += dx / left * step
                    self.y += dy / left * step
                else:
                    self.state = 8 if self.state == 6 else 3
                    self.target = None
        if not (self.freeze_pose and self.state == 4):
            self.shown = self._pose()

    def _advance(self, dx: float, dy: float) -> None:
        if self._free(self.x + dx, self.y + dy):
            self.x += dx
            self.y += dy
        else:
            self.bumped = True

    def _free(self, x: float, y: float) -> bool:
        for i in range(12):
            px = x + math.cos(i * math.pi / 6) * RADIUS
            py = y + math.sin(i * math.pi / 6) * RADIUS
            i, j = int(px // CELL) - LEFT + 2, int(py // CELL) - TOP + 2
            if not (0 <= i < self.w and 0 <= j < self.h) or self.pixels[j * self.w + i] < 8:
                return False
        return True

    def _pose(self) -> tuple[int, int, int]:
        deg = math.degrees(self.a)
        return round(self.x), round(self.y), round((deg + 180) % 360 - 180)

    @property
    def moving(self) -> bool:
        self.settle()
        return self.state == 4 and self.clock() <= self.until and (self.v != 0 or self.omega != 0)

    # ---------------------------------------------------------------- komutlar

    def __call__(self, method: str, params: Any = None) -> Any:
        """Robotun JSON yanıtı. Reddedilen komut kütüphanedeki gibi hata fırlatır."""
        self.settle()
        self.log.append((self.clock(), method, params))
        if self.refuse.get(method, 0) > 0:
            self.refuse[method] -= 1
            raise RuntimeError({'code': -10003, 'message': 'action locked'})
        handler = getattr(self, f'_{method}', None)
        return handler(params) if handler else 'ok'

    def _app_rc_start(self, _params: Any) -> str:
        self.state = 4
        self.seq = 0
        self.v = self.omega = 0.0
        return 'ok'

    def _app_rc_move(self, params: Any) -> str:
        move = params[0]
        if self.state == 4 and move['seqnum'] > self.seq:
            self.seq = move['seqnum']
            self.v = max(-0.3, min(0.3, move['velocity']))
            self.omega = move['omega']
            self.until = self.clock() + move['duration'] / 1000
        return 'ok'

    def _app_rc_end(self, _params: Any) -> str:
        if self.state == 4:
            self.state = 3
        return 'ok'

    def _app_goto_target(self, params: Any) -> str:
        self.target = (float(params[0]), float(params[1]))
        self.state = 16
        return 'ok'

    def _app_charge(self, _params: Any) -> str:
        self.target = (float(self.dock[0]), float(self.dock[1]))
        self.state = 6
        return 'ok'

    def _app_stop(self, _params: Any) -> str:
        self.state = 3
        self.target = None
        return 'ok'

    def _app_pause(self, _params: Any) -> str:
        self.state = 10
        return 'ok'

    def _app_start(self, _params: Any) -> str:
        self.state = 5
        return 'ok'

    def _get_room_mapping(self, _params: Any) -> list[list[Any]]:
        return [[number, str(1000 + number), 1] for number in ROOMS]

    def _get_map_v1(self, _params: Any) -> bytes:
        if not self.has_map:
            return map_file([])
        size = struct.pack('<Iiiii', 0, TOP - 2, LEFT - 2, self.h, self.w)
        blocks = [
            block(2, self.pixels, size),
            block(1, struct.pack('<iii', *self.dock)),
            block(8, struct.pack('<iii', *self.shown)),
        ]
        if self.diff:
            blocks.append(block(34, struct.pack('<BI', 35, self.nonce), struct.pack('<I', 1)))
        return map_file(blocks)

    def _get_dynamic_map_diff(self, params: Any) -> Any:
        if not self.diff:
            return 'unknown_method'
        if params['nonce'] != self.nonce:
            return {'result': 1, 'nonce': self.nonce}
        pose = block(8, struct.pack('<iii', *self.shown))
        return {'result': 0, 'nonce': self.nonce, 'diff': {}, 'robot_data': base64.b64encode(pose).decode()}

    # ---------------------------------------------------------------- testlerin soruları

    def sent(self, method: str) -> list[Any]:
        return [params for _, name, params in self.log if name == method]


class S8Simulator(V1VacuumSimulator):
    """Kütüphanenin sahte bulutuna takılan S8. Yanıtlar ağdaki gibi gecikir."""

    def __init__(self, robot: FakeS8, duid: str = 's8-test', name: str = 'S8', latency: float = 0.0) -> None:
        product = HomeDataProduct(
            id='p-s8', name='Roborock S8', model='roborock.vacuum.a51', category=RoborockCategory.VACUUM
        )
        methods = [m[1:] for m in dir(FakeS8) if m.startswith(('_app_', '_get_'))]
        handlers = {m: (lambda params, m=m: robot(m, params)) for m in [*methods, 'find_me']}
        handlers['get_status'] = lambda _params: [self.get_status_dict()]
        super().__init__(duid=duid, product=product, custom_handlers=handlers)
        self.device_info.name = name
        self.robot = robot
        self.latency = latency

    def leave_lan(self) -> None:
        """Robota ev ağından ulaşılamaz olur, yalnızca internet yolu kalır."""
        self.local_channel.reachable = False

    def get_status_dict(self) -> dict[str, Any]:
        self.robot.settle()
        self.status.state = RoborockStateCode(self.robot.state)
        self.status.battery = self.robot.battery
        return {**super().get_status_dict(), 'state': self.robot.state, 'error_code': self.robot.error}

    async def _handle_publish(self, message: Any, channel: Any) -> None:
        if not self.latency:
            await super()._handle_publish(message, channel)
            return

        async def later() -> None:
            await asyncio.sleep(self.latency)
            await super(S8Simulator, self)._handle_publish(message, channel)

        task = asyncio.create_task(later())
        self._late = {*getattr(self, '_late', ()), task}
        task.add_done_callback(lambda t: self._late.discard(t))
