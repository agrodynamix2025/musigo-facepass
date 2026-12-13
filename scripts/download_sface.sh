#!/usr/bin/env bash
# Descarcă SFace (37 MB) cu reluare reală: păstrează .part și continuă de unde a rămas.
M=$HOME/facepass/models; cd "$M" || exit 1
URLS=("https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"
      "https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx")
EXPECTED=38696353
for i in $(seq 1 40); do
  u=${URLS[$(( (i-1) % 2 ))]}
  echo "[$(date +%T)] incercarea $i, am $(stat -c %s sface.onnx.part 2>/dev/null || echo 0) B <- ${u%%/opencv_zoo*}..."
  curl -sSfL --http1.1 -C - --connect-timeout 20 --speed-limit 500 --speed-time 60 -o sface.onnx.part "$u"
  s=$(stat -c %s sface.onnx.part 2>/dev/null || echo 0)
  if [ "$s" -ge "$EXPECTED" ] && ! head -c 200 sface.onnx.part | grep -q git-lfs; then
    mv sface.onnx.part sface.onnx; echo "[$(date +%T)] OK sface.onnx $s B"; exit 0; fi
  sleep 10
done
echo "ESUAT"; exit 1
