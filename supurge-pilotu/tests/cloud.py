"""Roborock sunucusunun ve ağın yerine geçen test ortamı.

Yalnızca dışarıya giden uçlar değiştirilir: giriş istekleri, robot listesi ve kanallar.
Komut kodlama, yanıt eşleştirme, ev ağı/internet geçişi kütüphanenin kendi kodudur.
"""

from __future__ import annotations

import contextlib
import datetime
from collections.abc import Iterator
from unittest.mock import patch

from roborock.data import HomeData, HomeDataRoom, UserData
from roborock.exceptions import RoborockInvalidCode
from roborock.testing.cloud import DEFAULT_USER_DATA

from .fake_robot import ROOMS, S8Simulator

CODE = '123456'


class Cloud:
    def __init__(self, *robots: S8Simulator) -> None:
        self.robots = {r.duid: r for r in robots}
        self.codes: list[str] = []  # kod istenen adresler
        self.fail: Exception | None = None  # sıradaki isteklerin vereceği hata
        self.unauthorized = None

    def _check(self) -> None:
        if self.fail:
            raise self.fail

    async def request_code(self, client: object) -> None:
        self._check()
        self.codes.append(client._username)  # type: ignore[attr-defined]

    async def login(self, _client: object, code: str) -> UserData:
        self._check()
        if code != CODE:
            raise RoborockInvalidCode('Invalid code')
        return DEFAULT_USER_DATA

    async def home(self, _client: object) -> HomeData:
        self._check()
        return HomeData(
            id=1,
            name='Ev',
            devices=[r.device_info for r in self.robots.values()],
            products=list({r.product.id: r.product for r in self.robots.values()}.values()),
            received_devices=[],
            rooms=[HomeDataRoom(id=1000 + number, name=name) for number, name in ROOMS.items()],
        )

    def v1_channel(self, _user, params, _session, device, _cache):
        self.unauthorized = params.unauthorized_hook
        return self.robots[device.duid].v1_channel

    @contextlib.contextmanager
    def installed(self) -> Iterator[Cloud]:
        async def base_url(_client: object) -> str:
            return 'https://euiot.roborock.com'

        short = datetime.timedelta(seconds=0.2)
        api = 'roborock.web_api.RoborockApiClient'
        with (
            patch(f'{api}.request_code_v4', lambda client: self.request_code(client)),
            patch(f'{api}.code_login_v4', lambda client, code: self.login(client, code)),
            patch(f'{api}.base_url', property(base_url)),
            patch('roborock.web_api.UserWebApiClient.get_home_data', lambda client: self.home(client)),
            patch('roborock.devices.device_manager.create_v1_channel', self.v1_channel),
            patch('roborock.devices.device.MIN_BACKOFF_INTERVAL', short),
            patch('roborock.devices.device.MAX_BACKOFF_INTERVAL', short),
        ):
            yield self
