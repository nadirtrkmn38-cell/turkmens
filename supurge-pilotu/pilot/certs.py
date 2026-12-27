"""Kök sertifikalar eksikse certifi'ninkilerin de kullanılmasını sağlar.

python.org'un Mac paketi sertifikaları ayrı bir adımla kurar; yeni bir Windows'ta da bazıları
eksik olabilir. aiohttp sertifikaları içe aktarılırken okuduğu için bu modül ondan önce yüklenir.
"""

import os
import ssl

import certifi

if ssl.get_default_verify_paths().cafile is None:
    os.environ.setdefault('SSL_CERT_FILE', certifi.where())
