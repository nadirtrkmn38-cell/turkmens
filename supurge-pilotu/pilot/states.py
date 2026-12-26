"""Robotun sayısal durum ve hata kodlarının arayüzdeki karşılıkları."""

from __future__ import annotations

# Robot uzaktan kumandadayken bildirdiği durumlar.
REMOTE = frozenset({4, 7})

_KEYS = {
    'idle': (0, 2, 3),
    'remote': tuple(REMOTE),
    'cleaning': (5, 11, 17, 18, 29, 30, 32, 6301, 6302, 6303, 6304, 6305, 6306, 6307, 6308, 6309),
    'returning': (6, 15, 26, 6310),
    'goto': (16,),
    'charging': (8,),
    'charged': (100,),
    'paused': (10,),
    'error': (9, 12),
    'offline': (101,),
}
_BY_CODE = {code: key for key, codes in _KEYS.items() for code in codes}

# Robotun kendi kendine hareket ettiği durumlar.
SELF_MOVING = frozenset({'cleaning', 'returning', 'goto'})
DOCKED = frozenset({'charging', 'charged'})

NAMES = {
    'cleaning': 'temizlik yapıyor',
    'returning': 'istasyona dönüyor',
    'goto': 'bir hedefe gidiyor',
    'busy': 'başka bir işle meşgul',
}


def state_key(code: int | None) -> str:
    """Bilinmeyen kodlar 'busy' sayılır: robot bir şey yapıyordur (paspas yıkama, güncelleme...)."""
    if code is None:
        return 'offline'
    return _BY_CODE.get(code, 'busy')


_ERRORS = {
    1: 'Lazer kulesi dönmüyor ya da önü kapalı. Üstteki kuleyi kontrol et.',
    2: 'Ön tampon sıkışmış. Hafifçe vurup serbest bırak.',
    3: 'Tekerlekler havada. Robotu düz zemine koy.',
    4: 'Düşme sensörü hata veriyor. Alttaki sensörleri sil ve robotu basamaktan uzaklaştır.',
    5: 'Ana fırça sıkışmış. Fırçayı temizle.',
    6: 'Yan fırça sıkışmış. Fırçayı temizle.',
    7: 'Tekerlek sıkışmış. Tekerlekleri kontrol et.',
    8: 'Robot sıkışmış. Etrafındaki engelleri kaldır.',
    9: 'Toz haznesi takılı değil.',
    10: 'Filtre ıslak ya da tıkalı.',
    11: 'Güçlü bir mıknatıs algılandı. Robotu başka yere al.',
    12: 'Pil çok düşük. Robotu şarj et.',
    13: 'Şarj olmuyor. Şarj temas noktalarını sil.',
    14: 'Pil hatası.',
    15: 'Duvar sensörü kirli. Sensörü sil.',
    16: 'Robot eğik duruyor. Düz zemine koy.',
    17: 'Yan fırça çalışmıyor.',
    18: 'Fan çalışmıyor.',
    19: 'İstasyonun fişi takılı değil.',
    21: 'Üst tampon basılı kalmış.',
    22: 'İstasyonun sinyal camı kirli. Camı sil.',
    23: 'Robot istasyona dönemedi.',
    24: 'Robot yasak bölgede. Bölgenin dışına taşı.',
    26: 'Duvar sensörü hata veriyor.',
    27: 'Paspasın titreşim modülü sıkışmış.',
    28: 'Robot halıda takıldı. Zemine taşı.',
    29: 'Filtre tıkalı.',
    30: 'Robot sanal duvarın üstünde. Başka yere taşı.',
    31: 'Robot halıyı geçemiyor.',
    32: 'Robotun içinde bir hata oluştu. Robotu kapatıp aç.',
    51: 'Robot fazla ısındı ya da üşüdü. Biraz bekle.',
}


def error_text(state: int | None, error: int | None) -> str | None:
    """Robot hata durumundaysa kullanıcıya gösterilecek cümle."""
    if state == 9:
        return _ERRORS[13]
    if state != 12:
        return None
    if not error:
        return 'Robot hata verdi. Ayrıntısı Roborock uygulamasında görünür.'
    return _ERRORS.get(error, f'Robot hata verdi (kod {error}). Ayrıntısı Roborock uygulamasında görünür.')
