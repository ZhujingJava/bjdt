#!/usr/bin/env node
/* 把网站逐帧渲染成视频。用法见 --help 或 README。
 *
 * 做法：接管页面的时钟，让它每次只走一帧，截图后交给 ffmpeg。
 * 机器慢只会多等一会儿，不会掉帧，也不影响画质。
 */
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELP = `用法：node render_video.mjs [选项]

  --test            只渲染 1 秒，看效果，并估算全片要多久
  --portrait        竖屏 9:16，不加就是横屏 16:9
  --full            保留每个节点的正文，停留更久；不加只留年份、标题和数字
  --quality 4k      清晰度：4k（默认）、1080、draft（快速预览）
  --fps 60          帧率
  --speed 1         节奏，1.3 就是快三成
  --music 文件      配乐，结尾自动淡出
  --from 秒 --to 秒  只渲染其中一段
  --still 秒,秒      只导出这几个时刻的图片，可以做封面
  --out 文件        输出位置，默认放在 video/ 里
  --chrome 路径     不用系统里的 Chrome，指定另一个浏览器
  --software        没有显卡也硬跑，很慢`;

const die = (msg) => {
  console.error('\n' + msg);
  process.exit(1);
};
let opt;
try {
  opt = parseArgs({
    options: {
      test: { type: 'boolean' },
      portrait: { type: 'boolean' },
      full: { type: 'boolean' },
      quality: { type: 'string', default: '4k' },
      fps: { type: 'string', default: '60' },
      speed: { type: 'string', default: '1' },
      music: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      still: { type: 'string' },
      out: { type: 'string' },
      chrome: { type: 'string' },
      software: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  }).values;
} catch (e) {
  die(e.message + '\n\n' + HELP);
}
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}

const num = (k, min, max) => {
  if (opt[k] === undefined) return undefined;
  const v = Number(opt[k]);
  if (!(v >= min && v <= max)) die(`--${k} 要填 ${min} 到 ${max} 之间的数字，现在是“${opt[k]}”。`);
  return v;
};
// 窗口按 CSS 像素算，乘上倍率就是成片尺寸；窗口小一些，字在画面里就大一些
const VIEW = opt.portrait ? { width: 540, height: 960 } : { width: 1280, height: 720 },
  quality = opt.quality.toLowerCase(),
  scale = new Map(Object.entries(opt.portrait ? { '4k': 4, 1080: 2, draft: 1 } : { '4k': 3, 1080: 1.5, draft: 1 })).get(quality);
if (!scale) die('--quality 只能是 4k、1080 或 draft。');
const fps = num('fps', 10, 120),
  speed = num('speed', 0.25, 4),
  W = VIEW.width * scale,
  H = VIEW.height * scale;

/* ---------- 在网页里运行 ---------- */
const CSS = `
  .skip, #rail, #menu, .cta, .ex-l, .ex-z, .ex-b .play button, #yr, #chips { display: none !important; }
  .cover { visibility: hidden; }
  .hero-b a { text-decoration: none !important; }
  .explore { height: 100vh !important; }
  .ex-b { all: unset; position: absolute !important; left: var(--pad); bottom: 7vh; }
  #ex-y { font-size: 6.4rem; }
  #ex-k { font-size: 1.2rem; }
  .next-in { background: none !important; backdrop-filter: none !important; }
  @media (min-width: 900px) { #odo { right: var(--pad); } }
  @media (max-width: 899px) { .next h3, .todo { display: none; } }
  #film-black { position: fixed; inset: 0; z-index: 99; background: #000; pointer-events: none; }
  #film-credit { position: fixed; right: 28px; bottom: 22px; z-index: 50; font: 400 13px/1.4 var(--text); color: var(--ink2); opacity: 0; }`;
const BRIEF = `
  .before-in { visibility: hidden; }
  .card > p:not(.when), .pace-t p { display: none; }
  .card { zoom: 1.28; }
  @media (min-width: 900px) { .card { width: 21rem; } }`;

