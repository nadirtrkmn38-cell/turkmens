"""Programı başlatır: yerel sunucuyu açar ve oyunu bir pencerede gösterir.

python -m pilot
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import webbrowser
from collections.abc import Iterable
from logging.handlers import RotatingFileHandler
from pathlib import Path

from . import certs  # noqa: F401  (aiohttp'den önce yüklenmeli)

# isort: split
from aiohttp import web

from . import __version__
from .server import create_app
from .store import FOLDER, Store

LOG = logging.getLogger('pilot')
PORTS = range(8765, 8775)


def browsers() -> list[Path]:
    """Sekmesiz pencere açabilen tarayıcıların olası yerleri."""
    if sys.platform == 'win32':
        roots = [os.environ.get(k) for k in ('ProgramFiles(x86)', 'ProgramFiles', 'LocalAppData')]
        apps = [r'Microsoft\Edge\Application\msedge.exe', r'Google\Chrome\Application\chrome.exe']
        return [Path(root) / app for app in apps for root in roots if root]
    if sys.platform == 'darwin':
        apps = ['Google Chrome', 'Microsoft Edge']
        return [Path(f'/Applications/{app}.app/Contents/MacOS/{app}') for app in apps]
    found = [shutil.which(name) for name in ('google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge')]
    return [Path(path) for path in found if path]


def show(url: str) -> None:
    """Oyunu uygulama gibi ayrı bir pencerede, olmazsa varsayılan tarayıcıda açar."""
    for browser in browsers():
        if browser.is_file():
            try:
                subprocess.Popen(
                    [browser, f'--app={url}', '--window-size=1280,860'],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError as err:
                LOG.info('%s açılamadı: %s', browser, err)
    webbrowser.open(url)


def already_running(port: int) -> bool:
    """Bu portta yanıt veren, programın daha önce açılmış bir kopyası mı?"""
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # vekil sunucu ayarı varsa atla
    try:
        with direct.open(f'http://127.0.0.1:{port}/', timeout=2) as page:
            return 'Süpürge Pilotu' in page.read(4000).decode('utf-8', 'ignore')
    except (OSError, urllib.error.URLError, ValueError):
        return False


async def serve(store: Store, port: int | None, window: bool) -> None:
    ports = [port] if port else PORTS
    for candidate in ports:
        if await asyncio.to_thread(already_running, candidate):
            print('Program zaten açık, pencere yeniden gösteriliyor.')
            if window:
                show(f'http://127.0.0.1:{candidate}/')
            return

    runner = web.AppRunner(create_app(store), access_log=None, shutdown_timeout=3)
    await runner.setup()
    try:
        url = await listen(runner, ports)
        print(f'\n  Süpürge Pilotu açıldı: {url}\n')
        print('  Bu pencere açık kaldığı sürece çalışır; kapatmak için pencereyi kapat.\n', flush=True)
        if window:
            show(url)
        while True:  # noqa: ASYNC110 -- Windows'ta Ctrl+C ancak döngü uyanınca işlenir
            await asyncio.sleep(0.5)
    finally:
        await runner.cleanup()


async def listen(runner: web.AppRunner, ports: Iterable[int]) -> str:
    """Boş olan ilk portta dinlemeye başlar."""
    for port in ports:
        try:
            await web.TCPSite(runner, '127.0.0.1', port).start()
            return f'http://127.0.0.1:{port}/'
        except OSError as err:
            LOG.info('%d numaralı port kullanılamadı: %s', port, err)
    raise SystemExit('Boş port bulunamadı. Bilgisayarı yeniden başlatıp dene.')


def setup_logging(folder: Path, verbose: bool) -> None:
    handler = RotatingFileHandler(folder / 'gunluk.txt', maxBytes=500_000, backupCount=1, encoding='utf-8')
    handler.setFormatter(logging.Formatter('%(asctime)s %(levelname)s %(name)s: %(message)s'))
    root = logging.getLogger()
    root.addHandler(handler)
    if verbose:
        root.addHandler(logging.StreamHandler())
    root.setLevel(logging.WARNING)  # kütüphanenin ayrıntılı kayıtlarında e-posta ve anahtar geçebilir
    LOG.setLevel(logging.INFO)


def main() -> None:
    parser = argparse.ArgumentParser(prog='pilot', description='Roborock süpürgeyi 3D evden sür.')
    parser.add_argument('--port', type=int, help='kullanılacak port (yoksa 8765 ve sonrası denenir)')
    parser.add_argument('--klasor', type=Path, default=FOLDER, help='hesap ve günlük dosyalarının yeri')
    parser.add_argument('--penceresiz', action='store_true', help='tarayıcı penceresini açma')
    parser.add_argument('--ayrinti', action='store_true', help='günlüğü ekrana da yaz')
    parser.add_argument('--version', action='version', version=__version__)
    args = parser.parse_args()

    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors='replace')  # Türkçe harfi olmayan bir konsolda yazı yüzünden çökme
    store = Store(args.klasor)
    setup_logging(store.folder, args.ayrinti)
    LOG.info('Süpürge Pilotu %s, Python %s, %s', __version__, sys.version.split()[0], sys.platform)
    # Windows'un varsayılan döngüsü kütüphanenin MQTT bağlantısını çalıştıramaz.
    loop = asyncio.SelectorEventLoop if sys.platform == 'win32' else None
    try:
        with asyncio.Runner(loop_factory=loop) as runner:
            runner.run(serve(store, args.port, not args.penceresiz))
    except KeyboardInterrupt:
        print('Kapatıldı.')


if __name__ == '__main__':
    main()
