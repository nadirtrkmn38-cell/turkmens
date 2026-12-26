"""Süpürge Pilotu'nu başlatır. İlk açılışta gereken paketleri kendi klasörüne kurar.

Çift tıklanan baslat.bat ve baslat.command bu dosyayı çalıştırır. Bilgisayardaki Python'a
dokunulmaz: her şey ~/.supurge-pilotu/ortam klasöründedir, silinirse yeniden kurulur.
"""

import hashlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV = Path.home() / '.supurge-pilotu' / 'ortam'
PYTHON = ENV / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
DONE = ENV / 'kurulu.txt'


def stamp():
    """Kurulu paketlerin hâlâ geçerli olup olmadığını söyleyen iz: paket listesi ve Python'un kendisi."""
    packages = (ROOT / 'requirements.txt').read_bytes()
    return hashlib.sha256(packages + sys.version.encode() + sys.base_prefix.encode()).hexdigest()


def installed():
    return PYTHON.exists() and DONE.exists() and DONE.read_text() == stamp()


def install():
    print('\n  İlk açılış: gereken paketler kuruluyor. Bir iki dakika sürebilir.\n', flush=True)
    ENV.parent.mkdir(mode=0o700, exist_ok=True)
    subprocess.run([sys.executable, '-m', 'venv', '--clear', ENV], check=True)
    # Yalnızca hazır paketler: derleyici isteyen bir kurulum bu bilgisayarda zaten bitmez.
    pip = [PYTHON, '-m', 'pip', 'install', '--disable-pip-version-check', '--only-binary', ':all:']
    subprocess.run([*pip, '-r', ROOT / 'requirements.txt'], check=True)
    DONE.write_text(stamp())


def main():
    if sys.version_info < (3, 11):  # noqa: UP036 (elle, eski bir Python'la da açılabilir)
        sys.exit('Python 3.11 ya da daha yenisi gerekiyor. Bu sürüm: ' + sys.version.split()[0])
    if not installed():
        try:
            install()
        except (OSError, subprocess.CalledProcessError) as err:
            sys.exit(f'\n  Kurulum tamamlanamadı: {err}\n  İnternet bağlantını kontrol edip yeniden dene.')
    try:
        return subprocess.call([PYTHON, '-m', 'pilot', *sys.argv[1:]], cwd=ROOT)
    except KeyboardInterrupt:
        return 0


if __name__ == '__main__':
    sys.exit(main())