function takeOver() {
  window.METRO_LOCK = true; // 不自动降低画质，并露出 METRO_TEST
  let now = 0,
    id = 0,
    queue = new Map(),
    shots = [],
    cur = -1,
    render = null;
  performance.now = () => now;
  window.requestAnimationFrame = (f) => (queue.set(++id, f), id);
  window.cancelAnimationFrame = (i) => queue.delete(i);

  const born = new WeakMap();
  function advance(ms) {
    now = ms;
    const run = queue;
    queue = new Map();
    run.forEach((f) => f(ms));
    // CSS 动画和过渡也跟着这个时钟走
    for (const a of document.getAnimations()) {
      if (!born.has(a)) {
        born.set(a, ms);
        a.pause();
      }
      const t = ms - born.get(a);
      if (t >= a.effect.getComputedTiming().endTime) a.finish();
      else a.currentTime = t;
    }
  }
  const ss = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // 经过每个关键点的平滑曲线：不回头，停留处自然减速
  function curve(k) {
    const n = k.length,
      d = k.slice(1).map((p, i) => (p[1] - k[i][1]) / (p[0] - k[i][0])),
      m = k.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] > 0 ? 2 / (1 / d[i - 1] + 1 / d[i]) : 0));
    return (t) => {
      if (t <= k[0][0]) return k[0][1];
      if (t >= k[n - 1][0]) return k[n - 1][1];
      let i = 0;
      while (t > k[i + 1][0]) i++;
      const h = k[i + 1][0] - k[i][0],
        u = (t - k[i][0]) / h,
        v = 1 - u;
      return v * v * (1 + 2 * u) * k[i][1] + u * u * (1 + 2 * v) * k[i + 1][1] + u * v * h * (v * m[i] - u * m[i + 1]);
    };
  }

  /* 分镜。go(几秒, 滚到哪里)；cut 是黑场切换。改节奏就改这里的秒数。 */
  function plan(full, speed) {
    const { Y, CH, ex } = window.METRO_TEST,
      H = document.querySelector('#scene').clientHeight,
      wide = innerWidth > H,
      marks = {};
    let at = 0,
      len = 0;
    const cut = (y, more) => {
      len += at;
      at = 0;
      shots.push({ t0: len, keys: [[0, y]], ...more });
    };
    const go = (sec, y) => {
      at += sec / speed;
      shots.at(-1).keys.push([at, y]);
    };

    cut(0);
    go(5.4, 0); // 年轮长出来
    go(2.6, Y.d0 + 0.04 * H); // 对准圆心
    go(7.4, Y.d1 - 1.3 * H); // 穿过隧道，回到 1969
    if (full) {
      go(2.4, Y.b0 + 0.08 * H); // 地铁之前
      go(9, Y.b0 + (wide ? 0.19 : 0.3) * H);
    }
    for (const c of CH) {
      const words = c.card.innerText.replace(/\s/g, '').length;
      go(c.id === 'y1969' ? 4.6 : 2.5, c.y - 0.03 * H);
      marks[c.id.slice(1)] = at;
      go(full ? Math.min(6.5, 0.8 + words / 20) : 1.5, c.y + 0.1 * H);
    }
    marks['柱图'] = at + 1;
    go(4.4, Y.p0 + 0.52 * H); // 拆开，摞成柱图
    go(4.6, Y.p0 + 0.72 * H);

    cut(Y.e0, { years: [1969.7, 1999, ex.T] }); // 地层：越晚开通抬得越高
    marks['地层'] = len;
    go(9, Y.e0);
    go(2.6, Y.e0);

    cut(Y.n0 - 0.5 * H, { last: true }); // 重新盘回年轮
    marks['下一圈'] = len;
    go(0.9, Y.n0 - 0.44 * H);
    go(4.8, Y.n0 + 0.44 * H);
    go(6.5, Y.n0 + (wide ? 0.5 : 0.46) * H);
    len += at;

    shots.forEach((s, i) => {
      s.len = (i + 1 < shots.length ? shots[i + 1].t0 : len) - s.t0;
      s.y = curve(s.keys);
      if (s.years) {
        // 1999 年以前新线很少，快些带过
        const end = s.keys[1][0],
          at = [0, end * 0.2, end];
        s.T = curve(s.years.map((y, j) => [at[j], y]));
      }
    });
    const add = (id, text) => {
      const e = document.createElement('div');
      e.id = id;
      e.textContent = text;
      document.body.append(e);
    };
    add('film-black', '');
    add('film-credit', '线路走向 © OpenStreetMap 贡献者 · 地形 Terrain Tiles'); // 地图数据要求署名，不要去掉
    render = window.METRO_TEST.scene.render;
    return { len, marks };
  }

  function tick(t, draw) {
    const { ex, scene, K, Y } = window.METRO_TEST,
      s = shots.findLast((k) => t >= k.t0),
      u = t - s.t0,
      yr = document.querySelector('#yr');
    scene.render = draw ? render : () => {};
    window.scrollTo(0, s.y(u));
    if (s.T) {
      const T = s.T(u),
        y = String(Math.max(1969, Math.min(2026, Math.floor(T - 0.6))));
      if (yr.value !== y) {
        yr.value = y;
        yr.dispatchEvent(new Event('input')); // 更新年份和里程的读数
      }
      ex.form = 'strata';
      ex.l = 1;
      ex.T = ex.tT = T;
      // 网页上这一段要给操作面板让位；视频里没有面板，把镜头放回中间，拉近
      const wide = innerWidth > innerHeight;
      ex.zoom = ex.tzoom = wide ? 0.72 : 0.95;
      for (const k of K) if (Math.abs(k.y - Y.p1 - 8) < 1 || Math.abs(k.y - Y.e1 - 4) < 1) Object.assign(k, { ox: 0, oy: wide ? -0.16 : 0 });
    }
    advance(1000 + t * 1000);
    const out = s.last ? 1.3 : 0.45;
    document.querySelector('#film-black').style.opacity = Math.max(1 - ss(0, 0.6, u), ss(s.len - out, s.len - 0.03, u));
    document.querySelector('#film-credit').style.opacity = s.last ? ss(s.len - 6, s.len - 5, u) : 0;
    cur = t;
  }
  /* 从当前位置快进到第 t 秒：先大步走，不画 3D；最后 2 秒按真实帧率走，让缓动和过渡到位 */
  function seek(t, fps) {
    if (cur < 0) tick(0, true); // 先画一帧，页面才有镜头参数
    for (let k = cur + 0.1; k < t - 2; k += 0.1) tick(k, false);
    for (let i = Math.max(0, Math.ceil(Math.max(cur + 1e-6, t - 2) * fps)); i < Math.round(t * fps); i++) tick(i / fps, i >= t * fps - 3);
  }
  window.FILM = { plan, tick, seek };
}

