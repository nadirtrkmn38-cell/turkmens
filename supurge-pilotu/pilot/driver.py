"""Robotu süren kısım: direksiyona geçme, komut akışı, durdurma, konum ve harita takibi.

Güvenlik üç katmanlıdır:
  1. Arayüz sustuğunda (`DEADMAN`) buradan robota "dur" gider.
  2. Her hareket komutu yalnızca kısa bir süre geçerlidir (`_hold`); bağlantı kopar ya da
     bu program çökerse robot kendiliğinden durur.
  3. Gecikmiş bir hareket komutu sonradan yeniden gönderilmez (`MOVE_TIMEOUT`): kütüphane
     yanıtsız komutu 10 sn sonra internet üzerinden bir daha yollar, bunu beklemeyiz.

Kullanılan komutlar (Roborock V1 protokolü):
  app_rc_start  uzaktan kumanda kipini açar, robot 4 ya da 7 durumuna geçer
  app_rc_move   {omega: rad/sn (+ sola), velocity: m/sn, duration: ms, seqnum: artan sayı}
  app_rc_end    kipten çıkar
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from collections.abc import Awaitable, Callable
from typing import Any

from roborock.data.v1.dynamic_map import DynamicMapDiffResponse, DynamicMapResult, dynamic_map_diff_params
from roborock.exceptions import RoborockException, RoborockUnsupportedFeature

from .device import Device, Status
from .mapdata import MapData, MapError, Pose, parse_map, robot_pose_from_blocks
from .states import DOCKED, NAMES, REMOTE, SELF_MOVING, error_text, state_key

LOG = logging.getLogger(__name__)

MAX_SPEED = 0.3  # m/sn, robotun kabul ettiği üst sınır
MAX_TURN = 1.8  # rad/sn

DEADMAN = 0.4  # arayüzden bu kadar sn haber gelmezse dur
MOVE_TIMEOUT = 1.5
MAX_IN_FLIGHT = 4
STOP_REPEATS = 3  # "dur" komutu kaybolmasın diye birkaç kez yollanır
KEEP_ALIVE = 5.0  # direksiyondayken robot kipten çıkmasın diye boş komut aralığı
IDLE_RELEASE = 300.0  # bu kadar sürülmezse direksiyon bırakılır

NO_MAP = 'Robotta kayıtlı harita yok. Önce Roborock uygulamasından evin haritasını çıkar, sonra yeniden dene.'
MAP_LOST = (
    'Robottan harita alınamadı. Harita internet üzerinden gelir; bilgisayarın da robotun da internete bağlı olmalı.'
)

Emit = Callable[..., None]


class Trouble(Exception):
    """Kullanıcıya olduğu gibi gösterilecek sorun."""


class Driver:
    """Bir robotu sürer. `emit(tür, **veri)` ile bildirdikleri:

    status, armed, pose, map, error, notice, found ve hiç harita alınamıyorsa nomap.
    """

    def __init__(self, device: Device, emit: Emit, clock: Callable[[], float] = time.monotonic) -> None:
        self.device = device
        self.emit = emit
        self.clock = clock
        self.status = Status()
        self.reachable = True
        self.armed = False
        self.viewers = 0
        self.rtt: float | None = None

        self._want = (0.0, 0.0)
        self._want_at = -1e9
        self._drove_at = -1e9  # robota son hareket komutunun gittiği an
        self._sent_at = -1e9
        self._moved_at = -1e9  # robotun kımıldıyor olabileceği son an
        self._stops_left = 0
        self._seq = 0
        self._remote_seen = False  # robot bu kipte 4/7 durumunu hiç bildirdi mi
        self._reopened_at = -1e9
        self._misses = 0

        self._map: MapData | None = None
        self._map_at = -1e9
        self._map_failures = 0
        self._pose: Pose | None = None
        self._pose_at = -1e9
        self._rooms: dict[int, str] = {}
        self._diff_ok = True  # küçük konum sorgusu bu robotta çalışıyor mu
        self._diff_misses = 0

        self._closed = False
        self._mode = asyncio.Lock()  # kip değiştiren komutlar sırayla işlenir
        self._drive_wake = asyncio.Event()
        self._status_wake = asyncio.Event()
        self._pose_wake = asyncio.Event()
        self._moves: set[asyncio.Future[None]] = set()
        self._tasks: list[asyncio.Task[None]] = []
        self._unsubscribe: Callable[[], None] | None = None

    # ------------------------------------------------------------ yaşam döngüsü

    async def start(self) -> None:
        self._unsubscribe = self.device.on_status(self._pushed)
        self._tasks = [
            asyncio.create_task(self._forever(loop)) for loop in (self._drive_loop, self._status_loop, self._pose_loop)
        ]

    async def close(self) -> None:
        self._closed = True
        if self._unsubscribe:
            self._unsubscribe()
        if self.armed:
            try:
                async with asyncio.timeout(3):
                    await self.release()
            except TimeoutError:
                LOG.warning('Kapanırken direksiyon bırakılamadı')
        for task in [*self._tasks, *self._moves]:
            task.cancel()
        await asyncio.gather(*self._tasks, *self._moves, return_exceptions=True)

    async def _forever(self, loop: Callable[[], Awaitable[None]]) -> None:
        """Döngüyü çalıştırır; beklenmeyen bir hata sürüşü bitirmesin diye yeniden başlatır."""
        while True:
            try:
                await loop()
            except Exception:
                LOG.exception('%s durdu, yeniden başlıyor', loop.__name__)
                await asyncio.sleep(1)

    def recap(self, send: Emit) -> None:
        """Yeni bağlanan ekrana bilinen her şeyi verir."""
        if self._map:
            send('map', map=self._map_data())
        send('status', **self._status_data())
        if self._pose:
            send('pose', **self._pose.as_dict(), age=round((self.clock() - self._pose_at) * 1000))

    @property
    def has_map(self) -> bool:
        return self._map is not None

    # ------------------------------------------------------------ durum

    @property
    def key(self) -> str:
        return state_key(self.status.state) if self.reachable else 'offline'

    def _status_data(self) -> dict[str, Any]:
        key = self.key
        return {
            'state': key,
            'battery': self.status.battery,
            'error': error_text(self.status.state, self.status.error) if key == 'error' else None,
            'link': 'local' if self.device.local else 'cloud',
            'rtt': round(self.rtt * 1000) if self.rtt is not None else None,
        }

    def _pushed(self) -> None:
        """Robot durumunu kendiliğinden bildirdi (Roborock sunucusu üzerinden gelir)."""
        self._absorb(self.device.status)

    def _absorb(self, status: Status) -> None:
        before = self.key
        self.status = status
        self.reachable = True
        if status.state in REMOTE:
            self._remote_seen = True
        if before in SELF_MOVING or self.key in SELF_MOVING:
            self._moved_at = self.clock()
        if self.key != before:
            LOG.info('Robot durumu: %s -> %s (kod %s, hata %s)', before, self.key, status.state, status.error)
            self._pose_wake.set()
        self.emit('status', **self._status_data())

    async def _refresh(self, limit: float = 6) -> None:
        began = self.clock()
        async with asyncio.timeout(limit):
            status = await self.device.refresh()
        self._absorb(status)
        if not self._moves:  # sürüş komutlarıyla sıraya girmişse ölçüm yanıltır
            self._note_rtt(self.clock() - began)

    def _note_rtt(self, seconds: float) -> None:
        self.rtt = seconds if self.rtt is None else self.rtt * 0.8 + seconds * 0.2

    async def _status_loop(self) -> None:
        failures = 0
        while True:
            try:
                # Ev ağı yanıtsız kalırsa kütüphane 10 sn sonra interneti dener; ikinci bakışta ona vakit tanı.
                await self._refresh(6 if not failures else 21)
                failures = 0
            except (RoborockException, TimeoutError) as err:
                failures += 1
                LOG.info('Durum alınamadı (%d): %s', failures, _why(err))
                if failures >= 2 and self.reachable:
                    self.reachable = False
                    self.emit('status', **self._status_data())
            if self.armed and self.key == 'error':
                await self.release()
            busy = self.armed or self.key in SELF_MOVING
            await _wait(self._status_wake, 2.0 if busy else 8.0 if self.viewers else 60.0)

    async def _until(self, accept: Callable[[str], bool], seconds: float) -> bool:
        """Robotun durumu istenen hale gelene kadar bekler."""
        deadline = self.clock() + seconds
        while True:
            try:
                await self._refresh()
            except (RoborockException, TimeoutError):
                pass
            else:
                if accept(self.key):
                    return True
            if self.clock() >= deadline:
                return False
            await asyncio.sleep(0.35)

    # ------------------------------------------------------------ komutlar

    async def _command(self, method: str, params: Any = None, tries: int = 1) -> None:
        """Komutu yollar. Robot "şu an olmaz" derse biraz bekleyip yeniden dener."""
        for attempt in range(1, tries + 1):
            LOG.info('Komut: %s %s', method, params or '')
            try:
                async with asyncio.timeout(8):
                    await self.device.send(method, params)
                return
            except RoborockUnsupportedFeature as err:
                raise Trouble('Bu robot bu komutu desteklemiyor.') from err
            except (RoborockException, TimeoutError) as err:
                LOG.info('%s olmadı: %s', method, _why(err))
                if attempt == tries:
                    raise Trouble('Robot komutu kabul etmedi. Birkaç saniye sonra yeniden dene.') from err
                await asyncio.sleep(0.8)

    async def take(self, force: bool = False) -> None:
        """Direksiyona geçer. Robot bir iş yapıyorsa `force` olmadan reddeder."""
        async with self._mode:
            if self.armed:
                self.emit('armed', on=True)
                return
            try:
                await self._refresh()
            except (RoborockException, TimeoutError) as err:
                raise Trouble('Robota ulaşılamıyor. Açık ve ağa bağlı olduğundan emin ol.') from err
            key = self.key
            if key == 'error':
                raise Trouble(error_text(self.status.state, self.status.error) or 'Robot hata durumunda.')
            if key in SELF_MOVING or key == 'busy':
                if not force:
                    raise Trouble(f'Robot şu an {NAMES[key]}.')
                await self._command('app_stop', tries=3)
                if not await self._until(lambda k: k not in SELF_MOVING and k != 'busy', 8):
                    raise Trouble('Robot elindeki işi bırakmadı. Roborock uygulamasından durdurup yeniden dene.')
            try:
                await self._command('app_rc_start', tries=3)
            except Trouble:
                if key != 'paused':
                    raise
                await self._command('app_stop', tries=2)  # yarım kalan temizlik kumandayı engelliyor olabilir
                await self._command('app_rc_start', tries=3)
            self._seq = 0
            self._remote_seen = False
            if not await self._until(lambda k: k == 'remote', 8):
                # Bazı sürümler bu durumu bildirmeyebilir; komut kabul edildiği için devam edilir.
                LOG.warning('Robot kumanda kipini bildirmedi (durum %s), yine de deneniyor', self.status.state)
            if self._closed:
                raise Trouble('Robotla bağlantı kapandı.')
            self._want = (0.0, 0.0)
            self._stops_left = 0
            self._misses = 0
            self._drove_at = self._moved_at = self._reopened_at = self.clock()
            self.armed = True
            self.emit('armed', on=True)
            self._wake()

    async def release(self) -> None:
        """Direksiyonu bırakır; robot olduğu yerde kalır."""
        async with self._mode:
            await self._leave_remote()

    async def _leave_remote(self) -> None:
        if not self.armed:
            return
        self.armed = False
        self._want = (0.0, 0.0)
        self.emit('armed', on=False)
        await self._move(0.0, 0.0)
        try:
            await self._command('app_rc_end', tries=2)
        except Trouble as err:
            LOG.warning('Kumanda kipi kapatılamadı: %s', err)
        self._wake()

    def drive(self, v: float, w: float) -> None:
        """Arayüzün istediği hız: v m/sn (artı ileri), w rad/sn (artı sola)."""
        if not self.armed or not (math.isfinite(v) and math.isfinite(w)):
            return
        self._want = (_clip(v, MAX_SPEED), _clip(w, MAX_TURN))
        self._want_at = self.clock()
        self._drive_wake.set()

    async def halt(self) -> None:
        """DUR: sürüşü keser. Robot kendi başına gidiyorsa onu da durdurur."""
        self._want = (0.0, 0.0)
        if self.armed:
            for move in self._moves:
                move.cancel()  # yolda takılmış bir hareket komutu durmadan sonra varmasın
            self._stops_left = STOP_REPEATS
            self._drive_wake.set()
        elif self.key in SELF_MOVING:
            await self._command('app_pause' if self.key == 'cleaning' else 'app_stop', tries=3)
            self._wake()

    async def goto(self, x: int, y: int) -> None:
        """Robot kendi yolunu bulup verilen noktaya (mm) gider."""
        async with self._mode:
            await self._leave_remote()
            if self.key in SELF_MOVING or self.key == 'paused':
                await self._command('app_stop', tries=2)
            await self._command('app_goto_target', [x, y], tries=4)
            going = await self._until(lambda k: k == 'goto', 6)
            self._wake()
            near = self._pose and math.hypot(self._pose.x - x, self._pose.y - y) < 600
            if not going and not near:
                raise Trouble('Robot hedefe doğru yola çıkmadı. Başka bir nokta dene.')

    async def dock(self) -> None:
        async with self._mode:
            await self._leave_remote()
            if self.key in DOCKED:
                self.emit('notice', msg='Robot zaten istasyonda.')
                return
            await self._command('app_charge', tries=5)
            if not await self._until(lambda k: k == 'returning' or k in DOCKED, 6):
                raise Trouble('Robot istasyona dönmeye başlamadı. Yeniden dene.')
            self._wake()

    async def find(self) -> None:
        await self._command('find_me', tries=2)
        self.emit('found')

    def _wake(self) -> None:
        self._drive_wake.set()
        self._status_wake.set()
        self._pose_wake.set()

    # ------------------------------------------------------------ sürüş döngüsü

    @property
    def _gap(self) -> float:
        """İki hareket komutu arasındaki süre (sn)."""
        return 0.12 if self.device.local else 0.25

    @property
    def _hold(self) -> int:
        """Bir hareket komutunun geçerli olduğu süre (ms). İnternet üzerinden gecikme dalgalanır."""
        return 550 if self.device.local else 1000

    async def _drive_loop(self) -> None:
        while True:
            await _wait(self._drive_wake, self._drive_step(self.clock()))

    def _drive_step(self, now: float) -> float | None:
        """Gerekiyorsa bir komut yollar; bir sonraki bakışa kadar beklenecek süreyi verir."""
        if not self.armed:
            self._stops_left = 0
            return None
        v, w = self._want
        if now - self._want_at > DEADMAN:
            v = w = 0.0
        since = now - self._sent_at
        if v or w:
            if since < self._gap:
                return self._gap - since
            if self._remote_seen and self.key != 'remote' and now - self._reopened_at > 2.5:
                # Robot kipten kendiliğinden çıkmış (tuşuna basılmış olabilir): yeniden aç.
                self._reopened_at = now
                self._spawn(self._reopen())
                return self._gap
            if len(self._moves) < MAX_IN_FLIGHT:
                self._spawn(self._move(v, w))
                self._drove_at = self._moved_at = now
            else:
                self._sent_at = now  # yanıtlar gecikiyor, kuyruğu şişirme
            self._stops_left = STOP_REPEATS
            return self._gap
        if self._stops_left:
            if self._stops_left < STOP_REPEATS and since < self._gap:
                return self._gap - since
            self._stops_left -= 1
            self._spawn(self._move(0.0, 0.0))
            return self._gap
        if now - self._drove_at > IDLE_RELEASE:
            self._drove_at = now
            self._spawn(self._idle_release())
            return 1.0
        if since >= KEEP_ALIVE:
            self._spawn(self._move(0.0, 0.0))
            return KEEP_ALIVE
        return KEEP_ALIVE - since

    def _spawn(self, work: Awaitable[None]) -> None:
        self._sent_at = self.clock()
        task = asyncio.ensure_future(work)
        self._moves.add(task)
        task.add_done_callback(self._moves.discard)

    async def _move(self, v: float, w: float) -> None:
        self._seq += 1
        params = [{'omega': round(w, 2), 'velocity': round(v, 2), 'seqnum': self._seq, 'duration': self._hold}]
        began = self.clock()
        try:
            async with asyncio.timeout(MOVE_TIMEOUT):
                await self.device.send('app_rc_move', params)
        except (RoborockException, TimeoutError) as err:
            self._misses += 1
            LOG.info('Hareket komutu yanıtsız (%d): %s', self._misses, _why(err))
            if self._misses == 6 and self.armed:
                self.emit('error', msg='Robot komutlara yanıt vermiyor. Bağlantıyı kontrol et.')
                self._status_wake.set()
        else:
            self._misses = 0
            self._note_rtt(self.clock() - began)

    async def _reopen(self) -> None:
        LOG.info('Kumanda kipi kapanmış, yeniden açılıyor')
        try:
            async with asyncio.timeout(4):
                await self.device.send('app_rc_start')
            self._seq = 0
        except (RoborockException, TimeoutError) as err:
            LOG.info('Yeniden açılamadı: %s', _why(err))
        self._status_wake.set()

    async def _idle_release(self) -> None:
        await self.release()
        self.emit('notice', msg='Beş dakikadır sürmediğin için direksiyon bırakıldı.')

    # ------------------------------------------------------------ konum ve harita

    async def _pose_loop(self) -> None:
        await self._load_rooms()
        while True:
            await _wait(self._pose_wake, await self._pose_step())

    async def _pose_step(self) -> float:
        """Konumu ya da haritayı yeniler; bir sonraki bakışa kadar beklenecek süreyi verir."""
        began = self.clock()
        if self._map is None:
            await self._full_map()
            return 3.0 if self._map is None else 0.1
        if not self.viewers:
            return 30.0
        # Durduktan sonra da birkaç kez bakılır ki ekranda son yeri kalsın.
        moving = self.key in SELF_MOVING or began - self._moved_at < 3
        stale = began - self._map_at
        if moving and self._can_diff and stale < 20 and await self._quick_pose():
            return max(0.05, (0.35 if self.device.local else 0.8) - (self.clock() - began))
        if moving or stale > 30:
            await self._full_map()
        if moving:
            return max(0.2, 1.6 - (self.clock() - began))
        return 1.0 if self.armed else 5.0

    async def _load_rooms(self) -> None:
        for _ in range(3):
            try:
                async with asyncio.timeout(15):
                    self._rooms = await self.device.room_names()
                return
            except (RoborockException, TimeoutError, ValueError) as err:
                LOG.info('Oda adları alınamadı: %s', _why(err))
                await asyncio.sleep(1)

    async def _full_map(self) -> None:
        began = self.clock()
        try:
            async with asyncio.timeout(15):
                raw = await self.device.fetch_map()
            data = parse_map(raw)
        except (RoborockException, TimeoutError, MapError) as err:
            LOG.info('Harita alınamadı: %s', _why(err))
            self._map_failures += 1
            if self._map is None and self._map_failures >= 3:
                self.emit('nomap', msg=NO_MAP if isinstance(err, MapError) else MAP_LOST)
            return
        before, self._map, self._map_at = self._map, data, self.clock()
        if before is None or _plan(before) != _plan(data):
            self.emit('map', map=self._map_data())
        if data.robot:
            # Robot haritayı isteği aldığı anda hazırlar; kalan süre indirmedir.
            self._show_pose(data.robot, began + 0.15)

    @property
    def _can_diff(self) -> bool:
        return self._diff_ok and self._map is not None and self._map.nonce is not None

    async def _quick_pose(self) -> bool:
        """Yalnızca konumu sorar. Desteklenmiyorsa bir daha denenmez, tam haritaya dönülür."""
        assert self._map is not None and self._map.nonce is not None
        began = self.clock()
        try:
            params = dynamic_map_diff_params(self._map.nonce, int(time.time() * 1000))
            async with asyncio.timeout(3):
                answer = await self.device.send('get_dynamic_map_diff', params)
            diff = DynamicMapDiffResponse.from_dict(answer) if isinstance(answer, dict) else None
            blocks = diff.decoded_robot_data if diff else None
        except RoborockUnsupportedFeature:
            LOG.info('Robot küçük konum sorgusunu desteklemiyor, tam harita kullanılacak')
            self._diff_ok = False
            return False
        except (RoborockException, TimeoutError, ValueError) as err:
            LOG.info('Küçük konum sorgusu olmadı: %s', _why(err))
            return self._diff_failed()
        if diff and diff.result in (DynamicMapResult.nonce_mismatch, DynamicMapResult.full_map_required):
            return False  # harita değişmiş: tam harita alınır, yöntem çalışmaya devam eder
        pose = robot_pose_from_blocks(blocks) if blocks else None
        if pose is None:
            return self._diff_failed()
        self._diff_misses = 0
        self._show_pose(pose, (began + self.clock()) / 2)
        return True

    def _diff_failed(self) -> bool:
        self._diff_misses += 1
        if self._diff_misses >= 4:
            LOG.info('Küçük konum sorgusu bırakıldı, tam harita kullanılacak')
            self._diff_ok = False
        return False

    def _map_data(self) -> dict[str, Any]:
        assert self._map is not None
        names = {number: self._rooms[number] for number in self._map.room_ids if number in self._rooms}
        return {**self._map.as_dict(), 'rooms': names}

    def _show_pose(self, pose: Pose, measured_at: float) -> None:
        now = self.clock()
        self._pose, self._pose_at = pose, min(now, measured_at)
        self.emit('pose', **pose.as_dict(), age=round((now - self._pose_at) * 1000))


def _plan(data: MapData) -> dict[str, Any]:
    """Haritanın robotun yeri dışında kalan, çizimi etkileyen kısmı."""
    return {**data.as_dict(), 'robot': None}


def _clip(value: float, limit: float) -> float:
    return min(limit, max(-limit, value))


def _why(err: BaseException) -> str:
    return str(err) or type(err).__name__


async def _wait(event: asyncio.Event, seconds: float | None) -> None:
    """Olay gelene ya da süre dolana kadar bekler."""
    try:
        # Alt sınır, yuvarlama yüzünden sıfıra inen beklemelerin döngüyü boşa çevirmesini önler.
        # asyncio.wait_for kullanılmaz: Python 3.11'de aynı anda gelen iptali yutar, kapanış takılır.
        async with asyncio.timeout(None if seconds is None else max(0.005, seconds)):
            await event.wait()
    except TimeoutError:
        pass
    event.clear()
