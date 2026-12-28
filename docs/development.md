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

没打包时，登录项、系统通知、“提醒事项”、iCloud、剪贴板和存 API Key 的地方一律换成假的（`main.js` 里的 `system`），AI 只许连 `127.0.0.1`，测试再按需要替换。加新的、会碰到真电脑或外面服务的功能时，也照这个办法来。

## 打包

```sh
bun run dist:mac
bun run dist:win              # 在 Mac 上就能打
```

成品在 `dist/`。`dist:mac` 会先跑 `native/build.sh` 编译 `build/sila-reminders`。Mac 包用的是临时签名，所以每次更新后，系统可能会要人重新允许使用“提醒事项”。

## 发新版

1. 改 `package.json` 里的 `version`，在 `CHANGELOG.md` 写上改了什么。
2. 跑完全部测试，两个平台都打包。
3. 在 GitHub 上建一个 Release，标签写成 `v4.0.0` 这样，不要勾“预发布”。
4. 四个安装包都传上去，文件名不要改。先存成草稿，传齐了再发布。

装着 3.9.0 或更新版本的人，一天之内会看到提醒。更新时靠 GitHub 给每个文件算好的 SHA-256 核对，对不上就不装。

## 代码在哪

| 位置 | 管什么 |
|---|---|
| `src/main/main.js` | 窗口、到点提醒、托盘和菜单、界面能调用的事 |
| `src/main/store.js` | 存取便签，每件一个 JSON 文件，先写临时文件再改名；每天的备份，分清人删的和弄丢的 |
| `src/main/phone.js` | 手机上该有哪几条，和手机对账 |
| `src/main/reminders.js`、`native/reminders.swift` | Mac：读写“提醒事项” |
| `src/main/icloud.js` | Windows：读写 iCloud 日历（CalDAV） |
| `src/main/update.js` | 每天去 GitHub 看有没有新版，下载后按 SHA-256 核对 |
| `src/main/ai.js` | AI：能连哪几家、怎么问、把回的话理成一件件 |
| `src/main/secret.js` | Mac：把 API Key 存进系统的钥匙串 |
| `src/shared/time.js` | 从中文里认时间、重复、时区换算 |
| `src/shared/text.js` | 挑出网址、拆开粘进来的一串 |
| `src/shared/pages.js` | 有哪几张纸，一件事算哪张的 |
| `src/shared/steps.js` | 一件事的几步 |
| `src/shared/agenda.js` | 哪天有什么事，一个月的格子 |
| `src/shared/count.js` | 统计：每天、每周办完几件 |
| `src/shared/zones.js` | 设置里能选的时区 |
| `src/renderer/sheet.*` | 桌面上那张纸 |
| `src/renderer/month.js` | 翻出来的日历 |
| `src/renderer/list.*` | “撕掉的”、统计和设置的那个窗口 |
| `src/renderer/count.js` | 统计那一页 |
| `src/renderer/ai.js`、`oops.js` | 设置里连 AI、写周报；AI 没帮上忙时说什么 |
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

重复的事存在 `repeat` 里：`kind` 是 `every`、`day`、`week`、`month` 或 `year`，`hour`、`min` 是一天里的头一次，后面几次放在 `more`；隔几天、隔几周的是 `gap`，从 `since` 数起；只在一天里某一段响的是 `span`。3.9 只认得头一次，和新版共用一个文件夹也不会出错。

改了 `time.js`，先在 `test/time.test.js` 里写上那句话该认成什么。认不出就当没写时间，不能报错：写的字比提醒要紧。

“提醒事项”存响铃时间时只记几点几分，不记时区，手机按自己的时区去响。所以 `reminders.js` 用环境变量 `TZ` 让 `sila-reminders` 在选定的时区里跑，存和读都按它算。换了时区，`phone.js` 会把手机上的全部重放一遍，重放之前读回来的时间不作数。iCloud 日历存的是准确时刻，没有这回事。

“像闹钟一样响”就是“提醒事项”里的“紧急”。苹果没有公开设它的接口，`reminders.swift` 用的是系统内部的 ReminderKit，macOS 更新后可能失效。失效时提醒照样放上去，只是变回普通通知，设置里会写明。因为用了这个，这个应用不能上 Mac App Store。想看当前系统支不支持：

```sh
echo '{"op":"status"}' | build/sila-reminders   # alarm 是 true 就支持
```

## 几张纸

