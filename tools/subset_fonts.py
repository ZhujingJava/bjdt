#!/usr/bin/env python3
"""重新生成 fonts/ 里的字体子集。改过页面文字之后再跑一次，新出现的字才有字形。

用法：python3 tools/subset_fonts.py 源字体目录
源字体目录里要有（都是 SIL OFL 1.1）：
  ZhuqueFangsong-Regular.ttf   https://github.com/TrionesType/zhuque
  MonaSans-var.woff2           https://github.com/github/mona-sans （宽度、字重两个轴）
  NotoSansSC-400.ttf  NotoSansSC-500.ttf   https://fonts.google.com/noto/specimen/Noto+Sans+SC
依赖：pip install fonttools brotli
"""
import json, re, sys
from pathlib import Path
from fontTools import subset
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1])
CONDENSE = 0.80   # 长仿宋：横向压到 80%

html = (ROOT / 'index.html').read_text('utf-8')
app = (ROOT / 'js/app.js').read_text('utf-8')
raw = (ROOT / 'js/data.js').read_text('utf-8')
data = json.JSONDecoder().raw_decode(raw[raw.index('{', raw.index('window.METRO')):])[0]
names = ''.join(l['name'] + ''.join(s[0] for s in l['st']) + ''.join(s[0] + s[1] for s in l['secs']) for l in data['lines'] + [data['future']])
strip = lambda s: re.sub(r'<[^>]+>', '', s)
heads = ''.join(strip(m) for m in re.findall(r'<h[123][^>]*>.*?</h[123]>|<a class="brand".*?</a>|<span>\d+ 月 \d+ 日</span>|<p class="tk-p">.*?</p>', html, re.S))
latin = ''.join(chr(c) for c in range(0x20, 0x7F)) + '–—·−×°'

def cut(font, text, out, **opt):
    o = subset.Options(flavor='woff2', layout_features=opt.get('features', []), hinting=False, notdef_outline=True, name_IDs=['*'], drop_tables=['DSIG', 'vhea', 'vmtx', 'VORG', 'BASE'])
    s = subset.Subsetter(o); s.populate(text=text); s.subset(font); rename(font, opt['name']); font.flavor = 'woff2'; font.save(out); print(out.name, len(font.getGlyphOrder()), '字形', out.stat().st_size // 1024, 'KB')

def rename(font, name):
    for r in list(font['name'].names):
        if r.nameID in (1, 4, 16): r.string = name
        elif r.nameID == 6: r.string = name.replace(' ', '')
        elif r.nameID == 3: r.string = name + ' subset'

# 标题：朱雀仿宋，只留汉字和标点，压窄
f = TTFont(SRC / 'ZhuqueFangsong-Regular.ttf')
o = subset.Options(layout_features=[], hinting=False, notdef_outline=True, name_IDs=['*'], drop_tables=['DSIG', 'vhea', 'vmtx', 'BASE'])
s = subset.Subsetter(o); s.populate(text=''.join(c for c in set(heads + names + '北京地铁年轮公里站元角月日号线起') if ord(c) > 0x2000)); s.subset(f)
glyphs, table = f.getGlyphSet(), f['glyf']; new = {}
for g in f.getGlyphOrder():
    rec = DecomposingRecordingPen(glyphs); glyphs[g].draw(rec); pen = TTGlyphPen(None); rec.replay(TransformPen(pen, (CONDENSE, 0, 0, 1, 0, 0))); new[g] = pen.glyph()
for g, v in new.items(): table[g] = v; v.recalcBounds(table); a, _ = f['hmtx'][g]; f['hmtx'][g] = (round(a * CONDENSE), getattr(v, 'xMin', 0) or 0)
rename(f, 'Metro Ages Fangsong'); f.flavor = 'woff2'; f.save(ROOT / 'fonts/ma-fangsong.woff2'); print('ma-fangsong.woff2', len(new), '字形', (ROOT / 'fonts/ma-fangsong.woff2').stat().st_size // 1024, 'KB')

# 数字和拉丁字母：可变字体；另出一份细一点的定宽实例，专门配标题
cut(TTFont(SRC / 'MonaSans-var.woff2'), latin, ROOT / 'fonts/ma-num.woff2', name='Metro Ages Num', features=['kern'])
cut(instancer.instantiateVariableFont(TTFont(SRC / 'MonaSans-var.woff2'), {'wght': 300, 'wdth': 82}), latin, ROOT / 'fonts/ma-head-latin.woff2', name='Metro Ages Head', features=['kern'])

# 正文：思源黑体
body = ''.join(set(strip(html) + ''.join(re.findall(r'[^\x00-\x7f]+', html + app)) + names)) + latin
for w in (400, 500): cut(TTFont(SRC / f'NotoSansSC-{w}.ttf'), body, ROOT / f'fonts/ma-text-{w}.woff2', name='Metro Ages Text', features=['halt', 'chws', 'palt', 'kern'])
