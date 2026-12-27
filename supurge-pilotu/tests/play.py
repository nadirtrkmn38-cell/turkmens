"""Programın tamamını robotsuz denemek için: sahte bulut ve sahte S8 ile sunucuyu açar.

python -m tests.play [port]

Giriş ekranına herhangi bir e-posta yazılabilir; kod 123456. Hesap bilgisi geçici klasördedir.
"""

from __future__ import annotations

import asyncio
import sys
import tempfile
from pathlib import Path

from aiohttp import web

from pilot.server import create_app
from pilot.store import Store

from .cloud import CODE, Cloud
from .fake_robot import FakeS8, S8Simulator


async def play(port: int, folder: Path, robot: FakeS8) -> None:
    with Cloud(S8Simulator(robot, latency=0.02)).installed():
        runner = web.AppRunner(create_app(Store(folder)), access_log=None, shutdown_timeout=1)
        await runner.setup()
        await web.TCPSite(runner, '127.0.0.1', port).start()
        print(f'http://127.0.0.1:{port}/  (kod: {CODE})', flush=True)
        try:
            await asyncio.Event().wait()
        finally:
            await runner.cleanup()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder:
        try:
            asyncio.run(play(int(sys.argv[1]) if len(sys.argv) > 1 else 8765, Path(folder), FakeS8()))
        except KeyboardInterrupt:
            pass