每张纸也存成一个便签文件：`status` 是 `page`，`text` 是名字，还有 `paper`（颜色）和 `order`（先后）。跟着便签一起同步、备份，旧版本不认识这个 `status`，会当没看见。只有一张纸时什么都不存。

便签上的 `page` 写着它在哪张纸。没写的，或者那张纸已经不在了的，都算头一张的（`homeOf()`）。不要一张纸时，没办的挪到旁边那张，办完的撕下来。

## 小步骤

存在便签的 `steps` 里：`[{ id, text, done }]`，最多 300 步。重复的事轮到下一次时，全部变回没办。

## 统计

撕掉的满 30 天会删文件，删之前按“哪天、哪张纸”记下它编号的前八位，存在本机的 `tally` 里。几台电脑一起用时，还会写进共用文件夹的 `tally-….json`，各写各的，看的时候合在一起。几台电脑清了同一件，编号一样，只算一件。

## AI

都走“兼容 OpenAI”的 `/chat/completions`，加一家只要在 `ai.js` 的 `SERVICES` 里添一条。只有人点了才发，一次只问一件，回的话当普通文字处理。理成几件以后，原话用 `dropped: 'split'` 收在撕掉的里。时间不让 AI 定：它只把话分开，几点由 `time.js` 照原来的字认。

### 改给 AI 的要求

要求写在 `ai.js` 的 `TALK` 里，是对着真的 DeepSeek（deepseek-flash）一句句试出来的。改之前、改之后都跑一遍 `bun test/ask.mjs 3`：三十多段编的话，带标准答案，主要看时间有没有安错。它真的会去问、会花钱（一遍三四分），所以不在 `bun test` 里。试的时候碰到的：

- 光写规矩不够，小模型要看例子。没有例子时，“下周二出差，先订机票”会把下周二也安到订机票头上，出差那天才提醒订票。
- 不让它换算日子。“周五体检，前一天晚上……”它能改成周四，可“下周三的前一天”会写成“周二”，早一个星期。
- 理清单把随意度（`temperature`）调到 0.2；写周报让 DeepSeek 先想再写，不然分不清哪些是家里的事。Kimi 没有账号验证让不让调，所以没调；先想再写只在 DeepSeek 上试过。

Mac 上用系统的 `/usr/bin/security` 存 API Key，不用 Electron 的 `safeStorage`：安装包是临时签名，自己去存的话，每次更新后系统都会弹出来要登录密码。Windows 上用 `safeStorage`。

## 写到一半的时候

`sheet.js` 随时可能重画：别的电脑改了、到点了、AI 回话了。下面几条是为了不打断正在写、正在点的人，改这个文件时要守住：

- 鼠标左键按着时不重画，松开再补上，不然正按着的按钮会被换掉，那一下就白点了。只有撕下来的那一刻用 `paint(true)`。
- 正改着字的那一行不挪，挪别的行绕开它，不然光标会跑。
- 做别的事之前先叫一声 `ending?.('blur')`，把写到一半的收好。
- 写的时候那件事没了，写的字另记一件（`keepWords()`）。

撤销只倒回那一下。后来又改过字、勾过、加过步骤的，`main.js` 用 `gist()` 比得出来，都留着。

## 字的大小

整张纸用 CSS 的 `zoom` 放大（`sheet.js` 里的 `Z`）。`getBoundingClientRect()` 和鼠标给的是屏幕上的尺寸，`offsetHeight`、`transform`、`clip-path` 用的是纸上的尺寸，两边差 `Z` 倍，混着算就会错位。没有用 Electron 自带的缩放，因为它按网址共用，会把撕纸那层也放大。

## 备份和弄丢的

`store.js` 每 10 分钟看一次，把当天的备份补全，当天的只添不减。在撕啦里删掉的会记一笔，几台电脑一起用时，还会写进共用文件夹的 `erased-….json`，让别的电脑知道是人删的。几分钟里没了三件以上、又没有这一笔的，才在纸上说。

几台电脑共用文件夹时，同一件事谁的 `updatedAt` 新就整份用谁的。所以没改到的就别 `update()`，哪怕只是重新排号，也会盖掉别的电脑上刚改、还没传过来的字。要在中间插一件，用 `after()`。

## 素材

- 图标：改 `scripts/icon.html`，先跑 `node_modules/.bin/electron scripts/icon.mjs`，再跑 `python scripts/icons.py`（需要 Pillow）。
- 撕纸声：`python tools/sounds.py <放录音的文件夹>`（需要 numpy），录音编号写在文件开头。
