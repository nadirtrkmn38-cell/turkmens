"""Sürücü testleri için hızlı zaman ve ağ benzetimi.

Testler dakikalarca süren sürüşleri gerçek zamanda beklemesin diye olay döngüsünün saati,
yapacak iş kalmadığında bir sonraki zamanlayıcıya atlar.
"""

from __future__ import annotations

import asyncio
import selectors
from collections.abc import Awaitable, Callable
from typing import Any

from roborock.exceptions import RoborockException, RoborockUnsupportedFeature

from pilot.device import Status
from pilot.driver import Driver

from .fake_robot import FakeS8


class _Jump(selectors.SelectSelector):
    skipped = 0.0
    idle = 0  # saat ilerlemeden geçen tur

    def select(self, timeout: float | None = None) -> list[Any]:
        ready = super().select(0)
        if not ready and timeout:
            self.skipped += timeout
            self.idle = 0
        else:
            self.idle += 1
            if self.idle > 10_000:
                raise RuntimeError('döngü boşa dönüyor, zaman ilerlemiyor')
        return ready


class FastLoop(asyncio.SelectorEventLoop):
    def __init__(self) -> None:
        self._jump = _Jump()
        super().__init__(self._jump)

    def time(self) -> float:
        return self._jump.skipped


def simulate(scenario: Callable[[], Awaitable[None]]) -> None:
    with asyncio.Runner(loop_factory=FastLoop) as runner:
        runner.run(scenario())


class FakeDevice:
    """pilot.device.Device'ın yerine geçer; komutlar ağ gecikmesiyle sahte robota ulaşır."""

    id = 'test'
    name = 'S8'

    def __init__(self, robot: FakeS8, latency: float = 0.02) -> None:
        self.robot = robot
        self.latency = latency
        self.local = True
        self.cut = False  # ağ koptu: istek varmaz, yanıt gelmez
        self.status = Status()
        self.listeners: list[Callable[[], None]] = []

    async def send(self, method: str, params: Any = None) -> Any:
        await self._travel()
        try:
            answer = self.robot(method, params)
        except RuntimeError as err:
            answer = RoborockException(str(err))
        if answer == 'unknown_method':
            answer = RoborockUnsupportedFeature()
        await self._travel()
        if isinstance(answer, Exception):
            raise answer
        return answer

    async def _travel(self) -> None:
        if self.cut:
            await asyncio.sleep(10)
            raise RoborockException('Command timed out after 10s')
        await asyncio.sleep(self.latency)

    async def refresh(self) -> Status:
        await self._travel()
        self.robot.settle()
        self.status = Status(self.robot.state, self.robot.battery, self.robot.error)
        await self._travel()
        return self.status

    def on_status(self, callback: Callable[[], None]) -> Callable[[], None]:
        self.listeners.append(callback)
        return lambda: self.listeners.remove(callback)

    async def fetch_map(self) -> bytes:
        await asyncio.sleep(0.15)
        answer = await self.send('get_map_v1')
        await asyncio.sleep(0.25)
        return answer

    async def room_names(self) -> dict[int, str]:
        return {16: 'Salon', 17: 'Mutfak'}


class Bench:
    """Sahte robot, sürücü ve arayüze giden mesajlar bir arada."""

    def __init__(self, **robot: Any) -> None:
        loop = asyncio.get_running_loop()
        self.now = loop.time
        self.robot = FakeS8(clock=loop.time, **robot)
        self.device = FakeDevice(self.robot)
        self.events: list[tuple[float, str, dict[str, Any]]] = []
        self.driver = Driver(self.device, self._note, clock=loop.time)  # type: ignore[arg-type]
        self.driver.viewers = 1

    def _note(self, kind: str, **data: Any) -> None:
        self.events.append((self.now(), kind, data))

    async def __aenter__(self) -> Bench:
        await self.driver.start()
        await asyncio.sleep(1)  # ilk durum ve harita gelsin
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.driver.close()

    def got(self, kind: str) -> list[dict[str, Any]]:
        return [data for _, name, data in self.events if name == kind]

    async def hold(self, v: float, w: float, seconds: float) -> None:
        """Arayüz gibi saniyede on kez aynı hızı ister."""
        end = self.now() + seconds
        while self.now() < end:
            self.driver.drive(v, w)
            await asyncio.sleep(0.1)

    def where(self) -> tuple[float, float]:
        self.robot.settle()
        return self.robot.x, self.robot.y
