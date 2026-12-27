"""Tarayıcıdaki oyunla robot arasındaki yerel sunucu.

Yalnızca bu bilgisayardan (127.0.0.1) erişilir. Tarayıcıda açık başka bir site robota komut
gönderemesin diye her isteğin adresi, WebSocket'te ayrıca hangi sayfadan geldiği denetlenir.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
from collections.abc import Awaitable
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

from .driver import Trouble
from .session import Session
from .store import Store

LOG = logging.getLogger(__name__)

WEB = Path(__file__).resolve().parent.parent / 'web'

# Windows'ta uzantı türleri kayıt defterinden okunur ve bazen yanlıştır; modüller o zaman açılmaz.
TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.txt': 'text/plain',
}
LOGIN = {'code', 'login', 'logout', 'retry', 'select', 'switch'}


class Client:
    """Açık bir oyun penceresi. Mesajlar sırayla, ayrı bir görevden yollanır."""

    def __init__(self, ws: web.WebSocketResponse) -> None:
        self.ws = ws
        self.queue: asyncio.Queue[str] = asyncio.Queue()
        self.gone = False

    def send(self, kind: str, **data: Any) -> None:
        self.post(encode(kind, data))

    def post(self, text: str) -> None:
        if not self.gone:
            self.queue.put_nowait(text)

    async def pump(self) -> None:
        while True:
            await self.ws.send_str(await self.queue.get())


def encode(kind: str, data: dict[str, Any]) -> str:
    return json.dumps({'t': kind, **data}, ensure_ascii=False, separators=(',', ':'))


class Hub:
    """Pencereleri robota bağlar. Direksiyon aynı anda tek pencerededir."""

    def __init__(self, store: Store) -> None:
        self.clients: set[Client] = set()
        self.pilot: Client | None = None
        self.session = Session(store, self.publish)
        self._jobs: set[asyncio.Task[None]] = set()

    def publish(self, kind: str, **data: Any) -> None:
        if kind == 'armed':
            for client in self.clients:
                client.send('armed', on=data['on'] and client is self.pilot)
            if not data['on']:
                self.pilot = None
            return
        text = encode(kind, data)
        for client in self.clients:
            client.post(text)

    def join(self, client: Client) -> None:
        self.clients.add(client)
        self.session.viewers = len(self.clients)
        client.send('session', **self.session.describe())
        if self.session.driver:
            self.session.driver.recap(client.send)
        client.send('armed', on=False)

    async def leave(self, client: Client) -> None:
        """Pencere kapandı: direksiyon ondaysa robot durur ve direksiyon bırakılır."""
        client.gone = True
        self.clients.discard(client)
        self.session.viewers = len(self.clients)
        if self.pilot is client:
            self.pilot = None
            if driver := self.session.driver:
                await driver.halt()
                await driver.release()

    def handle(self, client: Client, message: dict[str, Any]) -> None:
        kind = message.get('t')
        driver = self.session.driver
        if kind == 'drive':
            if driver and client is self.pilot:
                driver.drive(number(message.get('v')), number(message.get('w')))
            return
        if kind in LOGIN:
            work, reply = self._login(str(kind), message), 'problem'
        elif driver is None:
            client.send('error', msg='Robot bağlı değil.')
            return
        else:
            work, reply = self._steer(client, str(kind), message), 'error'
        job = asyncio.create_task(self._run(client, work, reply))
        self._jobs.add(job)
        job.add_done_callback(self._jobs.discard)

    async def _run(self, client: Client, work: Awaitable[None], reply: str) -> None:
        try:
            await work
        except Trouble as err:
            client.send(reply, msg=str(err))
        except Exception:
            LOG.exception('İstek işlenemedi')
            client.send(reply, msg='Beklenmeyen bir sorun oldu. Ayrıntısı günlük dosyasında.')

    async def _login(self, kind: str, message: dict[str, Any]) -> None:
        session = self.session
        if kind == 'code':
            await session.request_code(str(message.get('email', '')).strip())
        elif kind == 'login':
            await session.sign_in(str(message.get('code', '')).strip())
        elif kind == 'logout':
            await session.sign_out()
        elif kind == 'retry':
            await session.retry()
        elif kind == 'select':
            await session.select(str(message.get('id', '')))
        else:
            await session.switch()

    async def _steer(self, client: Client, kind: str, message: dict[str, Any]) -> None:
        driver = self.session.driver
        if driver is None:
            return
        if kind == 'arm':
            if message.get('on'):
                await self._take(client, bool(message.get('force')))
            elif client is self.pilot:
                await driver.release()
        elif kind == 'stop':
            await driver.halt()
        elif kind == 'goto':
            x, y = number(message.get('x')), number(message.get('y'))
            if math.isfinite(x) and math.isfinite(y):
                await driver.goto(round(x), round(y))
        elif kind == 'dock':
            await driver.dock()
        elif kind == 'find':
            await driver.find()
        else:
            LOG.warning('Bilinmeyen istek: %r', kind)

    async def _take(self, client: Client, force: bool) -> None:
        driver = self.session.driver
        assert driver is not None
        before, self.pilot = self.pilot, client
        if before and before is not client:
            await driver.halt()
            before.send('armed', on=False)
            before.send('notice', msg='Direksiyon başka bir pencereye geçti.')
        try:
            await driver.take(force)
        except Trouble:
            if self.pilot is client:
                self.pilot = None
            raise
        if client.gone:
            await driver.release()

    async def close(self) -> None:
        await self.session.close()
        for client in list(self.clients):
            await client.ws.close()


def number(value: Any) -> float:
    """Sayı değilse NaN; sürücü NaN hızları yok sayar."""
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else math.nan


HUB: web.AppKey[Hub] = web.AppKey('hub', Hub)


@web.middleware
async def guard(request: web.Request, handler: Any) -> web.StreamResponse:
    """Adres 127.0.0.1 ya da localhost değilse reddeder (DNS ile kandırılan tarayıcıya karşı)."""
    host = request.host
    if host.rsplit(':', 1)[0] not in ('127.0.0.1', 'localhost'):
        raise web.HTTPForbidden(text='Bu adres yalnızca bu bilgisayardan açılır.')
    origin = request.headers.get('Origin')
    if origin and origin != f'http://{host}':
        raise web.HTTPForbidden(text='Başka bir siteden gelen istek.')
    response = await handler(request)
    if not response.prepared:
        response.headers['Cache-Control'] = 'no-cache'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Content-Security-Policy'] = (
            f"default-src 'self'; connect-src 'self' ws://{host}; img-src 'self' data: blob:; frame-ancestors 'none'"
        )
    return response


async def file(request: web.Request) -> web.Response:
    name = request.match_info['name'] or 'index.html'
    path = (WEB / name).resolve()
    kind = TYPES.get(path.suffix)
    if kind is None or not path.is_relative_to(WEB) or not path.is_file():
        raise web.HTTPNotFound()
    body = path.read_bytes()
    if name == 'index.html':
        # Sayfa tek başına yalnızca örnek evi gösterir; giriş pencereleri burada eklenir.
        sheets = (WEB / 'connect.html').read_bytes()
        body = body.replace(b'data-bridge="none"', b'data-bridge="local"', 1)
        body = body.replace('<!-- bağlantı pencereleri -->'.encode(), sheets, 1)
    charset = 'utf-8' if kind.startswith('text/') else None
    return web.Response(body=body, content_type=kind, charset=charset)


async def socket(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(heartbeat=10, max_msg_size=64 * 1024)
    await ws.prepare(request)
    hub = request.app[HUB]
    client = Client(ws)
    hub.join(client)
    pump = asyncio.create_task(client.pump())
    try:
        async for frame in ws:
            if frame.type is not WSMsgType.TEXT:
                continue
            try:
                message = json.loads(frame.data)
            except ValueError:
                continue
            if isinstance(message, dict):
                hub.handle(client, message)
    finally:
        pump.cancel()
        await asyncio.shield(hub.leave(client))
    return ws


def create_app(store: Store) -> web.Application:
    app = web.Application(middlewares=[guard])
    app[HUB] = Hub(store)
    app.router.add_get('/ws', socket)
    app.router.add_get('/{name:.*}', file)

    async def begin(app: web.Application) -> None:
        await app[HUB].session.start()

    async def end(app: web.Application) -> None:
        await app[HUB].close()

    app.on_startup.append(begin)
    app.on_shutdown.append(end)
    return app
