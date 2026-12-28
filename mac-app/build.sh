#!/bin/bash
# 사용법: ./build.sh  → build/Cashbook.app 생성 후 ~/Applications 에 설치
set -euo pipefail
cd "$(dirname "$0")"
APP=build/Cashbook.app
rm -rf build && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# 아이콘: PWA 512 아이콘 → .icns
ICONSET=build/AppIcon.iconset; mkdir -p "$ICONSET"
SRC=../public/icon-512.png
for s in 16 32 128 256 512; do
  sips -z $s $s "$SRC" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$SRC" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

swiftc -O -o "$APP/Contents/MacOS/Cashbook" main.swift -framework Cocoa -framework WebKit
cp Info.plist "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" >/dev/null 2>&1 || true   # 로컬 실행용 ad-hoc 서명

mkdir -p ~/Applications && rm -rf ~/Applications/Cashbook.app && cp -R "$APP" ~/Applications/
echo "설치 완료: ~/Applications/Cashbook.app"
