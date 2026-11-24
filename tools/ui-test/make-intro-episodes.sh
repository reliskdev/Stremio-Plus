#!/bin/bash
# Synthetic episodes for `stremio-plus test intro`: ep7.mp4 / ep8.mp4 share a 50 s theme (at 40 s and 95 s),
# ep7ch.mkv is ep7 with chapters (Cold open / Opening / Part A). Usage: make-intro-episodes.sh <dir>,
# then: node tools/ui-test/range-server.js <dir> 7099
set -e
cd "$1"
F=/Applications/Stremio.app/Contents/MacOS/ffmpeg
M="aevalsrc='0.25*(sin(2*PI*t*(220*pow(2,floor(mod(t*2,8))/12)))+0.5*sin(4*PI*t*(220*pow(2,floor(mod(t*2,8))/12))))+0.15*sin(2*PI*t*(110+20*floor(mod(t,4))))':s=48000:d=50"
T="${M}[m];anoisesrc=c=pink:r=48000:a=0.25:seed=42:d=50,tremolo=f=2:d=0.8[d];[m][d]amix=inputs=2:normalize=0"
$F -v error -y -f lavfi -i "testsrc2=s=640x360:r=10:d=290" -filter_complex "anoisesrc=c=brown:r=48000:a=0.3:seed=1:d=40,lowpass=f=2500[a];${T}[t];anoisesrc=c=pink:r=48000:a=0.3:seed=2:d=200,lowpass=f=3000[b];[a][t][b]concat=n=3:v=0:a=1[out]" -map 0:v -map "[out]" -c:v libx264 -preset veryfast -g 20 -c:a aac -b:a 128k -movflags +faststart -shortest ep7.mp4
$F -v error -y -f lavfi -i "smptehdbars=s=640x360:r=10:d=345" -filter_complex "anoisesrc=c=pink:r=48000:a=0.3:seed=3:d=95,lowpass=f=2800[a];${T},volume=0.6[t];anoisesrc=c=brown:r=48000:a=0.3:seed=4:d=200,lowpass=f=2200[b];[a][t][b]concat=n=3:v=0:a=1[out]" -map 0:v -map "[out]" -c:v libx264 -preset veryfast -g 20 -c:a aac -b:a 128k -movflags +faststart -shortest ep8.mp4
printf ';FFMETADATA1
[CHAPTER]
TIMEBASE=1/1000
START=0
END=40000
title=Cold open
[CHAPTER]
TIMEBASE=1/1000
START=40000
END=90000
title=Opening
[CHAPTER]
TIMEBASE=1/1000
START=90000
END=290000
title=Part A
' > ch.txt
$F -v error -y -i ep7.mp4 -i ch.txt -map_metadata 1 -map_chapters 1 -c copy ep7ch.mkv && rm ch.txt
