#!/bin/sh
# 用法：test/drive/run.sh look   （每次都用全新的临时数据目录，不碰真便签）
cd "$(dirname "$0")/../.."
D=$(mktemp -d /tmp/sila-data.XXXXXX)
SILA_USER_DATA="$D" SILA_TEST="$PWD/test/drive/$1.mjs" SILA_OUT="${SILA_OUT:-/tmp/sila-shots}" ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron . $SILA_ARGS &
P=$!
( exec >/dev/null 2>&1; i=0; while [ $i -lt 55 ] && kill -0 $P; do sleep 1; i=$((i+1)); done; kill -9 $P ) &
wait $P; R=$?; rm -rf "$D"; exit $R
