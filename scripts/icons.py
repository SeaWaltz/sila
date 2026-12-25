# 从 build/icon.png 生成各平台图标。需要 Pillow。
from PIL import Image, ImageDraw
im = Image.open('build/icon.png').convert('RGBA')
im.save('build/icon.ico', sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
im.crop(im.getbbox()).resize((256, 256), Image.LANCZOS).save('src/assets/tray.ico', sizes=[(s, s) for s in (16, 20, 24, 32, 48)])
# Mac 菜单栏：单色，系统自己按深浅色着色
S = 16
for scale, name in ((1, 'trayTemplate.png'), (2, 'trayTemplate@2x.png')):
    n = 18 * scale * S; u = scale * S
    a = Image.new('L', (n, n), 0); d = ImageDraw.Draw(a)
    d.polygon([(3*u, 1.5*u), (14*u, 1.5*u), (14*u, 5.6*u), (3*u, 6.4*u)], fill=255)
    d.polygon([(4.6*u, 8*u), (17*u, 6*u), (17.4*u, 9*u), (5*u, 11*u)], fill=255)
    d.polygon([(3*u, 12.4*u), (14*u, 11.4*u), (14*u, 16.2*u), (12*u, 15.4*u), (10*u, 16.5*u), (8*u, 15.5*u), (6*u, 16.5*u), (3*u, 15.7*u)], fill=255)
    a = a.resize((18*scale, 18*scale), Image.LANCZOS)
    o = Image.new('RGBA', a.size, (0, 0, 0, 0)); o.putalpha(a); o.save(f'src/assets/{name}')
