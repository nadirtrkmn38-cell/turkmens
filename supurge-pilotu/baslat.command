#!/bin/bash
# Süpürge Pilotu'nu başlatır (Mac ve Linux). Uygun Python'u bulup baslat.py'yi çalıştırır.
cd "$(dirname "$0")" || exit 1

for v in 3.14 3.13 3.12 3.11 3.15; do
  for p in "python$v" "/usr/local/bin/python$v" "/opt/homebrew/bin/python$v" \
    "/Library/Frameworks/Python.framework/Versions/$v/bin/python$v"; do
    if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import ensurepip, venv' 2>/dev/null; then
      exec "$p" baslat.py "$@"
    fi
  done
done

echo
echo "  Python 3.11 ya da daha yenisi gerekiyor."
echo "  https://www.python.org/downloads/ adresinden kurup bu dosyayı yeniden aç."
echo
open 'https://www.python.org/downloads/' 2>/dev/null
read -r -p '  Kapatmak için Enter tuşuna bas. '
