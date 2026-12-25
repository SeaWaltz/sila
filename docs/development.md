# 开发说明

Electron 写的，纯 JavaScript，没有打包工具和界面框架。需要 [Bun](https://bun.sh)；打 Mac 包还要 Xcode 命令行工具。

```sh
bun install
bun node_modules/electron/install.js   # 下载 Electron 本体
bun run start
```

## 测试

```sh
bun test                      # 只跑不开窗口的
bun run test                  # 全部，只能在 Mac 上跑
test/drive/run.sh tear        # 只跑一组真窗口测试
```

真窗口测试会短暂弹出窗口，用模拟的鼠标键盘操作。每次都用全新的临时数据目录，不碰自己写的便签。

没打包时，登录项、系统通知、“提醒事项”和 iCloud 一律换成假的（`main.js` 里的 `system`），测试再按需要替换。加新的、会碰到真电脑或外面服务的功能时，也照这个办法来。

## 打包

```sh
bun run dist:mac
bun run dist:win              # 在 Mac 上就能打
```

成品在 `dist/`。`dist:mac` 会先跑 `native/build.sh` 编译 `build/sila-reminders`。Mac 包用的是临时签名，所以每次更新后，系统可能会要人重新允许使用“提醒事项”。

## 发新版

1. 改 `package.json` 里的 `version`，在 `CHANGELOG.md` 写上改了什么。
2. 跑完全部测试，两个平台都打包。
3. 在 GitHub 上建一个 Release，标签写成 `v3.9.2` 这样，不要勾“预发布”。
4. 四个安装包都传上去，文件名不要改。先存成草稿，传齐了再发布。

装着 3.9.0 或更新版本的人，一天之内会看到提醒。更新时靠 GitHub 给每个文件算好的 SHA-256 核对，对不上就不装。

## 代码在哪

| 位置 | 管什么 |
|---|---|
| `src/main/main.js` | 窗口、到点提醒、托盘和菜单、界面能调用的事 |
| `src/main/store.js` | 存取便签，每件一个 JSON 文件，先写临时文件再改名 |
| `src/main/phone.js` | 手机上该有哪几条，和手机对账 |
| `src/main/reminders.js`、`native/reminders.swift` | Mac：读写“提醒事项” |
| `src/main/icloud.js` | Windows：读写 iCloud 日历（CalDAV） |
| `src/main/update.js` | 每天去 GitHub 看有没有新版，下载后按 SHA-256 核对 |
| `src/shared/time.js` | 从中文里认时间、重复、时区换算 |
| `src/shared/zones.js` | 设置里能选的时区 |
| `src/renderer/sheet.*` | 桌面上那张纸 |
| `src/renderer/list.*` | “撕掉的”和设置 |
| `src/renderer/paper.js` | 纸怎么弯、怎么裂 |
| `src/renderer/stage.*` | 盖住整块屏幕的透明窗口，用 WebGL2 把撕纸画出来 |
| `src/renderer/sound.js` | 撕纸、打勾和到点的声音 |

## 撕一次是怎么回事

1. 按下去时，把办完的那半截拍成一张图，交给透明窗口。
2. 纸按固定的 240 Hz 模拟，不能拉长，绷紧了才沿虚线裂开。裂口跟着手走。
3. 裂到底才算撕掉；半路松手，纸会合回去。
4. 声音按裂口跑得多快现拼：慢了一粒一粒响，快了连成一片。

## 时间怎么算

`time.js` 里的“钟面”是一个 `Date`，用 `getUTC…` 读出选定时区里的年月日时分。真正的时刻只在 `at()` 和 `fromField()` 里换算，别处不用管时差和夏令时。不要在别的文件里直接用 `getHours()` 这类方法，它们只认电脑自己的时区。

“提醒事项”存响铃时间时只记几点几分，不记时区，手机按自己的时区去响。所以 `reminders.js` 用环境变量 `TZ` 让 `sila-reminders` 在选定的时区里跑，存和读都按它算。换了时区，`phone.js` 会把手机上的全部重放一遍，重放之前读回来的时间不作数。iCloud 日历存的是准确时刻，没有这回事。

“像闹钟一样响”就是“提醒事项”里的“紧急”。苹果没有公开设它的接口，`reminders.swift` 用的是系统内部的 ReminderKit，macOS 更新后可能失效。失效时提醒照样放上去，只是变回普通通知，设置里会写明。因为用了这个，这个应用不能上 Mac App Store。想看当前系统支不支持：

```sh
echo '{"op":"status"}' | build/sila-reminders   # alarm 是 true 就支持
```

## 素材

- 图标：改 `scripts/icon.html`，先跑 `node_modules/.bin/electron scripts/icon.mjs`，再跑 `python scripts/icons.py`（需要 Pillow）。
- 撕纸声：`python tools/sounds.py <放录音的文件夹>`（需要 numpy），录音编号写在文件开头。
