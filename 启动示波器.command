#!/bin/zsh
cd -- "${0:A:h}" || exit 1
if curl -fsS --max-time 2 http://127.0.0.1:8790/api/catalog >/dev/null 2>&1; then
  exec open http://127.0.0.1:8790/
fi
exec python3 tools/serve.py --open
