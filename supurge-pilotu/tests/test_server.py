"""Tarayıcıdan robota kadar bütün yol: WebSocket, oturum, sürücü ve gerçek python-roborock."""

from __future__ import annotations

import asyncio
import contextlib
import json
import math
import stat
import sys
from collections.abc import AsyncIterator
from typing import Any

import pytest
from aiohttp import ClientSession, WSMsgType, WSServerHandshakeError
from aiohttp.test_utils import TestServer
from roborock.exceptions import RoborockException, RoborockInvalidCredentials, RoborockTooFrequentCodeRequests

from pilot.server import HUB, create_app
from pilot.store import Store

from .cloud import CODE, Cloud
from .fake_robot import FakeS8, S8Simulator, at


class Window:
    """Açık bir oyun penceresi: gelen mesajları biriktirir."""

    def __init__(self, ws: Any) -> None:
        self.ws = ws
        self.seen: list[dict[str, Any]] = []
        self._read = asyncio.create_task(self._reader())
        self._news = asyncio.Event()

    async def _reader(self) -> None:
        async for frame in self.ws:
            if frame.type is WSMsgType.TEXT:
                self.seen.append(frame.json())
                self._news.set()

    async def send(self, kind: str, **data: Any) -> None:
        await self.ws.send_json({'t': kind, **data})

    async def until(self, kind: str, seconds: float = 8, **expected: Any) -> dict[str, Any]:
        """Beklenen mesajı bekler; aynı türden daha eskilerini atar, diğer türlere dokunmaz."""
        async with asyncio.timeout(seconds):
            while True:
                same = [m for m in self.seen if m['t'] == kind]
                for i, message in enumerate(same):
                    if all(message.get(k) == v for k, v in expected.items()):
                        old = {id(m) for m in same[: i + 1]}
                        self.seen = [m for m in self.seen if id(m) not in old]
                        return message
                self._news.clear()
                await self._news.wait()

    async def drive(self, v: float, w: float, seconds: float) -> None:
        for _ in range(round(seconds / 0.1)):
            await self.send('drive', v=v, w=w)
            await asyncio.sleep(0.1)

    async def close(self) -> None:
        await self.ws.close()
        self._read.cancel()


class Stage:
    """Sahte bulut, sunucu ve pencereler."""

    def __init__(self, server: TestServer, http: ClientSession, cloud: Cloud, store: Store) -> None:
        self.server = server
        self.http = http
        self.cloud = cloud
        self.store = store
        self.url = f'http://127.0.0.1:{server.port}'

    @property
    def robot(self) -> FakeS8:
        return next(iter(self.cloud.robots.values())).robot

    @property
    def hub(self) -> Any:
        return self.server.app[HUB]

    async def open(self) -> Window:
        return Window(await self.http.ws_connect(f'{self.url}/ws', origin=self.url))

    async def signed_in(self) -> Window:
        """Giriş yapıp haritayı görmüş pencere."""
        w = await self.open()
        await w.until('session', phase='signed_out')
        await w.send('code', email='ali@example.com')
        await w.until('session', phase='code_sent')
        await w.send('login', code=CODE)
        await w.until('session', phase='ready')
        await w.until('map')
        await w.until('status')
        return w

    async def driving(self) -> Window:
        w = await self.signed_in()
        await w.send('arm', on=True)
        await w.until('armed', on=True)
        return w


@contextlib.asynccontextmanager
async def stage(folder: Any, *robots: S8Simulator) -> AsyncIterator[Stage]:
    cloud = Cloud(*(robots or [S8Simulator(FakeS8())]))
    with cloud.installed():
        store = Store(folder / 'ayar')
        server = TestServer(create_app(store))
        await server.start_server()
        async with ClientSession() as http:
            try:
                yield Stage(server, http, cloud, store)
            finally:
                await server.close()


