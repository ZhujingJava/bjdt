/* 北京地铁年轮：滚动时间线、读数、柱图、自由探索、车站查询 */
(function () {
  'use strict';
  const D = window.METRO,
    MS = window.MetroScene,
    M4 = MS.M4,
    root = document.documentElement;
  const $ = (s, r) => (r || document).querySelector(s),
    $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clamp = (v, a, b) => {
    a = a === undefined ? 0 : a;
    b = b === undefined ? 1 : b;
    return v < a ? a : v > b ? b : v;
  };
  const ss = (a, b, v) => {
    v = clamp((v - a) / (b - a));
    return v * v * (3 - 2 * v);
  };
  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const roll = (e, v) => {
    if (e.textContent === v) return;
    e.textContent = '';
    for (const c of v) e.append(make('span', c === '.' ? 'dot' : 'd', c));
  }; // 等宽数位，跳数时不抖
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const { RING, MAP, BARS, dec, rgb } = MS;
  const DUR = 0.6,
    END = 2027.6; // DUR：一段线从头画到尾用掉的“年数”

  /* ---------- 数据 ---------- */
  // 年底运营里程（公里）。1999、2002、2003、2007、2009、2026 按各线长度累加，其余见页尾来源
  const OFF = {
    1969: 23.6,
    1984: 39.7,
    1987: 40,
    1992: 42,
    1999: 53,
    2000: 54,
    2002: 75,
    2003: 114,
    2007: 142,
    2008: 200,
    2009: 228,
    2010: 336,
    2011: 372,
    2012: 442,
    2013: 465,
    2014: 527,
    2015: 554,
    2016: 574,
    2017: 608,
    2018: 636.8,
    2019: 699.3,
    2020: 727,
    2021: 783,
    2022: 797.3,
    2023: 836,
    2024: 879,
    2025: 909,
    2026: 987, // 909 加 22 号线的约 78 公里；官方公布总里程后改这里
  };
  const YEARS = Object.keys(OFF).map(Number),
    added = (y) => OFF[y] - (OFF[YEARS[YEARS.indexOf(y) - 1]] || 0);
  const secs = [];
  D.lines.forEach((l, li) =>
    l.secs.forEach((s) => {
      const q = s[5],
        p = [[q[0] / 100, -q[1] / 100]];
      let k = 0;
      for (let i = 2; i < q.length; i += 2) {
        const a = p[p.length - 1],
          b = [a[0] + q[i] / 100, a[1] - q[i + 1] / 100];
        k += Math.hypot(b[0] - a[0], b[1] - a[1]);
        p.push(b);
      }
      secs.push({ li, l, from: s[0], to: s[1], t: dec(s[2]), y: +s[2].slice(0, 4), flag: s[6] || 0, p, k });
    }),
  );
  YEARS.forEach((y) => {
    const a = secs.filter((s) => s.y === y),
      g = a.reduce((n, s) => n + s.k, 0);
    a.forEach((s) => {
      s.w = (s.k * added(y)) / g;
    });
  });
  const kmAt = (T) => secs.reduce((n, s) => n + s.w * clamp((T - s.t) / DUR), 0);
  const born = D.lines.map((l, li) => Math.min(...secs.filter((s) => s.li === li && s.flag !== 2).map((s) => s.t)));
  const linesAt = (T) => born.filter((t) => T - DUR >= t - 0.02).length;
  const fmtKm = (v) => (v < 99.5 ? (Math.round(v * 10) / 10).toString() : Math.round(v).toString());
  const kmYear = (y) => {
    let v = 0;
    YEARS.forEach((k) => {
      if (k <= y) v = OFF[k];
    });
    return v;
  };
  const byId = (id) => D.lines.findIndex((l) => l.id === id);
  const at = (id, name) => {
    const s = D.lines[byId(id)].st.find((x) => x[0] === name);
    return [s[2] / 100, -s[3] / 100];
  };
  const openedIn = (y) => {
    const m = new Map();
    secs
      .filter((s) => s.y === y)
      .forEach((s) => {
        if (!m.has(s.l.name)) m.set(s.l.name, []);
        m.get(s.l.name).push(s.from + '–' + s.to);
      });
    return y === 1969 ? new Map([['1号线', ['苹果园–北京站']]]) : m;
  };

  /* ---------- 场景 ---------- */
  const canvas = $('#scene');
  let scene = null;
  try {
    scene = MS.create(canvas, D, { maxDpr: 2, lite: innerWidth < 700 });
  } catch (e) {
    console.warn('三维画面没有启动：', e.message);
  }
  if (!scene) root.classList.add('no-gl');
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    scene = null;
    root.classList.add('no-gl');
  });
  const Z0 = scene ? scene.G.z0 : 400,
    Z1 = scene ? Z0 - scene.G.len : 170;

  const RA = [0, 7, Z0, 0, 1],
    RB = [0, 26, 0, -0.42, 1.5],
    RC = [-8, 18, -1, -1.5, 1.75]; // 年轮摆放：首屏、结尾、1969 的小线圈
  const BASE = {
    tx: 0,
    ty: 0,
    tz: 0,
    d: 60,
    az: 0,
    el: 0.3,
    fov: 38,
    ox: 0,
    oy: 0,
    T: END,
    lift: 0,
    tun: 0,
    spin: 0,
    bowl: 11,
    world: 0,
    sta: 0,
    ptw: 2.6,
    dim: 1,
    win: 60,
    part: 0,
    fut: 0,
    ghost: 0,
    pulse: 0,
    wRing: 0.045,
    wMap: 1.25,
    glow: 0.34,
    warp: 0,
    sheen: 0.9,
    shPow: 9,
    shBase: 0.16,
    shTwist: 0.9,
    aura: [0.3, 0.42, 0.7],
    bar: [-50, 0, 0, 1.72, 0.36],
    ringAt: RA,
    f: RING,
    stag: 0.6,
    arc: 0,
    byU: 0,
    pv: 1.1,
    pl: 7,
    pt: 0.9,
  };
  const FIX = { f: 1, stag: 1, arc: 1, byU: 1, pv: 1, pl: 1, pt: 1, y: 1 };
  const NUM = Object.keys(BASE).filter((k) => !FIX[k] && k !== 'T' && !Array.isArray(BASE[k])),
    ARR = ['aura', 'bar', 'ringAt'];
  const S_RING = { f: RING, fut: 0.5, pulse: 0.8, pv: 16, pl: 60, pt: 5 };
  const S_MAP = { f: MAP, world: 1, sta: 1, pulse: 0.7 };

  const tone = (id) => rgb(D.lines[byId(id)].g).map((v) => v * 0.85),
    hex = (id) => D.lines[byId(id)].g;
  const pick = (f) => secs.filter(f).flatMap((s) => s.p.filter((_, i) => i % 3 === 0 || i === s.p.length - 1).map((p) => [p[0], 0, p[1]]));
  const near = (p, r) => [
    [p[0] - r, 0, p[1] - r * 0.6],
    [p[0] + r, 0, p[1] + r * 0.6],
  ];
  const ALL = pick(() => true),
    CITY = pick((s) => s.l.id !== '22'), // 22 号线一直伸到平谷，看城里时不算它
    CORE = CITY.filter((p) => p[0] > -26 && p[2] < 27),
    P1 = pick((s) => s.y === 1969);

  /* 每个节点：看哪里、什么角度、标哪些站 */
  const CH = [
    { id: 'y1965', c: '1', pts: P1, az: -0.5, el: 0.36, T: [1964, 1965.6], tags: [['1', '玉泉路', '玉泉路，1965 年在这里动工']] },
    {
      id: 'y1969',
      c: '1',
      pts: P1.concat([
        [-14, 9, -6],
        [-2, 9, -6],
      ]),
      az: -0.32,
      el: 0.46,
      T: [1969.74, 1970.4],
      tags: [
        ['1', '苹果园'],
        ['2', '北京站'],
      ],
    },
    {
      id: 'y1971',
      c: '1',
      pts: pick((s) => s.flag > 0 && s.flag < 4),
      az: -0.12,
      el: 0.6,
      T: [1970.62, 1971.9],
      part: 1,
      tags: [
        ['1', '公主坟', '立新，今公主坟'],
        ['2', '北京站'],
      ],
    },
    {
      id: 'y1984',
      c: '2',
      in: [1984, 1985],
      az: 0.24,
      el: 0.78,
      tags: [
        ['2', '复兴门'],
        ['2', '西直门'],
        ['2', '东直门'],
        ['2', '建国门'],
      ],
    },
    {
      id: 'y1987',
      whole: true,
      c: '2',
      in: [1987, 1988],
      pts: pick((s) => s.l.id === '2'),
      az: 0.62,
      el: 0.82,
      tags: [['2', '复兴门', '复兴门，第一座换乘站']],
    },
    { id: 'y1992', c: '1', in: [1992, 1993], pts: near(at('1', '西单'), 4.4), az: 0.36, el: 0.66, tags: [['1', '西单']] },
    {
      id: 'y1999',
      c: '1',
      in: [1999, 2001],
      az: -0.1,
      el: 0.62,
      tags: [
        ['1', '天安门西'],
        ['1', '四惠东'],
      ],
    },
    {
      id: 'y2002',
      c: '13',
      in: [2002, 2004],
      az: -0.3,
      el: 0.8,
      tags: [
        ['13', '西直门'],
        ['13', '霍营'],
        ['13', '东直门'],
        ['BT', '土桥'],
      ],
    },
    {
      id: 'y2007',
      c: '5',
      in: [2007, 2008],
      az: 0.5,
      el: 0.7,
      tags: [
        ['5', '天通苑北'],
        ['5', '宋家庄'],
      ],
    },
    {
      id: 'y2008',
      c: '10',
      in: [2008, 2009],
      az: 0.12,
      el: 0.78,
      tags: [
        ['10', '巴沟', '10号线'],
        ['8', '森林公园南门', '奥运支线'],
        ['CA', '3号航站楼', '首都机场线'],
      ],
    },
    {
      id: 'y2009',
      c: '4',
      in: [2009, 2010],
      az: -0.4,
      el: 0.72,
      tags: [
        ['4', '安河桥北'],
        ['4', '公益西桥'],
      ],
    },
    {
      id: 'y2010',
      c: 'CP',
      in: [2010, 2011],
      az: 0.1,
      el: 0.88,
      tags: [
        ['DX', '天宫院', '大兴线'],
        ['YZ', '次渠', '亦庄线'],
        ['FS', '苏庄', '房山线'],
        ['CP', '南邵', '昌平线'],
        ['15', '后沙峪', '15号线'],
      ],
    },
    {
      id: 'y2013',
      whole: true,
      only: ['10'],
      c: '10',
      in: [2012.5, 2013.5],
      pts: pick((s) => s.l.id === '10'),
      az: 0.5,
      el: 0.95,
      tags: [['10', '首经贸', '最后接上的一段']],
    },
    {
      id: 'y2014',
      c: '7',
      in: [2014, 2015],
      az: -0.18,
      el: 0.84,
      tags: [
        ['6', '潞城', '6号线'],
        ['7', '焦化厂', '7号线'],
        ['14', '善各庄', '14号线'],
        ['15', '清华东路西口', '15号线'],
      ],
    },
    {
      id: 'y2017',
      c: 'S1',
      in: [2017, 2018],
      az: -0.5,
      el: 0.7,
      tags: [
        ['YF', '燕山', '燕房线'],
        ['S1', '石厂', 'S1线'],
        ['XJ', '香山', '西郊线'],
      ],
    },
    {
      id: 'y2019',
      c: 'DA',
      in: [2019.5, 2019.8],
      az: 0.75,
      el: 0.52,
      tags: [
        ['DA', '草桥'],
        ['DA', '大兴机场'],
      ],
    },
    {
      id: 'y2021',
      c: '17',
      in: [2021.9, 2022],
      az: 0.2,
      el: 0.86,
      tags: [
        ['17', '嘉会湖', '17号线'],
        ['19', '新宫', '19号线'],
        ['11', '新首钢', '11号线'],
        ['8', '珠市口', '8号线'],
      ],
    },
    {
      id: 'y2024',
      c: '3',
      in: [2024, 2025],
      az: -0.25,
      el: 0.84,
      tags: [
        ['3', '东四十条', '3号线'],
        ['12', '四季青桥', '12号线'],
        ['CP', '蓟门桥', '昌平线'],
      ],
    },
    {
      id: 'y2025',
      c: '18',
      in: [2025, 2026.1],
      pts: CORE,
      az: 0.3,
      el: 0.66,
      tags: [
        ['18', '天通苑东', '18号线'],
        ['17', '十里河', '17号线'],
        ['6', '潞阳', '6号线'],
      ],
    },
    {
      id: 'y2026',
      c: '22',
      in: [2026.5, 2027],
      az: 0.16,
      el: 0.62,
      tags: [
        ['22', '红庙'],
        ['22', '燕郊', '燕郊，进入河北'],
        ['22', '马坊物流港', '马坊，回到北京'],
        ['22', '平谷'],
      ],
    },
  ];
  CH.forEach((c) => {
    c.node = document.getElementById(c.id);
    c.card = $('.card', c.node);
    c.rail = $('#rail a[href="#' + c.id + '"]');
    if (c.in) {
      const a = secs.filter((s) => s.t >= c.in[0] && s.t <= c.in[1]),
        t = a.map((s) => s.t);
      c.T = [Math.min(...t) - 0.02, Math.max(...t) + DUR];
      c.win = c.whole ? 60 : (c.T[1] - Math.min(...t) + 0.08) / 0.55; // whole：讲“环”的两站，整圈都亮
      c.pts = c.pts || pick((s) => a.includes(s));
    }
    c.node.style.setProperty('--ac', hex(c.c));
    c.tags = c.tags.map(([l, n, text]) => {
      const e = make('div', 'tag'),
        p = at(l, n);
      e.style.setProperty('--c', hex(l));
      e.append(make('i'), make('span', '', text || n));
      $('#tags').append(e);
      return { e, x: p[0], z: p[1], y: scene ? scene.groundY(p[0], p[1]) + 0.12 : 0, w: 0 };
    });
  });

  /* ---------- 取景：让一组点正好落进屏幕上的一块矩形 ---------- */
  let V = { W: 1, H: 1, desk: true };
  function fit(pts, az, el, r, fov, minD) {
    fov = fov || 38;
    const foc = V.H / 2 / Math.tan((fov * Math.PI) / 360),
      ca = Math.cos(az),
      sa = Math.sin(az),
      ce = Math.cos(el),
      se = Math.sin(el);
    const R = [ca, 0, -sa],
      U = [-sa * se, ce, -ca * se],
      E = [sa * ce, se, ca * ce],
      dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const t = [0, 1, 2].map((i) => pts.reduce((n, p) => n + p[i], 0) / pts.length);
    let d = 100;
    for (let k = 0; k < 30; k++) {
      let x0 = 1e9,
        x1 = -1e9,
        y0 = 1e9,
        y1 = -1e9;
      for (const p of pts) {
        const q = [p[0] - t[0], p[1] - t[1], p[2] - t[2]],
          z = Math.max(d * 0.15, d - dot(q, E)),
          X = (dot(q, R) * foc) / z,
          Y = (dot(q, U) * foc) / z;
        x0 = Math.min(x0, X);
        x1 = Math.max(x1, X);
        y0 = Math.min(y0, Y);
        y1 = Math.max(y1, Y);
      }
      const cx = (((x0 + x1) / 2) * d) / foc,
        cy = (((y0 + y1) / 2) * d) / foc;
      for (let i = 0; i < 3; i++) t[i] += R[i] * cx + U[i] * cy;
      d *= clamp(Math.max((x1 - x0) / (r[2] - r[0]), (y1 - y0) / (r[3] - r[1])), 0.6, 1.8);
    }
    return { tx: t[0], ty: t[1], tz: t[2], d: Math.max(d, minD || 0), az, el, fov, ox: (r[0] + r[2]) / V.W - 1, oy: 1 - (r[1] + r[3]) / V.H };
  }
  // 年轮最外圈的真实轮廓。22 号线伸得远，圈形往东鼓出一块，不能当圆来取景
  const rim = (m) => {
    const a = M4.trs(m[0], m[1], m[2], m[3], m[4]),
      o = [];
    for (let i = 0; i < 36; i++) {
      const th = (i / 36) * 6.2832,
        p = scene ? scene.ringWorld(2027, 1, th, { ringAt: m, bowl: BASE.bowl }) : M4.apply(a, 21 * Math.cos(th), 21 * Math.sin(th), 0);
      o.push([p[0], p[1], p[2]]);
    }
    return o;
  };

  /* ---------- 滚动时间线 ---------- */
  let K = [],
    Y = {},
    covers = [],
    stops = [],
    exV = null,
    bars = null;
  const top = (e) => e.getBoundingClientRect().top + window.scrollY;
  function build() {
    V = { W: canvas.clientWidth || innerWidth, H: canvas.clientHeight || innerHeight, desk: innerWidth >= 900 };
    const { W, H, desk } = V;
    K = [];
    const add = (y, ...o) => {
      K.push(Object.assign({}, BASE, ...o, { y }));
    };
    const secTop = (id) => top(document.getElementById(id)),
      secH = (id) => document.getElementById(id).offsetHeight;
    covers = $$('.cover').map((e) => {
      const a = top(e);
      return [a, a + e.offsetHeight];
    });

    // 首屏与隧道
    const ringV = desk
      ? fit(rim(RA), 0.42, 0.28, [W * 0.43, H * 0.035, W * 0.985, H * 0.965])
      : fit(rim(RA), 0.34, 0.3, [W * 0.02, 22, W * 0.98, clamp(top($('.hero h1')) - 4, H * 0.3, H * 0.47)]);
    const d0 = secTop('dive'),
      d1 = d0 + secH('dive'),
      axis = { tx: 0, ty: 7, az: 0, el: 0, fov: desk ? 60 : 74, ox: 0, oy: 0 };
    add(-9, ringV, S_RING);
    add(d0 - 0.62 * H, ringV, S_RING, { az: ringV.az - 0.08 });
    if (calm.matches) {
      add(d1 - 1.0 * H, ringV, S_RING, { az: ringV.az - 0.08 });
    } else {
      add(d0 + 0.04 * H, axis, S_RING, { tz: Z0 - 2, d: 15, tun: 1, warp: 0.002 });
      add(d1 - 1.3 * H, axis, S_RING, { tz: Z1 + 8, d: 9, tun: 1, spin: 2.6, warp: 0.005 });
      add(d1 - 0.98 * H, axis, S_RING, { tz: Z1 - 24, d: 9, tun: 1, spin: 2.9, warp: 0.002 });
    }
    const last = K[K.length - 1];
    add(d1 - 0.97 * H, last, { T: 1960, pulse: 0, fut: 0 });
    add(d1 - 0.96 * H, last, { T: 1960, f: MAP, pulse: 0, fut: 0, tun: 0 });

    // 地铁之前
    const b0 = secTop('before'),
      b1 = b0 + secH('before'),
      wide = desk ? [W * 0.1, H * 0.12, W * 0.95, H * 0.95] : [-W * 0.3, H * 0.2, W * 1.3, H * 0.75];
    const dawn = fit(CITY, -0.22, 0.3, wide),
      dark = { T: 1960, f: MAP, aura: tone('1') };
    add(b0 + 0.1 * H, dawn, dark, { d: dawn.d * 1.12, world: 0.42 });
    add(b1 - 1.1 * H, dawn, dark, { world: 0.42 });

    // 各个节点
    const box = desk ? [Math.max(W * 0.06 + 470, W * 0.37), 96, W - 150, H - 175] : [30, 118, W - 30, H * 0.5 - 40];
    CH.forEach((c, i) => {
      const r = c.card.getBoundingClientRect(),
        ct = r.top + window.scrollY;
      c.y = desk ? ct + r.height / 2 - H / 2 : ct - Math.max(H * 0.5, innerHeight - r.height - 18);
      const v = fit(c.pts, c.az, c.el, box, 38, 15),
        m = Object.assign({}, S_MAP, { aura: tone(c.c), T: c.T[1], win: c.win || 60, dim: c.win ? 0.36 : 1, part: c.part || 0, bar: BASE.bar });
      const wake = { az: c.az - 0.07, d: v.d * 1.06, T: c.T[0] };
      if (c.id === 'y1965') {
        add(c.y - 0.5 * H, v, m, wake, { sta: 0 });
        add(c.y, v, m, { sta: 0, ghost: 0.8 });
      } else if (c.id === 'y1969') {
        const coil = { f: RING, T: c.T[0], ringAt: RC, bowl: 8, wRing: 0.085, shBase: 0.7, byU: 1, sta: 0, pulse: 0 };
        add(c.y - 1.15 * H, v, m, wake, coil);
        add(c.y - 0.72 * H, v, m, coil, { T: c.T[1], az: c.az - 0.05 });
        add(c.y - 0.62 * H, v, m, coil, { T: c.T[1], az: c.az - 0.045 });
        Object.assign(v, fit(P1, c.az, c.el, box, 38));
        add(c.y - 0.02 * H, v, m, { byU: 1, stag: 0.8, arc: 1.3, ringAt: RC, bowl: 8 });
      } else {
        add(c.y - 0.5 * H, v, m, wake);
        add(c.y - 0.03 * H, v, m);
      }
      add(c.y + (c.id === 'y1969' ? 0.4 : 0.32) * H, v, m, { az: c.az + 0.06, ghost: c.id === 'y1965' ? 0.8 : 0 });
    });

    // 柱图：把同一批轨道按年份摞起来
    const p0 = secTop('pace'),
      p1 = p0 + secH('pace'),
      pr = desk ? [W * 0.06, H * 0.4, W - 150, H - 74] : [20, H * 0.46, W - 20, H - 64],
      unit = (pr[2] - pr[0]) / 100,
      sy = ((pr[3] - pr[1]) * 0.94) / unit / 108;
    bars = [-50, 0, 0, 1.72, sy];
    const barV = fit(
        [
          [-50, 0, 0],
          [50, 0, 0],
          [50, 108 * sy, 0],
          [-50, 108 * sy, 0],
        ],
        0,
        0.02,
        pr,
        24,
      ),
      barS = { f: BARS, bar: bars, aura: [0.3, 0.42, 0.7], glow: 0.26 };
    const full = fit(ALL, 0.28, 0.8, box);
    add(p0 - 0.5 * H, full, S_MAP, { T: END, bar: bars, az: 0.36, aura: tone('22') });
    add(p0 + 0.5 * H, barV, barS, { stag: 0.6, arc: 5 });
    add(p1 + 4, barV, barS);

    // 自由探索（前后都被不透明段落盖住，切换时看不见）
    const e0 = secTop('explore'),
      e1 = e0 + secH('explore'),
      er = desk ? [W * 0.06 + 372, 70, W - 150, H - 235] : [14, 66, W - 14, H * 0.47];
    const lifted = ALL.concat(ALL.filter((_, i) => i % 5 === 0).map((p) => [p[0], 58 * UP, p[2]]));
    exV = { map: fit(ALL, 0.2, 0.86, er), strata: fit(lifted, 0.42, 0.3, er), ring: fit(rim(RB), 0.34, 0.26, er) };
    const exS = Object.assign({}, S_MAP, { bar: BASE.bar, ringAt: RB, wMap: desk ? 1.35 : 0.95 });
    add(p1 + 8, exV.map, exS);
    add(e1 + 4, exV.map, exS);

    // 下一圈：全部轨道重新盘回年轮
    const n0 = secTop('next'),
      n1 = n0 + secH('next'),
      nr = desk
        ? [Math.max(W * 0.42, $('.next-in').getBoundingClientRect().right + 28), H * 0.07, W - 118, H * 0.96]
        : [W * 0.02, 74, W * 0.98, H * 0.6];
    const nm = fit(ALL, 0.1, 0.8, desk ? [W * 0.36, 60, W - 60, H - 60] : nr),
      nv = fit(rim(RB), 0.36, 0.2, nr),
      ns = Object.assign({}, S_RING, { ringAt: RB, wRing: 0.068, fut: 1.3 });
    add(e1 + 8, nm, S_MAP, { ringAt: RB });
    add(n0 - 0.42 * H, nm, S_MAP, { ringAt: RB });
    add(n0 + 0.42 * H, nv, ns, { stag: 0.65, arc: 4 });
    add(n1 + 9, nv, ns, { az: 0.2 });
    K.sort((a, b) => a.y - b.y);

    Y = { d0, d1, b0, p0, p1, e0, e1, n0, n1, p: p0 + 0.5 * H };
    stops = [
      ['top', 0],
      ['before', b0],
    ]
      .concat(CH.map((c) => [c.id, c.y]))
      .concat([
        ['pace', p0 + 0.62 * H],
        ['fares', secTop('fares')],
        ['explore', e0],
        ['lines', secTop('lines')],
        ['next', n0 + 0.5 * H],
      ])
      .filter((st) => st[0] === 'top' || document.getElementById(st[0]).offsetHeight);
  }
  function sample(y) {
    let i = 0;
    while (i < K.length - 2 && y >= K[i + 1].y) i++;
    const a = K[i],
      b = K[i + 1],
      t = clamp((y - a.y) / Math.max(1, b.y - a.y)),
      e = t * t * (3 - 2 * t),
      s = {};
    for (const k of NUM) s[k] = a[k] + (b[k] - a[k]) * e;
    for (const k of ARR) s[k] = a[k].map((v, j) => v + (b[k][j] - v) * e);
    s.T = a.T + (b.T - a.T) * t;
    s.f0 = a.f;
    s.f1 = b.f;
    s.mix = a.f === b.f ? 1 : t;
    s.stag = b.stag;
    s.arc = b.arc;
    s.byU = b.byU;
    const p = t < 0.5 ? a : b;
    s.pv = p.pv;
    s.pl = p.pl;
    s.pt = p.pt;
    if (a.pl !== b.pl || a.f !== b.f) s.pulse *= Math.abs(2 * t - 1);
    s.dur = DUR;
    s.reveal = 9;
    s.gain = 1;
    return s;
  }

  /* ---------- 自由探索 ---------- */
  const ex = {
    az: 0,
    el: 0,
    zoom: 1,
    taz: 0,
    tel: 0,
    tzoom: 1,
    form: 'map',
    l: 0,
    r: 0,
    T: END,
    tT: END,
    playing: false,
    touched: false,
    sel: new Set(),
    hit: null,
    fx: 0,
    fz: 0,
    fw: 0,
  };
  const vis = new Float32Array(40).fill(1),
    LAYER = 1.7,
    UP = 0.62 * LAYER; // UP：地层形态里，每晚一年抬高多少公里
  const NOTE = {
    map: '轨道在城市里的真实走向。',
    strata: '越晚开通的线，抬得越高。',
    ring: '按通车先后，从里往外盘。虚线是到 2030 年还差的 63 公里。',
  };
  const hitTag = make('div', 'tag');
  hitTag.append(make('i'), make('span'));
  $('#tags').append(hitTag);
  const layers = [1969, 1984, 2003, 2010, 2017, 2026].map((year) => {
    const e = make('div', 'tag yr');
    e.append(make('i'), make('span', '', String(year)));
    $('#tags').append(e);
    return { e, year, x: -34, z: 24, y: 0, w: 0 };
  });
  const nextTag = make('div', 'tag');
  nextTag.append(make('i'), make('span', '', '到 2030 年，还差 63 公里'));
  nextTag.style.setProperty('--c', D.future.g);
  $('#tags').append(nextTag);
  function explore(s, dt) {
    const q = calm.matches ? 1 : 1 - Math.exp(-dt * 4.5),
      go = (k, v, r) => {
        ex[k] += (v - ex[k]) * (r || q);
      };
    if (!ex.touched && !calm.matches) ex.taz += dt * 0.045;
    go('az', ex.taz, calm.matches ? 1 : 1 - Math.exp(-dt * 9));
    go('el', ex.tel);
    go('zoom', ex.tzoom);
    go('l', ex.form === 'strata' ? 1 : 0);
    go('fw', ex.hit && ex.hit.x !== undefined && ex.form !== 'ring' ? 1 : 0);
    ex.r = calm.matches ? (ex.form === 'ring' ? 1 : 0) : clamp(ex.r + (ex.form === 'ring' ? dt : -dt) / 2.2);
    if (ex.playing) {
      ex.T += dt * 2.5;
      if (ex.T >= END) {
        ex.T = END;
        setPlay(false);
      }
      ex.tT = ex.T;
      const y = clamp(Math.floor(ex.T - DUR + 0.02), 1969, 2026);
      if (y !== +yr.value) {
        yr.value = y;
        readYear();
      }
    } else go('T', ex.tT);
    const r = ss(0, 1, ex.r),
      l = ex.l * (1 - r),
      v = (k) => (exV.map[k] * (1 - l) + exV.strata[k] * l) * (1 - r) + exV.ring[k] * r;
    ['tx', 'ty', 'tz', 'd', 'az', 'el'].forEach((k) => {
      s[k] = v(k);
    });
    s.T = ex.T;
    s.lift = l * LAYER;
    s.az += ex.az;
    s.el = clamp(s.el + ex.el, 0.06, 1.45);
    s.d *= ex.zoom;
    s.world *= 1 - 0.9 * r;
    s.sta *= 1 - r;
    if (ex.r > 0.001) {
      s.f0 = MAP;
      s.f1 = RING;
      s.mix = ex.r;
      s.stag = 0.6;
      s.arc = 4;
      s.bowl = 11;
      s.wRing = 0.068;
      s.pulse *= Math.abs(2 * ex.r - 1);
      if (ex.r > 0.5) {
        s.pl = 60;
        s.pv = 16;
        s.pt = 5;
      }
    } else {
      s.f0 = s.f1 = MAP;
      s.mix = 1;
    }
    s.fut = ex.T > END - 0.7 ? r : 0; // 虚线只是长度，没有走向，不上地图
    if (ex.T < END - 0.7 && r < 0.5) {
      s.win = 3;
      s.dim = 0.5;
    }
    if (ex.hit && ex.hit.x !== undefined) {
      ex.fx += (ex.hit.x - ex.fx) * q;
      ex.fz += (ex.hit.z - ex.fz) * q;
    }
    if (ex.fw > 0.002) {
      const f = ex.fw,
        y = l * (ex.hit ? (ex.hit.t - 1969) * UP : 0);
      s.tx += (ex.fx - s.tx) * f;
      s.tz += (ex.fz - s.tz) * f;
      s.ty += (y - s.ty) * f;
      s.d *= 1 - 0.62 * f;
      if (!V.desk) s.oy -= 0.25 * f;
    }
    for (let i = 0; i <= D.lines.length; i++) {
      const on = !ex.sel.size || ex.sel.has(i) ? 1 : 0.07;
      vis[i] += (on - vis[i]) * q;
    }
    s.vis = vis;
  }
  const yr = $('#yr'),
    playB = $('#play');
  function readYear() {
    const y = +yr.value;
    roll($('#ex-y'), String(y));
    $('#ex-k').textContent = fmtKm(kmYear(y)) + ' 公里 · ' + linesAt(y + 0.999 + DUR) + ' 条线';
    yr.style.setProperty('--p', ((y - 1969) / 57) * 100 + '%');
    yr.setAttribute('aria-valuetext', y + ' 年，' + fmtKm(kmYear(y)) + ' 公里');
  }
  function setPlay(on) {
    ex.playing = on;
    playB.classList.toggle('on', on);
    playB.setAttribute('aria-label', on ? '暂停' : '从 1969 年开始播放');
  }
  yr.addEventListener('input', () => {
    setPlay(false);
    ex.tT = Math.min(END, +yr.value + 0.999 + DUR);
    readYear();
    poke();
  });
  playB.addEventListener('click', () => {
    if (ex.playing) return setPlay(false);
    if (calm.matches) {
      yr.value = +yr.value >= 2026 ? 1969 : +yr.value + 1;
      ex.tT = ex.T = Math.min(END, +yr.value + 0.999 + DUR);
      readYear();
      return poke();
    }
    if (ex.T > END - 0.5) ex.T = 1969.7;
    setPlay(true);
  });
  $$('input[name=form]').forEach((i) =>
    i.addEventListener('change', () => {
      ex.form = i.value;
      $('#form-n').textContent = NOTE[i.value];
      ex.tel = 0;
      ex.tzoom = 1;
      poke();
    }),
  );
  const zoom = (k) => {
    ex.tzoom = clamp(ex.tzoom * k, 0.3, 1.7);
    ex.touched = true;
    poke();
  };
  $('#zin').addEventListener('click', () => zoom(0.75));
  $('#zout').addEventListener('click', () => zoom(1.33));
  const stage = $('#stage');
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    drag = [e.clientX, e.clientY];
    ex.touched = true;
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    ex.taz -= (e.clientX - drag[0]) * 0.0052;
    if (e.pointerType !== 'touch') ex.tel = clamp(ex.tel + (e.clientY - drag[1]) * 0.003, -0.8, 0.8);
    drag = [e.clientX, e.clientY];
    poke();
  });
  ['pointerup', 'pointercancel'].forEach((n) =>
    stage.addEventListener(n, () => {
      drag = null;
    }),
  );
  stage.addEventListener('keydown', (e) => {
    const k = { ArrowLeft: [0.16, 0], ArrowRight: [-0.16, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
    if (k) {
      ex.taz += k[0];
      ex.tel = clamp(ex.tel + k[1], -0.8, 0.8);
    } else if (e.key === '+' || e.key === '=') zoom(0.75);
    else if (e.key === '-') zoom(1.33);
    else return;
    ex.touched = true;
    e.preventDefault();
    poke();
  });

  // 线路按钮：点一条只看一条，可以多选
  const ORDER = [
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    '9',
    '10',
    '11',
    '12',
    '13',
    '14',
    '15',
    '16',
    '17',
    '18',
    '19',
    '22',
    'BT',
    'DX',
    'YZ',
    'T1',
    'CP',
    'FS',
    'YF',
    'CA',
    'DA',
    'XJ',
    'S1',
  ];
  const chips = $('#chips'),
    chip = {};
  ORDER.forEach((id) => {
    const li = byId(id),
      b = make('button', '', D.lines[li].name);
    b.type = 'button';
    b.style.setProperty('--c', D.lines[li].g);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      ex.sel.has(li) ? ex.sel.delete(li) : ex.sel.add(li);
      press();
    });
    chip[li] = b;
    chips.append(b);
  });
  const clear = make('button', '', '显示全部');
  clear.type = 'button';
  clear.hidden = true;
  clear.style.setProperty('--c', 'transparent');
  clear.addEventListener('click', () => {
    ex.sel.clear();
    press();
  });
  chips.prepend(clear);
  function press() {
    D.lines.forEach((_, i) => chip[i].setAttribute('aria-pressed', ex.sel.has(i)));
    clear.hidden = !ex.sel.size;
    poke();
  }

  /* ---------- 查一查你的那一站 ---------- */
  const nm = (s) => s.replace(/([A-Z]?\d+)(号?线)$/, ' $1 $2').trim(); // 正文里数字两边留空
  const cn = (d) => {
    const [y, m, k] = d.split('-').map(Number);
    return y + ' 年 ' + m + ' 月 ' + k + ' 日';
  };
  const WAS = { 运河商务区: '通州北关' }; // 改过名的站，用原名也能查到
  const stations = new Map();
  D.lines.concat([D.future]).forEach((l, li) =>
    l.st.forEach((s) => {
      let o = stations.get(s[0]);
      if (!o)
        stations.set(
          s[0],
          (o = { name: s[0], py: (s[1] || '').toLowerCase().replace(/[^a-z0-9]/g, ''), x: s[2] / 100, z: -s[3] / 100, on: [], was: WAS[s[0]] || '' }),
        );
      o.on.push({ l, li, d: s[4] });
    }),
  );
  stations.forEach((o) => {
    o.on.sort((a, b) => ((a.d || '9999') < (b.d || '9999') ? -1 : 1));
    o.t = o.on[0].d ? dec(o.on[0].d) : 2026.9;
  });
  const q = $('#q'),
    sug = $('#sug');
  let list = [],
    cur = -1;
  function suggest() {
    const v = q.value.trim().toLowerCase().replace(/站$/, ''),
      py = v.replace(/[^a-z0-9]/g, '');
    cur = -1;
    list = !v
      ? []
      : Array.from(stations.values())
          .map((o) => [
            o.name.toLowerCase() === v
              ? 0
              : o.name.toLowerCase().startsWith(v)
                ? 1
                : py && py === v.replace(/\s/g, '') && o.py.startsWith(py)
                  ? 2
                  : o.name.toLowerCase().includes(v) || (o.was && o.was.includes(v))
                    ? 3
                    : 9,
            o,
          ])
          .filter((a) => a[0] < 9)
          .sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length)
          .slice(0, 6)
          .map((a) => a[1]);
    sug.textContent = '';
    list.forEach((o, i) => {
      const li = make('li', '', o.name + (o.was ? '（原' + o.was + '）' : '')),
        sm = make('small');
      li.id = 'sug-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      o.on.forEach((n) => {
        const c = make('i');
        c.style.setProperty('--c', n.l.g);
        sm.append(c);
      });
      li.append(sm);
      li.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        choose(o);
      });
      sug.append(li);
    });
    if (v && !list.length) {
      const li = make('li', '', '没有找到这一站');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-disabled', 'true');
      sug.append(li);
    }
    sug.hidden = !v;
    q.setAttribute('aria-expanded', String(!!v));
    q.removeAttribute('aria-activedescendant');
  }
  function choose(o) {
    q.value = o.name;
    sug.hidden = true;
    q.setAttribute('aria-expanded', 'false');
    const box = $('#hit'),
      a = o.on[0];
    box.textContent = '';
    box.append(make('h3', '', o.name));
    const p = make('p');
    box.append(p);
    if (!a.d) p.append(nm(a.l.name) + '车站，还没有开通。');
    else {
      const [y, m, k] = a.d.split('-').map(Number),
        days = Math.floor((Date.now() - Date.UTC(y, m - 1, k) + 288e5) / 864e5), // 按北京时间算
        same = o.on.filter((n) => n.d === a.d),
        first = same.filter((n) => y < 1984 || n.l.secs.some((s) => s[2] === a.d)), // 这一天随整段线路开通的；没有，就是后来补开的站
        on = first.length ? first : same,
        names = on.map((n) => nm(n.l.name)).join('、');
      p.append(
        (cn(a.d) + (first.length ? '随 ' + names + '开通' : '在 ' + names + '上启用')).replace(/([随在]) (?=[^\dA-Z])/, '$1'),
        ...(days > 0
          ? ['，到今天 ', make('b', '', days.toLocaleString('en-US')), ' 天。']
          : days
            ? ['，还有 ', make('b', '', String(-days)), ' 天。']
            : ['，就在今天。']),
        y === 2026 ? '算上 22 号线，全网约 ' : '那年年底，全网 ',
        make('b', '', fmtKm(kmYear(y))),
        ' 公里。',
      );
      o.on.forEach((n) => {
        if (on.includes(n)) return;
        box.append(make('p', '', nm(n.l.name) + (n.d === a.d ? '从同一天起在这里停车。' : n.d ? '在 ' + cn(n.d) + '接入。' : '还没有接入。')));
      });
      if (o.was) box.append(make('p', '', '原名' + o.was + '，随 22 号线开通改为现名。'));
      if (o.name === '八角游乐园') box.append(make('p', '', '因 1 号线支线施工，目前封闭。'));
    }
    const back = make('button', '', '回到全图');
    back.type = 'button';
    back.addEventListener('click', () => {
      ex.hit = null;
      ex.sel.clear();
      press();
      box.textContent = '';
      q.value = '';
      q.focus({ preventScroll: true });
    });
    box.append(back);
    if (!ex.hit) {
      ex.fx = o.x;
      ex.fz = o.z;
    }
    ex.hit = o;
    ex.sel = new Set(o.on.map((n) => n.li)); // 选中这一站所在的线
    press();
    ex.touched = true;
    ex.tzoom = 1;
    setPlay(false);
    yr.value = 2026;
    ex.tT = END;
    readYear();
    if (ex.form === 'ring') $('input[value=map]').click();
    $('span', hitTag).textContent = o.name;
    hitTag.style.setProperty('--c', a.l.g);
    poke();
    q.blur();
    if (!V.desk) window.scrollTo({ top: Y.e0, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  q.addEventListener('input', suggest);
  q.addEventListener('focus', () => {
    if (q.value && !ex.hit) suggest();
  });
  q.addEventListener('blur', () => {
    sug.hidden = true;
    q.setAttribute('aria-expanded', 'false');
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      sug.hidden = true;
      return;
    }
    if (e.key === 'Enter') {
      if (list.length) choose(list[Math.max(0, cur)]);
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && list.length) {
      e.preventDefault();
      cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      Array.from(sug.children).forEach((li, i) => li.setAttribute('aria-selected', String(i === cur)));
      q.setAttribute('aria-activedescendant', 'sug-' + cur);
    }
  });

  /* ---------- 柱图的坐标与提示 ---------- */
  const axis = $('#axis'),
    tip = $('#tip'),
    ticks = [],
    tops = [];
  let tipY = 0,
    over = null;
  [1969, 1984, 2000, 2010, 2026].forEach((y) => {
    const e = make('span', '', String(y));
    axis.append(e);
    ticks.push({ y, e });
  });
  YEARS.slice()
    .sort((a, b) => added(b) - added(a))
    .slice(0, 11)
    .concat([1969, 1984])
    .forEach((y) => {
      const e = make('span', 'v', String(Math.round(added(y))));
      axis.append(e);
      tops.push({ y, e, km: secs.filter((s) => s.y === y).reduce((n, s) => n + s.k, 0) });
    });
  const barPt = (y, km) => scene.project(bars[0] + (y - 1969 + 0.5) * bars[3], bars[1] + (km + 0.4) * bars[4], bars[2]);
  const put = (e, x, y) => {
    e.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
  };
  function drawAxis(s) {
    const o = s.f1 === BARS ? ss(0.86, 1, s.f0 === BARS ? 1 : s.mix) : s.f0 === BARS ? 1 - ss(0, 0.1, s.mix) : 0;
    axis.style.opacity = o;
    if (!o) {
      tip.hidden = true;
      return;
    }
    ticks.forEach((t) => {
      const p = barPt(t.y, 0);
      put(t.e, clamp(p.x - 16, 4, V.W - 38), p.y + 14);
    });
    const used = [];
    tops.forEach((t) => {
      const p = barPt(t.y, t.km),
        w = t.e.textContent.length * 9.5,
        x = p.x - w / 2,
        hit = used.some((u) => x < u[0] + u[2] + 5 && x + w + 5 > u[0] && Math.abs(u[1] - p.y) < 19);
      t.e.style.display = hit ? 'none' : '';
      if (!hit) {
        used.push([x, p.y, w]);
        put(t.e, x, p.y - 23);
      }
    });
    if (over === null || o < 0.9) {
      tip.hidden = true;
      return;
    }
    let best = null;
    YEARS.forEach((y) => {
      const p = barPt(y, 0),
        d = Math.abs(p.x - over[0]);
      if (!best || d < best.d) best = { y, d };
    });
    if (best.d > 26 || over[1] < V.H * 0.32) {
      tip.hidden = true;
      return;
    }
    if (tipY !== best.y || tip.hidden) {
      tipY = best.y;
      tip.textContent = '';
      const a = Math.round(added(best.y));
      tip.append(
        make('b', '', best.y + ' 年'),
        make('div', '', '新增' + (a ? '约 ' + a : '不到 1') + ' 公里，年底 ' + fmtKm(OFF[best.y]) + ' 公里'),
        make('div', '', Array.from(openedIn(best.y).keys()).join('、')),
      );
      tip.hidden = false;
    }
    const p = barPt(
        best.y,
        secs.filter((s) => s.y === best.y).reduce((n, s) => n + s.k, 0),
      ),
      w = tip.offsetWidth,
      h = tip.offsetHeight;
    put(tip, clamp(p.x - w / 2, 12, V.W - w - 12), clamp(p.y - h - 30, 70, V.H - h - 60));
  }
  const pin = $('.pace-pin');
  pin.addEventListener('pointermove', (e) => {
    over = [e.clientX, e.clientY];
    poke();
  });
  pin.addEventListener('pointerdown', (e) => {
    over = [e.clientX, e.clientY];
    poke();
  });
  pin.addEventListener('pointerleave', () => {
    over = null;
    poke();
  });

  /* ---------- 表格与三十条线 ---------- */
  YEARS.slice()
    .reverse()
    .forEach((y) => {
      const tr = make('tr'),
        th = make('th', '', String(y)),
        a = added(y);
      th.scope = 'row';
      tr.append(
        th,
        make('td', '', y === 1969 ? '23.6' : Math.round(a) ? String(Math.round(a)) : '不到 1'),
        make('td', '', fmtKm(OFF[y])),
        make(
          'td',
          '',
          Array.from(openedIn(y))
            .map(([n, s]) => n + '（' + s.join('，') + '）')
            .join('；'),
        ),
      );
      $('#years').append(tr);
    });
  const ruler = make('li', 'ruler');
  ruler.append(make('i'), make('span', '', '20 公里'));
  $('#grid').append(ruler);
  D.lines.forEach((l, li) => {
    const own = secs.filter((s) => s.li === li && s.flag !== 3),
      xs = own.flatMap((s) => s.p.map((p) => p[0])),
      zs = own.flatMap((s) => s.p.map((p) => p[1])),
      cx = (Math.min(...xs) + Math.max(...xs)) / 2,
      cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '-29 -20 58 40');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', own.map((s) => 'M' + s.p.map((p) => (p[0] - cx).toFixed(1) + ' ' + (p[1] - cz).toFixed(1)).join('L')).join(''));
    svg.append(path);
    const b = make('button'),
      li0 = make('li');
    b.type = 'button';
    b.style.setProperty('--c', l.g);
    const first = l.secs
      .filter((s) => (s[6] || 0) !== 2)
      .map((s) => s[2])
      .sort()[0];
    b.append(
      svg,
      make('b', '', l.name),
      make('small', '', cn(first) + (l.id === '1' ? '建成' : '')),
      make('small', '', l.st.filter((s) => s[4]).length + ' 座车站'),
    );
    b.setAttribute('aria-label', '在三维线网里单独看' + l.name);
    b.addEventListener('click', () => {
      if (ex.form !== 'map') $('input[value=map]').click();
      ex.hit = null;
      $('#hit').textContent = '';
      ex.sel = new Set([li]);
      press();
      jump('explore');
    });
    li0.append(b);
    $('#grid').append(li0);
  });
  $$('.tk').forEach((t) => {
    t.addEventListener('pointermove', (e) => {
      if (calm.matches || e.pointerType === 'touch') return;
      const r = t.getBoundingClientRect(),
        x = (e.clientX - r.left) / r.width - 0.5,
        y = (e.clientY - r.top) / r.height - 0.5;
      t.style.setProperty('--ry', x * 16 + 'deg');
      t.style.setProperty('--rx', -y * 11 + 'deg');
      t.style.setProperty('--sx', 70 - x * 70 + '%');
    });
    t.addEventListener('pointerleave', () => ['--rx', '--ry', '--sx'].forEach((k) => t.style.removeProperty(k)));
  });

  /* ---------- 年轮上的刻度尺 ---------- */
  const core = $('#core'),
    NS = 'http://www.w3.org/2000/svg',
    el = (n) => core.appendChild(document.createElementNS(NS, n)),
    rod = el('polyline');
  const marks = [1969, 2026, 2010, 1987, 2003, 2019, 2014, 2008, 2021, 2012, 2017, 2023].map((y) => {
    const c = el('circle'),
      t = el('text');
    c.setAttribute('r', 2.6);
    t.textContent = y;
    return { y, c, t };
  });
  function drawCore(s, on) {
    core.classList.toggle('on', on);
    if (!on) return;
    const th = -0.5,
      P = (y, f) => scene.project.apply(null, scene.ringWorld(y, f, th, s)),
      a = P(1969, 0.02),
      b = P(2026, 1),
      put1 = [];
    let line = '';
    YEARS.forEach((y) =>
      [0, 1].forEach((f) => {
        const p = P(y, y === 1969 && !f ? 0.02 : f);
        line += p.x.toFixed(1) + ',' + p.y.toFixed(1) + ' ';
      }),
    );
    rod.setAttribute('points', line);
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1,
      nx = -(b.y - a.y) / L,
      ny = (b.x - a.x) / L;
    marks.forEach((m) => {
      const p = P(m.y, 0.5),
        show = !put1.some((o) => Math.hypot(p.x - o.x, p.y - o.y) < (V.desk ? 33 : 30));
      m.c.style.display = m.t.style.display = show ? '' : 'none';
      if (!show) return;
      put1.push(p);
      m.c.setAttribute('cx', p.x);
      m.c.setAttribute('cy', p.y);
      m.t.setAttribute('x', p.x + nx * 18);
      m.t.setAttribute('y', p.y + ny * 18 + 5);
    });
  }

  /* ---------- 逐帧 ---------- */
  const CAP = {
    2026: '22 号线开进河北',
    2021: '一天开通九条线（段）',
    2019: '大兴机场线，时速 160 公里',
    2014: '开始按里程计价',
    2013: '10 号线成环',
    2010: '一个下午，五条新线',
    2008: '奥运会前，三线同开',
    2007: '5 号线，两元通票',
    2003: '路网第一次超过 100 公里',
    1999: '地铁从天安门前穿过',
    1992: '只多了西单一站',
    1987: '第一个环闭合',
    1984: '沿着城墙修了二期',
    1971: '凭单位介绍信乘车',
    1969: '第一条线',
  };
  const capOf = (y) => CAP[y] || (OFF[y] ? Array.from(openedIn(y).keys()).join('、') : '没有新线');
  const odo = { k: $('#odo-k'), y: $('#odo-y'), l: $('#odo-l') },
    dy = $('#dive-y'),
    dc = $('#dive-c'),
    dpin = $('.dive-pin'),
    rails = $$('#rail a');
  const set = (e, v) => {
    if (e.textContent !== v) e.textContent = v;
  };
  let raf = 0,
    lastT = 0,
    ys = 0,
    clock = 3,
    fade = 0,
    t0 = 0,
    dirty = 3,
    zone = '',
    slow = 0,
    seen = 0,
    mx = 0,
    my = 0,
    px = 0,
    py = 0;
  const lit = new Float32Array(40).fill(1); // 讲某一条线时，其余的线压暗
  const poke = () => {
    dirty = 3;
  };
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = clamp((now - lastT) / 1000, 0, 0.1),
      raw = now - lastT;
    lastT = now;
    if (!t0) t0 = now;
    const sy = window.scrollY,
      hid = covers.some((c) => c[0] <= sy && c[1] >= sy + innerHeight - 1),
      H = V.H,
      still = calm.matches;
    if (still || hid) {
      if (ys !== sy) {
        ys = sy;
        dirty = Math.max(dirty, 1);
      }
    } else if (Math.abs(sy - ys) > 2.4 * H) {
      ys = sy;
      fade = 0;
    } else {
      ys += (sy - ys) * (1 - Math.exp(-dt * 7.5));
      if (Math.abs(sy - ys) < 0.4) ys = sy;
    }
    mark();
    if (!scene || hid) return;
    if (still) {
      if (!dirty) return;
      dirty--;
      fade = 1;
    } else {
      clock += dt;
      fade = Math.min(1, fade + dt * 1.8);
    }

    const s = sample(ys),
      inEx = ys > Y.p1 + 8 && ys < Y.e1 + 4;
    if (inEx) explore(s, dt);
    else {
      const now = zone === 'story' && CH.find((c) => c.id === mark.a),
        q = still ? 1 : 1 - Math.exp(-dt * 5);
      for (let i = 0; i <= D.lines.length; i++)
        lit[i] += ((now && now.only && !now.only.includes((D.lines[i] || D.future).id) ? 0.36 : 1) - lit[i]) * q;
      s.vis = lit;
    }
    if (!still) {
      mx += (px - mx) * (1 - Math.exp(-dt * 4));
      my += (py - my) * (1 - Math.exp(-dt * 4));
      if (!inEx && zone !== 'dive' && zone !== 'pace') {
        s.az += mx * 0.05 * (1 - s.tun);
        s.el += my * 0.03 * (1 - s.tun);
      }
      if (s.tun > 0.5) {
        s.tx += mx * 0.7;
        s.ty -= my * 0.5;
      }
      s.sheen += clock * 0.055;
      if (zone === 'hero' || zone === 'next') s.az += Math.sin(clock * 0.16) * 0.05;
      const r = (now - t0) / 2900;
      if (r < 1 && zone === 'hero') s.reveal = (1 - Math.pow(1 - r, 2.6)) * 1.1;
    }
    s.gain = ss(0, 1, fade);
    scene.render(s, clock);

    // 叠加在画面上的文字
    drawCore(s, (zone === 'hero' && s.tun < 0.02 && (still || now - t0 > 2500)) || (zone === 'next' && s.f0 === RING));
    drawAxis(s);
    CH.forEach((c) => {
      const o = ss(0.62 * H, 0.3 * H, Math.abs(ys - c.y - 0.06 * H)) * (c.id === 'y1969' ? ss(-0.2 * H, -0.02 * H, ys - c.y) : 1) * fade;
      if (!o && !c.lit) return;
      c.lit = o;
      c.tags.forEach((t) => place(t, o, 0));
    });
    const h = inEx && ex.hit && ex.hit.x !== undefined ? ex.fw : 0;
    if (h > 0.01)
      place(
        { e: hitTag, x: ex.hit.x, z: ex.hit.z, y: scene.groundY(ex.hit.x, ex.hit.z) + 0.12 + ex.l * (ex.hit.t - 1969) * UP, w: hitTag.offsetWidth },
        h,
        0,
      );
    else hitTag.style.opacity = 0;
    layers.forEach((t) => {
      t.y = (t.year - 1969) * UP * ex.l;
      const o = inEx && s.f1 === MAP ? ss(0.5, 1, ex.l) * (ex.T - DUR >= t.year ? 1 : 0.25) : 0;
      if (o) place(t, o);
      else t.e.style.opacity = 0;
    });
    if (zone === 'next' && s.f1 === RING) {
      const p = scene.ringWorld(2027, 0.62, 2.7, s);
      place({ e: nextTag, x: p[0], y: p[1], z: p[2], w: nextTag.offsetWidth }, ss(0.93, 1, s.f0 === RING ? 1 : s.mix));
    } else nextTag.style.opacity = 0;
    if (zone === 'story') {
      roll(odo.k, fmtKm(kmAt(s.T)));
      set(odo.y, String(clamp(Math.floor(s.T - DUR + 0.001), 1965, 2026)));
      set(odo.l, String(linesAt(s.T)));
    }
    const od = ss(Y.d0 - 0.12 * H, Y.d0 + 0.2 * H, ys) * (1 - ss(Y.d1 - 1.24 * H, Y.d1 - 1.02 * H, ys));
    dpin.style.opacity = od;
    if (od) {
      const y = still ? 1969 : clamp(Math.floor(scene.yearAtZ(s.tz + s.d)), 1969, 2026);
      roll(dy, String(y));
      set(dc, fmtKm(kmYear(y)) + ' 公里 · ' + capOf(y));
    }

    // 画面卡顿时降低分辨率
    if (!window.METRO_LOCK && raw < 400 && now - t0 > 1500) {
      slow = slow * 0.95 + raw * 0.05;
      if (++seen > 45 && slow > 27 && scene.scale > 0.5) {
        scene.scale = Math.max(0.5, scene.scale * 0.8);
        seen = 0;
        slow = 16;
      }
    }
  }
  function place(t, o) {
    if (!t.w) t.w = t.e.offsetWidth;
    const p = scene.project(t.x, t.y, t.z);
    if (!p || p.w < 0.2) {
      t.e.style.opacity = 0;
      return;
    }
    const left = p.x + t.w > V.W - (V.desk ? 130 : 6);
    t.e.classList.toggle('l', left);
    t.e.style.opacity = o;
    put(t.e, left ? p.x - t.w + 5 : p.x - 5, p.y - 13);
  }
  function mark() {
    const H = V.H,
      z =
        ys < Y.d0 - 0.35 * H
          ? 'hero'
          : ys < Y.d1 - 0.9 * H
            ? 'dive'
            : ys < CH[0].y - 0.62 * H
              ? 'before'
              : ys < Y.p0 - 0.4 * H
                ? 'story'
                : ys < Y.p1
                  ? 'pace'
                  : ys < Y.e0 - 0.5 * H
                    ? 'cover'
                    : ys < Y.e1 - 0.5 * H
                      ? 'explore'
                      : ys < Y.n0 - H
                        ? 'cover2'
                        : 'next';
    if (z !== zone) {
      zone = z;
      root.dataset.zone = z;
    }
    let a = stops[0][0];
    for (const st of stops) if (st[1] <= ys + 0.42 * H) a = st[0];
    if (mark.a !== a) {
      mark.a = a;
      rails.forEach((r) => {
        const on = r.hash === '#' + a;
        r.classList.toggle('on', on);
        on ? r.setAttribute('aria-current', 'true') : r.removeAttribute('aria-current');
      });
      CH.forEach((c) => {
        const on = c.id === a;
        c.node.classList.toggle('on', on);
        if (on) root.style.setProperty('--ac', hex(c.c));
      });
    }
  }

  /* ---------- 跳转 ---------- */
  function jump(id, quiet) {
    const e = document.getElementById(id);
    if (!e) return;
    const c = CH.find((k) => k.id === id),
      H = V.H;
    const y =
      id === 'top'
        ? 0
        : c
          ? c.y + 0.02 * H
          : id === 'dive'
            ? Y.d0 + 0.16 * H
            : id === 'pace'
              ? Y.p0 + 0.62 * H
              : id === 'next'
                ? Y.n0 + (V.desk ? 0.47 : 0.46) * H
                : id === 'before'
                  ? Y.b0 + 0.12 * H
                  : top(e);
    window.scrollTo(0, Math.max(0, y));
    root.classList.remove('nav');
    $('#menu').setAttribute('aria-expanded', 'false');
    if (quiet) return;
    try {
      history.replaceState(null, '', '#' + id);
    } catch (_) {
      /* 沙盒里不可用，忽略 */
    }
    if (id !== 'explore') {
      e.setAttribute('tabindex', '-1');
      e.style.outline = 'none';
      e.focus({ preventScroll: true });
    }
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const id = a.hash.slice(1);
    if (id === 'dive' && !calm.matches) {
      window.scrollTo({ top: Y.d0 + 0.2 * V.H, behavior: 'smooth' });
      return;
    }
    jump(id === 'dive' ? 'before' : id);
  });
  $('#menu').addEventListener('click', () => {
    const on = root.classList.toggle('nav');
    $('#menu').setAttribute('aria-expanded', String(on));
    set($('#menu'), on ? '关闭' : '年份');
  });
  new MutationObserver(() => {
    if (!root.classList.contains('nav')) set($('#menu'), '年份');
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      root.classList.remove('nav');
      $('#menu').setAttribute('aria-expanded', 'false');
    }
  });
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch') return;
      px = (e.clientX / innerWidth) * 2 - 1;
      py = (e.clientY / innerHeight) * 2 - 1;
    },
    { passive: true },
  );

  /* ---------- 启动 ---------- */
  let bw = 0,
    bh = 0;
  function relayout(force) {
    const w = innerWidth,
      h = document.body.scrollHeight;
    if (!force && w === bw && Math.abs(h - bh) < 4) return;
    bw = w;
    bh = h;
    build();
    CH.forEach((c) =>
      c.tags.forEach((t) => {
        t.w = 0;
      }),
    );
    poke();
  }
  readYear();
  build();
  relayout(true);
  ys = window.scrollY;
  const first = decodeURIComponent(location.hash.slice(1));
  if (first && document.getElementById(first)) {
    jump(first, true);
    ys = window.scrollY;
    t0 = -1e5;
  }
  new ResizeObserver(() => relayout()).observe(document.body);
  window.addEventListener('resize', () => relayout(true));
  calm.addEventListener('change', () => relayout(true));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => relayout(true));
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(raf);
    if (!document.hidden) {
      lastT = performance.now();
      raf = requestAnimationFrame(frame);
    }
  });
  raf = requestAnimationFrame((t) => {
    lastT = t;
    frame(t);
  });
  // 测试用：页面加载前设 window.METRO_LOCK，画质不自动降，并露出内部状态
  if (window.METRO_LOCK)
    window.METRO_TEST = {
      build,
      sample,
      get Y() {
        return Y;
      },
      get K() {
        return K;
      },
      CH,
      ex,
      get scene() {
        return scene;
      },
    };
})();
