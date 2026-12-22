#!/bin/bash
# usage: finish.sh raw.mp4 → u43-sealed-second.mp4 (60 fps, captions)
F=/Users/diego_carsten/Desktop/imper/Claude/noirstark/deploy/node_modules/ffmpeg-static/ffmpeg
IN=$1; OUT=u43-sealed-second.mp4
$F -y -i "$IN" -loop 1 -framerate 60 -t 10.1 -i cap1.png -loop 1 -framerate 60 -t 10.1 -i cap2.png -loop 1 -framerate 60 -t 10.1 -i cap3.png -filter_complex "\
[0:v]scale=1920:1080:flags=lanczos,minterpolate=fps=60:mi_mode=mci:mc_mode=aobmc:vsbmc=1[v0];\
[1:v]format=rgba,fade=t=in:st=0.6:d=0.8:alpha=1,fade=t=out:st=3.2:d=0.6:alpha=1[c1];\
[2:v]format=rgba,fade=t=in:st=4.0:d=0.8:alpha=1,fade=t=out:st=6.8:d=0.6:alpha=1[c2];\
[3:v]format=rgba,fade=t=in:st=7.4:d=0.8:alpha=1,fade=t=out:st=9.5:d=0.5:alpha=1[c3];\
[v0][c1]overlay=0:0:format=auto[v1];[v1][c2]overlay=0:0:format=auto[v2];[v2][c3]overlay=0:0:format=auto:shortest=1[v3]" \
-map "[v3]" -map "0:a?" -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 192k -map_metadata -1 "$OUT"
