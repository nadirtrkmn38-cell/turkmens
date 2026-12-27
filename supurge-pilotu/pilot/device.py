"""python-roborock cihazının sürücüye gereken kadarı.

Sürücü yalnızca bu sınıfı tanır; testlerde yerine sahte bir cihaz konabilir.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from roborock.devices.device import RoborockDevice
from roborock.exceptions import RoborockException


@dataclass(frozen=True)
class Status:
    state: int | None = None
    battery: int | None = None
    error: int | None = None


class Device:
    def __init__(self, raw: RoborockDevice) -> None:
        self._raw = raw
        self._props = raw.v1_properties

    @staticmethod
    def usable(raw: RoborockDevice) -> bool:
        """Yalnızca V1 protokollü süpürgeler (S serisi) uzaktan kumandayı bu yolla destekler."""
        return raw.v1_properties is not None

    @property
    def id(self) -> str:
        return self._raw.duid

    @property
    def name(self) -> str:
        return self._raw.name

    @property
    def product(self) -> str:
        return self._raw.product.name

    @property
    def online(self) -> bool:
        info = self._raw.device_info.online
        return self._raw.is_connected and self._raw.is_online is not False and info is not False

    async def ready(self) -> None:
        """İlk bağlantı kurulup robotun özellikleri okunana kadar bekler; kütüphane arkada dener."""
        connected = asyncio.Event()
        remove = self._raw.add_ready_callback(lambda _device: connected.set())
        try:
            await connected.wait()
        finally:
            remove()

    @property
    def local(self) -> bool:
        """Komutlar ev ağından mı gidiyor (True), Roborock sunucusu üzerinden mi (False)?"""
        return self._raw.is_local_connected

    async def send(self, method: str, params: Any = None) -> Any:
        return await self._props.command.send(method, params)

    async def refresh(self) -> Status:
        await self._props.status.refresh()
        return self.status

    @property
    def status(self) -> Status:
        s = self._props.status
        return Status(_int(s.state), s.battery, _int(s.error_code))

    def on_status(self, callback: Callable[[], None]) -> Callable[[], None]:
        """Robot durumunu kendiliğinden bildirdiğinde çağrılır; aboneliği bitiren işlevi verir."""
        return self._props.status.add_update_listener(callback)

    async def fetch_map(self) -> bytes:
        # map_content.refresh() her seferinde resim de çizer; burada yalnızca ham veri gerekir.
        data = await self._props.map_content.rpc_channel.send_command('get_map_v1')
        if not isinstance(data, bytes):
            raise RoborockException('Harita beklenen biçimde gelmedi')
        return data

    async def room_names(self) -> dict[int, str]:
        await self._props.rooms.refresh()
        return {number: room.raw_name for number, room in self._props.rooms.room_map.items() if room.raw_name}


def _int(value: Any) -> int | None:
    return None if value is None else int(getattr(value, 'value', value))