/* ---------- 准备 ---------- */
const { chromium } = await import('playwright').catch(() => die('还没有安装 Playwright。先在 tools 目录里运行：npm install'));
if (!opt.still && spawnSync('ffmpeg', ['-version']).error) die('没有找到 ffmpeg。Mac 上运行：brew install ffmpeg');
if (opt.music && !existsSync(opt.music)) die('没有找到配乐文件：' + opt.music);

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.jpg': 'image/jpeg' };
const server = createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(ROOT + path.sep) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  createReadStream(f).pipe(res);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');

const isSoft = (gpu) => !gpu || /swiftshader|llvmpipe|software|basic render/i.test(gpu);
async function open(headless) {
  const browser = await chromium
    .launch({
      ...(opt.chrome ? { executablePath: opt.chrome } : { channel: 'chrome' }),
      headless,
      handleSIGINT: false,
      args: ['--enable-gpu', '--ignore-gpu-blocklist', ...(opt.software ? ['--use-angle=swiftshader'] : [])],
    })
    .catch((e) => {
      if (headless) die('Chrome 打不开。确认已经安装 Google Chrome，或者用 --chrome 指定浏览器。\n' + e.message.split('\n')[0]);
      return null;
    });
  if (!browser) return { gpu: '' };
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: scale, reducedMotion: 'no-preference' }),
    page = await context.newPage();
  const gpu = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2'),
      e = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return gl ? String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  });
  return { browser, context, page, gpu };
}
let b = await open(true);
if (isSoft(b.gpu) && !opt.software) {
  // 后台模式没用上显卡，换成看得见的窗口再试
  await b.browser.close();
  b = await open(false);
  if (isSoft(b.gpu)) {
    if (b.browser) await b.browser.close();
    die('Chrome 没有用上显卡。在 Chrome 的“设置 > 系统”里打开图形加速再试；一定要用 CPU 硬跑，就加 --software。');
  }
}
const { browser, context, page } = b;
page.on('pageerror', (e) => console.error('\n页面报错：' + e.message));
// 渲染期间不让 Mac 休眠
if (process.platform === 'darwin') spawn('caffeinate', ['-dims', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});

