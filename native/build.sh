#!/bin/sh
# 编译 build/sila-reminders（苹果芯片和英特尔都能用），打 Mac 包之前自动跑。需要 Xcode 命令行工具。
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d /tmp/sila-native.XXXXXX)
for a in arm64 x86_64; do
  swiftc -O -target $a-apple-macos13.0 native/reminders.swift -o "$T/$a" \
    -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/reminders.plist &
done
wait
lipo -create "$T/arm64" "$T/x86_64" -output build/sila-reminders
codesign --force --sign - build/sila-reminders
rm -r "$T"
