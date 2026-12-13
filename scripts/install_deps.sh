#!/usr/bin/env bash
# Instalează dependențele FacePass în ~/facepass/venv, reîncercând (rețea instabilă).
export UV_HTTP_TIMEOUT=180 UV_CONCURRENT_DOWNLOADS=2
for i in $(seq 1 30); do
  echo "[$(date +%T)] incercarea $i"
  if ~/.local/bin/uv pip install --python ~/facepass/venv/bin/python -r ~/facepass/requirements.txt; then echo "[$(date +%T)] GATA"; exit 0; fi
  sleep 30
done
echo "ESUAT dupa 30 de incercari"; exit 1
