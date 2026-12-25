// 用法：electron scripts/icon.mjs → 生成 build/icon.png 和托盘图标的底图
import { app, BrowserWindow, protocol, net } from 'electron';
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
protocol.registerSchemesAsPrivileged([{ scheme: 'art', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  protocol.handle('art', (r) => net.fetch(pathToFileURL(path.join(process.cwd(), decodeURIComponent(new URL(r.url).pathname))).toString()));
  const w = new BrowserWindow({ width: 1024, height: 1024, useContentSize: true, show: false, frame: false, transparent: true, enableLargerThanScreen: true, webPreferences: { offscreen: true } });
  await w.loadURL('art://x/scripts/icon.html');
  for (let i = 0; i < 100 && w.getTitle() !== 'ok'; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 200));
  const img = await w.webContents.capturePage();
  fs.writeFileSync('build/icon.png', img.toPNG()); console.log(img.getSize());
  app.exit(0);
});