await page.addInitScript(takeOver);
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.addStyleTag({ content: CSS + (opt.full ? '' : BRIEF) });
// 先用宽窗口打开，拿到完整精度的地形，再换成竖屏
await page.setViewportSize(VIEW);
if (await page.evaluate(() => !window.METRO_TEST || !window.METRO_TEST.scene)) die('3D 画面没有启动，这个浏览器可能不支持 WebGL2。');
const denser = Math.max(1, scale / 2); // 网站自己最多按 2 倍画，4K 要更密
await page.evaluate(async (k) => {
  await Promise.all([...document.fonts].map((f) => f.load()));
  window.METRO_TEST.scene.scale = k;
  window.dispatchEvent(new Event('resize'));
  await new Promise((ok) => setTimeout(ok, 400));
}, denser);
const { len, marks } = await page.evaluate(([f, s]) => window.FILM.plan(f, s), [!!opt.full, speed]);
// 截图用的会话也要设一遍倍率，否则截下来的只有窗口那么大
const cdp = await context.newCDPSession(page);
await cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEW, deviceScaleFactor: scale, mobile: false });
const grab = async (o) => Buffer.from((await cdp.send('Page.captureScreenshot', o)).data, 'base64');
const probe = await grab({ format: 'png' }),
  got = [probe.readUInt32BE(16), probe.readUInt32BE(20)]; // PNG 文件头里的宽和高
if (got[0] !== W || got[1] !== H) die(`截图是 ${got.join('×')}，不是要的 ${W}×${H}，没有继续。`);

const mmss = (sec) => {
  const s = Math.round(sec);
  return (s >= 60 ? Math.floor(s / 60) + ' 分 ' : '') + (s % 60) + ' 秒';
};
const name = `bjdt-${opt.portrait ? 'portrait' : 'landscape'}-${quality}`;
const free = (f) => {
  // 不覆盖已有的文件
  const { dir, name: n, ext } = path.parse(f);
  let r = f;
  for (let i = 2; existsSync(r); i++) r = path.join(dir, `${n}-${i}${ext}`);
  mkdirSync(path.dirname(r), { recursive: true });
  return r;
};
console.log(`画面 ${W}×${H}，${fps} 帧，全片 ${mmss(len)}，共 ${Math.round(len * fps)} 帧\n显卡 ${b.gpu}`);

/* ---------- 只要图片 ---------- */
async function stills() {
  const ts = opt.still.split(/[,，]/).map(Number);
  if (ts.some((t) => !(t >= 0 && t < len))) throw new Error(`--still 要填 0 到 ${len.toFixed(1)} 之间的秒数。`);
  for (const t of ts.sort((x, y) => x - y)) {
    await page.evaluate(([a, f]) => (window.FILM.seek(a, f), window.FILM.tick(a, true)), [t, fps]);
    const f = free(opt.out && ts.length === 1 ? path.resolve(opt.out) : path.join(ROOT, 'video', `${name}-${t}s.png`));
    writeFileSync(f, await grab({ format: 'png' }));
    console.log('已保存 ' + f);
  }
}

/* ---------- 逐帧渲染 ---------- */
// 截图是 JPEG 的颜色格式，转成视频通用的 BT.709。少了 flags，暗部会偏绿
const COLOR =
  'scale=in_range=full:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+full_chroma_inp,' +
  'format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709';