async def test_giris_yapip_robotu_surer(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.open()
        await w.until('session', phase='signed_out')
        await w.send('code', email=' ali@example.com ')
        assert (await w.until('session', phase='code_sent'))['email'] == 'ali@example.com'
        assert s.cloud.codes == ['ali@example.com']

        await w.send('login', code='000000')
        await w.until('session', phase='signing_in')
        await w.until('session', phase='code_sent')
        assert 'Kod yanlış' in (await w.until('problem'))['msg']

        await w.send('login', code=CODE)
        assert (await w.until('session', phase='ready'))['device'] == {'id': 's8-test', 'name': 'S8'}
        sent_map = (await w.until('map'))['map']
        assert sent_map['rooms'] == {'16': 'Salon', '17': 'Mutfak', '18': 'Koridor'}
        assert (await w.until('status'))['battery'] == 87

        await w.send('arm', on=True)
        await w.until('armed', on=True)
        await w.drive(0.3, 0, 2)
        await w.send('stop')
        await asyncio.sleep(0.4)
        assert not s.robot.moving
        moved = s.robot.x - at(0.25, 2.0)[0]
        assert moved == pytest.approx(600, abs=120)
        pose = await w.until('pose', x=round(s.robot.x))
        assert pose['age'] < 1500

        await w.send('arm', on=False)
        await w.until('armed', on=False)
        await asyncio.sleep(0.2)
        assert s.robot.state == 3
        await w.close()


async def test_hedef_istasyon_ve_bulma(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.signed_in()
        x, y = at(1.2, 2.0)
        await w.send('goto', x=x + 0.4, y=y)
        await w.until('status', state='goto')
        await w.until('status', state='idle')
        assert math.dist((s.robot.x, s.robot.y), (x, y)) < 5
        await w.send('dock')
        await w.until('status', state='returning')
        await w.until('status', state='charging')
        await w.send('find')
        await w.until('found')
        await w.close()


async def test_surus_yapan_pencere_kapaninca_robot_durur(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.driving()
        await w.drive(0.3, 0, 0.6)
        await w.close()
        await asyncio.sleep(0.4)
        assert not s.robot.moving
        assert s.robot.state == 3, 'direksiyon da bırakılmalı'


async def test_direksiyon_tek_penceredededir_ama_dur_hepsinden_calisir(tmp_path):
    async with stage(tmp_path) as s:
        first = await s.driving()
        second = await s.open()
        await second.until('session', phase='ready')
        await second.until('map')
        await second.until('armed', on=False)

        start = s.robot.x
        await second.drive(0.3, 0, 0.5)
        assert s.robot.x == start, 'direksiyonda olmayan pencere süremez'

        await first.drive(0.2, 0, 0.5)
        await second.send('stop')
        await asyncio.sleep(0.15)
        assert not s.robot.moving

        await second.send('arm', on=True)
        await second.until('armed', on=True)
        await first.until('armed', on=False)
        assert 'başka bir pencereye' in (await first.until('notice'))['msg']
        before = s.robot.x
        await first.drive(0.3, 0, 0.4)
        assert s.robot.x == pytest.approx(before, abs=1)
        await second.drive(0.3, 0, 0.5)
        assert s.robot.x > before + 50

        await first.close()
        await asyncio.sleep(0.2)
        assert s.robot.state == 4, 'eski pencerenin kapanması yeni sürücüyü etkilemez'
        await second.close()


async def test_temizlik_surerken_direksiyon_izin_ister(tmp_path):
    robot = FakeS8(docked=False)
    robot.state = 5
    async with stage(tmp_path, S8Simulator(robot)) as s:
        w = await s.signed_in()
        await w.send('arm', on=True)
        assert 'temizlik yapıyor' in (await w.until('error'))['msg']
        await w.send('arm', on=True, force=True)
        await w.until('armed', on=True)
        await w.close()


async def test_oturum_saklanir_ve_sonraki_acilista_kod_istenmez(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.signed_in()
        await w.close()
    account = tmp_path / 'ayar' / 'hesap.json'
    if sys.platform != 'win32':
        assert stat.S_IMODE(account.stat().st_mode) == 0o600
        assert stat.S_IMODE(account.parent.stat().st_mode) == 0o700

    async with stage(tmp_path) as s:
        w = await s.open()
        await w.until('session', phase='ready')
        await w.until('map')
        assert s.cloud.codes == []

        await w.send('logout')
        await w.until('session', phase='signed_out')
        assert not account.exists()
        assert list(account.parent.iterdir()) == []
        await w.close()


async def test_surerken_hesap_degistirilir(tmp_path):
    robot = FakeS8()
    async with stage(tmp_path, S8Simulator(robot)) as s:
        w = await s.signed_in()
        await w.send('arm', on=True)
        await w.until('armed', on=True)
        await w.send('logout')
        assert (await w.until('session', phase='signed_out'))['email'] is None
        assert robot.state != 7, 'eski hesabın robotu kumanda kipinde bırakılmaz'

        await w.send('code', email='veli@example.com')
        await w.until('session', phase='code_sent')
        await w.send('login', code=CODE)
        assert (await w.until('session', phase='ready'))['email'] == 'veli@example.com'
        await w.until('map')
        assert json.loads((tmp_path / 'ayar' / 'hesap.json').read_text('utf-8'))['email'] == 'veli@example.com'
        await w.close()


async def test_birden_fazla_robotta_secim_yapilir(tmp_path):
    salon = S8Simulator(FakeS8(), duid='a', name='Salondaki')
    ust = S8Simulator(FakeS8(), duid='b', name='Üst kattaki')
    async with stage(tmp_path, salon, ust) as s:
        w = await s.open()
        await w.send('code', email='ali@example.com')
        await w.until('session', phase='code_sent')
        await w.send('login', code=CODE)
        chosen = await w.until('session', phase='choose')
        assert [(d['id'], d['name'], d['product']) for d in chosen['devices']] == [
            ('a', 'Salondaki', 'Roborock S8'),
            ('b', 'Üst kattaki', 'Roborock S8'),
        ]
        await w.send('select', id='b')
        ready = await w.until('session', phase='ready')
        assert (ready['device']['name'], ready['robots']) == ('Üst kattaki', 2)
        await w.until('map')
        await w.send('arm', on=True)
        await w.until('armed', on=True)
        assert (salon.robot.state, ust.robot.state) == (8, 4)

        await w.send('switch')
        await w.until('session', phase='choose')
        await asyncio.sleep(0.2)
        assert ust.robot.state == 3, 'robot değiştirilince eskisinin direksiyonu bırakılır'
        await w.send('select', id='a')
        await w.until('session', phase='ready')
        await w.close()


async def test_robot_kapaliyken_beklenir_acilinca_devam_edilir(tmp_path, monkeypatch):
    sim = S8Simulator(FakeS8())
    monkeypatch.setattr('pilot.session.CONNECT_WAIT', 1.0)
    monkeypatch.setattr('roborock.devices.rpc.v1_channel._TIMEOUT', 0.3)
    async with stage(tmp_path, sim) as s:
        sim.set_online(False)
        w = await s.open()
        await w.send('code', email='ali@example.com')
        await w.until('session', phase='code_sent')
        await w.send('login', code=CODE)
        await w.until('session', phase='connecting')
        assert 'yanıt vermiyor' in (await w.until('session', phase='failed'))['msg']
        sim.set_online(True)
        await w.until('session', phase='ready')
        await w.until('map')
        await w.close()


async def test_haritasiz_robotta_ne_yapilacagi_soylenir(tmp_path):
    robot = FakeS8()
    robot.has_map = False
    async with stage(tmp_path, S8Simulator(robot)) as s:
        w = await s.open()
        await w.send('code', email='ali@example.com')
        await w.until('session', phase='code_sent')
        await w.send('login', code=CODE)
        await w.until('session', phase='ready')
        assert 'haritasını çıkar' in (await w.until('session', phase='failed', seconds=15))['msg']
        robot.has_map = True
        await w.until('session', phase='ready')
        await w.until('map')
        await w.close()


@pytest.mark.parametrize(
    ('error', 'text'),
    [
        (RoborockTooFrequentCodeRequests('x'), 'çok fazla deneme'),
        (RoborockException('Network error contacting https://...'), 'kabul etmedi'),
        (TimeoutError(), 'ulaşılamadı'),
    ],
)
async def test_kod_istenemezse_nedeni_soylenir(tmp_path, error, text):
    async with stage(tmp_path) as s:
        s.cloud.fail = error
        w = await s.open()
        await w.send('code', email='ali@example.com')
        assert text in (await w.until('problem'))['msg']
        s.cloud.fail = None
        await w.send('code', email='ali@example.com')
        await w.until('session', phase='code_sent')
        await w.close()


async def test_internet_yokken_yeniden_denenir(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.signed_in()
        await w.close()
    (tmp_path / 'ayar' / 'robotlar.json').unlink()
    async with stage(tmp_path) as s:
        s.cloud.fail = RoborockException('x')
        await s.hub.session.retry()
        w = await s.open()
        await w.until('session', phase='failed')
        s.cloud.fail = None
        await w.send('retry')
        await w.until('session', phase='ready')
        await w.close()


async def test_oturum_gecersizse_yeniden_giris_istenir(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.signed_in()
        await w.close()
    (tmp_path / 'ayar' / 'robotlar.json').write_bytes(b'bozuk')
    cloud = Cloud(S8Simulator(FakeS8()))
    cloud.fail = RoborockInvalidCredentials('x')
    with cloud.installed():
        server = TestServer(create_app(Store(tmp_path / 'ayar')))
        await server.start_server()
        async with ClientSession() as http:
            w = await Stage(server, http, cloud, Store(tmp_path / 'ayar')).open()
            assert 'süresi dolmuş' in (await w.until('session', phase='signed_out'))['msg']
            await w.close()
        await server.close()


async def test_oturum_dolsa_da_ev_agindan_surmeye_devam_eder(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.driving()
        s.cloud.unauthorized()
        await asyncio.sleep(0.2)
        before = s.robot.x
        await w.drive(0.2, 0, 0.6)
        assert s.hub.session.phase == 'ready'
        assert s.robot.x > before + 40
        await w.close()


async def test_yalnizca_internetten_bagliyken_oturum_dolarsa_robot_durur_ve_giris_istenir(tmp_path):
    sim = S8Simulator(FakeS8())
    async with stage(tmp_path, sim) as s:
        w = await s.driving()
        sim.leave_lan()
        await w.until('status', link='cloud')
        before = s.robot.x
        await w.drive(0.2, 0, 0.6)
        assert s.robot.x > before + 40
        s.cloud.unauthorized()
        assert 'süresi dolmuş' in (await w.until('session', phase='signed_out'))['msg']
        assert not s.robot.moving
        await w.close()


async def test_anlamsiz_mesajlar_sunucuyu_etkilemez(tmp_path):
    async with stage(tmp_path) as s:
        w = await s.driving()
        for text in ('', '[]', '{', '1', '{"t":null}', '{"t":"yok"}', '{"t":"drive","v":"hızlı","w":null}'):
            await w.ws.send_str(text)
        await w.send('goto', x='a', y=None)
        await w.send('drive', v=1e999, w=0)
        await asyncio.sleep(0.3)
        assert not s.robot.moving
        await w.drive(0.2, 0, 0.4)
        assert s.robot.x > at(0.25, 2.0)[0] + 20
        await w.close()


async def test_sayfa_yalnizca_bu_bilgisayardan_acilir(tmp_path):
    async with stage(tmp_path) as s:
        async with s.http.get(s.url) as page:
            text = await page.text()
            assert page.status == 200
            assert 'data-bridge="local"' in text
            assert '<form data-step="email">' in text
            assert "frame-ancestors 'none'" in page.headers['Content-Security-Policy']
        async with s.http.get(f'{s.url}/js/main.js') as script:
            assert script.headers['Content-Type'].startswith('text/javascript')
        for path in ('/../pilot/server.py', '/%2e%2e/pilot/server.py', '/js', '/yok.js', '/..%2fpilot%2fserver.py'):
            async with s.http.get(s.url + path) as missing:
                assert missing.status == 404, path
        async with s.http.get(s.url, headers={'Host': 'kotu.example'}) as other:
            assert other.status == 403
        with pytest.raises(WSServerHandshakeError) as refused:
            await s.http.ws_connect(f'{s.url}/ws', origin='https://kotu.example')
        assert refused.value.status == 403
