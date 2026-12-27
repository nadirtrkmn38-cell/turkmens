"""Hesap bilgisi ve robotların ağ adresleri: yalnızca bu bilgisayarda, kullanıcının klasöründe."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

from roborock.data import HomeData, NetworkInfo
from roborock.devices.cache import Cache, CacheData, DeviceCacheData

LOG = logging.getLogger(__name__)

FOLDER = Path.home() / '.supurge-pilotu'


class Store:
    def __init__(self, folder: Path = FOLDER) -> None:
        self.folder = folder
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        self._account = folder / 'hesap.json'
        self._known = folder / 'robotlar.json'

    def load(self) -> dict[str, Any]:
        """Kayıtlı hesap; yoksa boş sözlük."""
        return _read(self._account)

    def save(self, account: dict[str, Any]) -> None:
        _write(self._account, account)

    def clear(self) -> None:
        self._account.unlink(missing_ok=True)
        self._known.unlink(missing_ok=True)

    def cache(self) -> SavedCache:
        return SavedCache(self._known)


class SavedCache(Cache):
    """Kütüphanenin önbelleği. Robotlar ve ağ adresleri dosyaya da yazılır; internet yokken
    açılışta robot ev ağından bulunabilsin diye. (Kütüphanenin kendi FileCache sınıfı bağlı bir
    robotun verisini kaydedemiyor.)
    """

    def __init__(self, path: Path) -> None:
        self._path = path
        self._data = CacheData()
        saved = _read(path)
        try:
            if home := saved.get('home'):
                self._data.home_data = HomeData.from_dict(home)
            for robot, network in (saved.get('network') or {}).items():
                self._data.device_info[robot] = DeviceCacheData(network_info=NetworkInfo.from_dict(network))
        except Exception as err:  # başka sürümden kalma dosya: baştan başla
            LOG.warning('%s kullanılamadı: %s', path.name, err)
            self._data = CacheData()

    async def get(self) -> CacheData:
        return self._data

    async def set(self, value: CacheData) -> None:
        self._data = value

    def save(self) -> None:
        home = self._data.home_data
        network = {k: v.network_info.as_dict() for k, v in self._data.device_info.items() if v.network_info}
        try:
            _write(self._path, {'home': home.as_dict() if home else None, 'network': network})
        except OSError as err:
            LOG.warning('%s yazılamadı: %s', self._path.name, err)


def _read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text('utf-8'))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as err:
        LOG.warning('%s okunamadı: %s', path.name, err)
        return {}
    return data if isinstance(data, dict) else {}


def _write(path: Path, data: dict[str, Any]) -> None:
    """Yalnızca kullanıcının okuyabileceği biçimde, yarım dosya bırakmadan yazar."""
    draft = path.with_suffix('.yeni')
    with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False)
    draft.replace(path)
