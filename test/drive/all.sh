#!/bin/sh
# 全部测试：时间识别、存储同步这些，加二十二组真窗口操作。分两批跑，免得电脑忙不过来；量流畅度的那组最后单独跑，免得互相抢
cd "$(dirname "$0")/../.."
T=$(mktemp -d /tmp/sila-all.XXXXXX); bad=0
wave() {
  for g in "$@"; do (SILA_OUT="$T/shots-$g" test/drive/run.sh $g > "$T/$g" 2>&1) & eval "P_$(echo $g | tr - _)=$!"; done
  for g in "$@"; do eval "wait \$P_$(echo $g | tr - _)" || bad=1; echo "── $g"; grep -v sandbox_ext "$T/$g" | grep -E '✗|页面|没过|Error|at '; done
}
bun test > "$T/unit" 2>&1 & U=$!
wave tick tear edit remind repeat away phone phone-win zone update
wait $U || bad=1; echo "── 单元测试"; grep -vE '^\(pass\)' "$T/unit" | tail -${LINES_UNIT:-6}
wave paste size roll keep pages steps calendar count ai halfway tabs regret
echo "── smooth"; SILA_OUT="$T/shots-smooth" test/drive/run.sh smooth > "$T/smooth" 2>&1 || bad=1; grep -E '✗|页面|没过|Error|次:' "$T/smooth"
rm -rf "$T"; exit $bad