async function film() {
  let from = num('from', 0, len) ?? 0,
    to = num('to', 0, len) ?? len;
  if (opt.test) {
    from = marks['2026'] - 1; // 22 号线正在展开
    to = from + 1;
  }
  const first = Math.round(from * fps),
    total = Math.round(to * fps) - first;
  if (total < 1) throw new Error('--to 要比 --from 大。');
  const file = free(opt.out ? path.resolve(opt.out) : path.join(ROOT, 'video', `${name}-${fps}fps${opt.test ? '-test' : ''}.mp4`));

  const big = W * H > 4e6,
    args = `-y -hide_banner -loglevel error -f image2pipe -c:v mjpeg -framerate ${fps} -i pipe:0`.split(' ');
  if (opt.music) args.push('-ss', String(from), '-i', path.resolve(opt.music));
  args.push('-map', '0:v', ...(opt.music ? ['-map', '1:a'] : []), '-vf', COLOR);
  args.push(...`-c:v libx264 -preset medium -crf 16 -x264-params aq-mode=3 -g ${Math.round(fps * 2)}`.split(' ')); // aq-mode=3 照顾暗部，减少色带
  args.push(...(big ? '-maxrate 90M -bufsize 180M' : '-maxrate 30M -bufsize 60M').split(' '));
  if (opt.music) args.push('-af', `apad,afade=t=out:st=${Math.max(0, total / fps - 2.5)}:d=2.5`, ...'-c:a aac -b:a 256k -shortest'.split(' '));
  args.push('-movflags', '+faststart', file);
  // detached：按 Ctrl+C 时 ffmpeg 不跟着退出，好把已有的部分收尾
  const enc = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'inherit'], detached: true });
  const ended = new Promise((ok, no) => {
    enc.on('error', no);
    enc.on('close', (c) => (c ? no(new Error('ffmpeg 中途退出，代码 ' + c)) : ok()));
  });
  ended.catch(() => {});
  enc.stdin.on('error', () => {}); // 原因由 ended 报告

  let stop = false;
  process.on('SIGINT', () => {
    if (stop) process.exit(130);
    stop = true;
    console.log('\n正在收尾，已渲染的部分会保存下来。再按一次 Ctrl+C 直接退出。');
  });

  if (first) await page.evaluate(([a, f]) => window.FILM.seek(a, f), [from, fps]);
  const t0 = Date.now();
  let done = 0,
    said = 0,
    broke = null;
  try {
    for (; done < total && !stop; done++) {
      await page.evaluate((t) => window.FILM.tick(t, true), (first + done) / fps);
      const jpg = await grab({ format: 'jpeg', quality: 100 });
      if (!enc.stdin.write(jpg)) await Promise.race([once(enc.stdin, 'drain'), ended]);
      if (Date.now() - said > 1000 && done) {
        said = Date.now();
        const per = (said - t0) / 1000 / (done + 1);
        process.stdout.write(`\r第 ${done + 1} / ${total} 帧，每帧 ${per.toFixed(2)} 秒，还要 ${mmss(per * (total - done - 1))}      `);
      }
    }
  } catch (e) {
    broke = e; // 先把已渲染的部分存好，再报错
  }
  enc.stdin.end();
  await ended;
  const sec = (Date.now() - t0) / 1000;
  if (done) console.log(`\n已保存 ${file}\n${mmss(done / fps)}，${(statSync(file).size / 1e6).toFixed(1)} MB，用时 ${mmss(sec)}`);
  if (done && done < total) console.log(`接着渲染剩下的：加上 --from ${((first + done) / fps).toFixed(3)}`);
  if (broke) throw broke;
  if (opt.test) {
    console.log(`按这个速度，全片大约要 ${mmss((sec / done) * len * fps)}`);
    console.log('各段在第几秒：' + Object.entries(marks).map(([k, t]) => `${k} ${Math.round(t)}`).join('，')); // prettier-ignore
  }
}

try {
  await (opt.still ? stills() : film());
} catch (e) {
  console.error('\n没有完成：' + e.message.split('\n')[0]);
  process.exitCode = 1;
}
await browser.close().catch(() => {});
server.close();
