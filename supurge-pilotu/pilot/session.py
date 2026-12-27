"""Roborock hesabı, robot seçimi ve sürücünün yaşam döngüsü.

Arayüz buradaki aşamayı izler:
  signed_out -> code_sent -> signing_in -> connecting -> (choose) -> ready
Bir şey ters giderse `failed`; "Yeniden dene" bağlanmayı baştan alır.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

import aiohttp
from roborock import exceptions as rex
from roborock.data import UserData
from roborock.devices.device_manager import DeviceManager, UserParams, create_device_manager
from roborock.web_api import RoborockApiClient

from .device import Device
from .driver import Driver, Emit, Trouble
from .store import SavedCache, Store

LOG = logging.getLogger(__name__)

CONNECT_WAIT = 25.0  # robot bu kadar sn içinde yanıt vermezse kullanıcıya söylenir

EXPIRED = 'Oturumun süresi dolmuş. Yeniden giriş yap.'
NO_NETWORK = 'Roborock sunucusuna ulaşılamadı. İnternet bağlantını kontrol edip yeniden dene.'
SILENT = (
    'Robot yanıt vermiyor. Açık, şarjlı ve Wi-Fi’a bağlı olduğundan emin ol; bağlanınca kendiliğinden devam edeceğiz.'
)

_MESSAGES: list[tuple[tuple[type[Exception], ...], str]] = [
    ((rex.RoborockInvalidEmail,), 'E-posta adresi hatalı görünüyor. Kontrol edip yeniden dene.'),
    (
        (rex.RoborockAccountDoesNotExist,),
        'Bu e-postayla bir Roborock hesabı bulunamadı. Roborock uygulamasında kullandığın adresi yaz.',
    ),
    (
        (rex.RoborockTooFrequentCodeRequests, rex.RoborockTooManyRequest, rex.RoborockRateLimit),
        'Kısa sürede çok fazla deneme oldu. Birkaç dakika bekleyip yeniden dene.',
    ),
    ((rex.RoborockInvalidCode,), 'Kod yanlış ya da süresi geçmiş. E-postadaki en son kodu yaz.'),
    (
        (rex.RoborockNoUserAgreement, rex.RoborockInvalidUserAgreement),
        'Önce telefonundaki Roborock uygulamasını açıp kullanım koşullarını onayla, sonra yeniden dene. '
        'Robotun Mi Home uygulamasındaysa Roborock uygulamasına taşıman gerekir.',
    ),
    ((rex.RoborockInvalidCredentials,), EXPIRED),
    ((rex.RoborockNoResponseFromBaseURL, rex.RoborockUrlException, TimeoutError, OSError), NO_NETWORK),
]


def explain(err: BaseException) -> str:
    """Kütüphanenin hatasını kullanıcının işine yarayacak bir cümleye çevirir."""
    for kinds, text in _MESSAGES:
        if isinstance(err, kinds):
            return text
    if isinstance(err.__cause__, (aiohttp.ClientError, TimeoutError, OSError)):
        return NO_NETWORK
    return 'Roborock sunucusu isteği kabul etmedi. Biraz sonra yeniden dene.'


class Session:
    def __init__(self, store: Store, emit: Emit) -> None:
        self.store = store
        self.emit = emit
        self.driver: Driver | None = None
        self.phase = 'signed_out'
        self._msg: str | None = None
        self._account = store.load()
        self._login: RoborockApiClient | None = None
        self._manager: DeviceManager | None = None
        self._cache: SavedCache | None = None
        self._robots: list[Device] = []
        self._robot: Device | None = None
        self._viewers = 0
        self._turn = asyncio.Lock()
        self._work: asyncio.Task[None] | None = None
        self._farewell: asyncio.Task[None] | None = None

    # ------------------------------------------------------------ arayüze görünen durum

    def describe(self) -> dict[str, Any]:
        info: dict[str, Any] = {'phase': self.phase, 'email': self._account.get('email')}
        if self.phase == 'choose':
            info['devices'] = [
                {'id': r.id, 'name': r.name, 'product': r.product, 'online': r.online} for r in self._robots
            ]
        if self._robot:
            info['device'] = {'id': self._robot.id, 'name': self._robot.name}
            info['robots'] = len(self._robots)
        if self._msg:
            info['msg'] = self._msg
        return info

    def _enter(self, phase: str, msg: str | None = None) -> None:
        LOG.info('Oturum: %s%s', phase, f' ({msg})' if msg else '')
        self.phase, self._msg = phase, msg
        self.emit('session', **self.describe())

    @property
    def viewers(self) -> int:
        return self._viewers

    @viewers.setter
    def viewers(self, count: int) -> None:
        self._viewers = count
        if self.driver:
            self.driver.viewers = count

    # ------------------------------------------------------------ arayüzün istekleri

    async def start(self) -> None:
        if self._account.get('user_data'):
            await self._begin(self._connect())

    async def close(self) -> None:
        async with self._turn:
            await self._cancel_work()
            await self._disconnect()

    async def request_code(self, email: str) -> None:
        if '@' not in email:
            raise Trouble('E-posta adresi hatalı görünüyor. Kontrol edip yeniden dene.')
        async with self._turn:
            login = RoborockApiClient(username=email)
            try:
                async with asyncio.timeout(30):
                    await login.request_code_v4()
            except (rex.RoborockException, TimeoutError, OSError) as err:
                LOG.warning('Kod istenemedi: %s', type(err).__name__)
                raise Trouble(explain(err)) from err
            self._login = login
            self._account = {'email': email}
            self._enter('code_sent')

    async def sign_in(self, code: str) -> None:
        async with self._turn:
            if self._login is None:
                self._enter('signed_out')
                raise Trouble('Önce e-postanı yazıp yeni bir kod iste.')
            self._enter('signing_in')
            try:
                async with asyncio.timeout(40):
                    user = await self._login.code_login_v4(code)
                    base_url = await self._login.base_url
            except (rex.RoborockException, TimeoutError, OSError) as err:
                LOG.warning('Giriş olmadı: %s', type(err).__name__)
                self._enter('code_sent')
                raise Trouble(explain(err)) from err
            self._login = None
            self._account = {'email': self._account['email'], 'user_data': user.as_dict(), 'base_url': base_url}
            self.store.clear()
            self.store.save(self._account)
        await self._begin(self._connect())

    async def sign_out(self, msg: str | None = None) -> None:
        async with self._turn:
            await self._cancel_work()
            await self._disconnect()
            self.store.clear()
            self._account = {}
            self._login = None
            self._enter('signed_out', msg)

    async def retry(self) -> None:
        if self._account.get('user_data'):
            await self._begin(self._connect())

    async def select(self, robot_id: str) -> None:
        robot = next((r for r in self._robots if r.id == robot_id), None)
        if robot is None:
            raise Trouble('Bu robot artık listede yok.')
        self._account['device'] = robot.id
        self.store.save(self._account)
        await self._begin(self._open(robot))

    async def switch(self) -> None:
        """Hesaptan çıkmadan robot listesine döner."""
        async with self._turn:
            await self._cancel_work()
            await self._close_driver()
            self._robot = None
            self._enter('choose')

    # ------------------------------------------------------------ bağlanma

    async def _begin(self, work: Coroutine[Any, Any, None]) -> None:
        """Süren bağlanma işini bırakıp yenisini arka planda başlatır."""
        async with self._turn:
            await self._cancel_work()
            self._work = asyncio.create_task(self._guard(work))

    async def _cancel_work(self) -> None:
        if self._work:
            self._work.cancel()
            await asyncio.gather(self._work, return_exceptions=True)
            self._work = None

    async def _guard(self, work: Coroutine[Any, Any, None]) -> None:
        try:
            await work
        except Exception:
            LOG.exception('Bağlanırken beklenmeyen hata')
            self._enter('failed', 'Beklenmeyen bir sorun oldu. Yeniden dene.')

    async def _connect(self) -> None:
        """Hesaptaki robotları bulur; hangisi olduğu belliyse doğrudan ona bağlanır."""
        await self._disconnect()
        self._enter('connecting')
        params = UserParams(
            username=self._account['email'],
            user_data=UserData.from_dict(self._account['user_data']),
            base_url=self._account.get('base_url'),
        )
        self._cache = self.store.cache()
        try:
            async with asyncio.timeout(60):
                self._manager = await create_device_manager(
                    params,
                    cache=self._cache,
                    mqtt_session_unauthorized_hook=self._expired,
                    prefer_cache=False,  # yeni eklenen robot da görünsün; internet yoksa önbelleğe düşer
                )
                found = await self._manager.get_devices()
        except rex.RoborockInvalidCredentials:
            self._expired()
            return
        except (rex.RoborockException, TimeoutError, OSError) as err:
            LOG.warning('Robot listesi alınamadı: %s', err)
            self._enter('failed', explain(err))
            return
        self._robots = [Device(raw) for raw in found if Device.usable(raw)]
        self._cache.save()
        chosen = next((r for r in self._robots if r.id == self._account.get('device')), None)
        if chosen is None and len(self._robots) == 1:
            chosen = self._robots[0]
        if chosen is None:
            self._enter('choose')
        else:
            await self._open(chosen)

    async def _open(self, robot: Device) -> None:
        """Robotla bağlantı kurulunca sürücüyü başlatır."""
        await self._close_driver()
        self._robot = robot
        self._enter('connecting')
        try:
            async with asyncio.timeout(CONNECT_WAIT):
                await robot.ready()
        except TimeoutError:
            self._enter('failed', SILENT)
            await robot.ready()
        if self._cache:
            self._cache.save()  # robotun ağ adresi artık biliniyor
        self.driver = Driver(robot, self._from_driver)
        self.driver.viewers = self._viewers
        await self.driver.start()
        self._enter('ready')

    def _from_driver(self, kind: str, **data: Any) -> None:
        if kind == 'nomap':
            if self.phase == 'ready':
                self._enter('failed', data['msg'])
            return
        if kind == 'map' and self.phase == 'failed':
            self._enter('ready')
        self.emit(kind, **data)

    def _expired(self) -> None:
        """Roborock sunucusu oturumu kabul etmedi. Robot ev ağından sürülebiliyorsa dokunma."""
        if self.driver and self.driver.has_map and self.driver.device.local:
            LOG.warning('Roborock oturumu kapanmış, ev ağından sürmeye devam ediliyor')
            return
        if self.phase != 'signed_out':
            self._farewell = asyncio.get_running_loop().create_task(self.sign_out(EXPIRED))

    async def _close_driver(self) -> None:
        driver, self.driver = self.driver, None
        if driver:
            await driver.close()

    async def _disconnect(self) -> None:
        await self._close_driver()
        self._robot = None
        self._robots = []
        manager, self._manager = self._manager, None
        if manager:
            try:
                async with asyncio.timeout(5):
                    await manager.close()
            except (rex.RoborockException, TimeoutError, OSError) as err:
                LOG.info('Bağlantı kapanırken: %s', type(err).__name__)
