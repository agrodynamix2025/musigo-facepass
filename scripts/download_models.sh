#!/usr/bin/env bash
# Descarcă modelele oficiale OpenCV Zoo (YuNet + SFace) în ~/facepass/models, cu reluare.
set -u
M=$HOME/facepass/models; mkdir -p "$M"; cd "$M"
get() {  # get <fisier_destinatie> <url>...
  local out=$1; shift
  for u in "$@"; do
    echo "[$(date +%T)] $out <- $u"
    if curl -fL --retry 3 --retry-delay 5 -C - --connect-timeout 20 -m 7200 -o "$out.part" "$u"; then
      if head -c 200 "$out.part" | grep -q "git-lfs"; then echo "  pointer LFS, nu modelul"; rm -f "$out.part"; continue; fi
      mv "$out.part" "$out"; echo "  OK $(stat -c %s "$out") bytes"; return 0
    fi
    rm -f "$out.part"
  done
  echo "  ESUAT: $out"; return 1
}
Z=https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models
H=https://huggingface.co/opencv
get yunet_2023mar.onnx "$Z/face_detection_yunet/face_detection_yunet_2023mar.onnx" "$H/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx"
# 2022mar (compatibil OpenCV 4.6): căutăm un commit care încă îl conține
C=$(curl -s -m 30 "https://api.github.com/repos/opencv/opencv_zoo/commits?path=models/face_detection_yunet/face_detection_yunet_2022mar.onnx&per_page=1" | grep -m1 '"sha"' | cut -d'"' -f4)
echo "commit 2022mar: ${C:-negasit}"
[ -n "$C" ] && get yunet_2022mar.onnx "https://media.githubusercontent.com/media/opencv/opencv_zoo/$C/models/face_detection_yunet/face_detection_yunet_2022mar.onnx"
get sface.onnx "$Z/face_recognition_sface/face_recognition_sface_2021dec.onnx" "$H/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx"
ls -l "$M"; echo "[$(date +%T)] GATA"
