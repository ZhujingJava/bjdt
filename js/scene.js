/* 北京地铁年轮：WebGL2 场景（无第三方依赖）
 *
 * 全部轨道被切成几千段小线段，每一段同时记着三个位置：
 *   RING 年轮：按通车先后卷成螺旋（uTun=0 是圆盘，uTun=1 拉长成隧道）
 *   MAP  线网：轨道在城市里的真实位置（1 单位 = 1 公里，原点天安门，x 向东，z 向南）
 *   BARS 柱图：按年份摞起来，一根细线 1 公里
 * 顶点着色器在两种位置之间插值，所以三种形态之间的变形，用的是同一批轨道。
 */
(function () {
  'use strict';

  const RING = 0,
    MAP = 1,
    BARS = 2;
  const TAU = Math.PI * 2;
  const G = { disc: 20, tun: 5.4, len: 230, z0: 400, axis: 7, turns: 72, y0: 1969, y1: 2027, ex: 3.2, lift: 0.62 };

  /* ---------- 小型矩阵库（列主序） ---------- */
  const M4 = {
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
    persp(fovy, asp, n, f, ox, oy) {
      const t = 1 / Math.tan(fovy / 2);
      return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, -ox, -oy, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]);
    },
    look(e, c) {
      let z = [e[0] - c[0], e[1] - c[1], e[2] - c[2]],
        l = Math.hypot(...z) || 1;
      z = z.map((v) => v / l);
      let x = [z[2], 0, -z[0]];
      l = Math.hypot(...x) || 1;
      x = x.map((v) => v / l);
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const d = (v) => -(v[0] * e[0] + v[1] * e[1] + v[2] * e[2]);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, d(x), d(y), d(z), 1]);
    },
    trs(tx, ty, tz, rx, s) {
      const c = Math.cos(rx),
        n = Math.sin(rx);
      return new Float32Array([s, 0, 0, 0, 0, s * c, s * n, 0, 0, -s * n, s * c, 0, tx, ty, tz, 1]);
    },
    apply(m, x, y, z) {
      return [
        m[0] * x + m[4] * y + m[8] * z + m[12],
        m[1] * x + m[5] * y + m[9] * z + m[13],
        m[2] * x + m[6] * y + m[10] * z + m[14],
        m[3] * x + m[7] * y + m[11] * z + m[15],
      ];
    },
  };

  const dec = (d) => {
    const [y, m, k] = d.split('-').map(Number);
    return y + (m - 1) / 12 + (k - 1) / 372;
  };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  /* ---------- 地形 ---------- */
  function terrain(dem) {
    const bin = atob(dem.b64),
      n = dem.n,
      h = new Float32Array(n * n);
    for (let i = 0; i < h.length; i++) {
      const v = bin.charCodeAt(i) / 255;
      h[i] = v * v * dem.max;
    }
    const at = (x, north) => {
      const u = Math.min(n - 1.001, Math.max(0, ((x - dem.x0) / (dem.x1 - dem.x0)) * (n - 1))),
        v = Math.min(n - 1.001, Math.max(0, ((north - dem.y0) / (dem.y1 - dem.y0)) * (n - 1)));
      const i = u | 0,
        j = v | 0,
        a = u - i,
        b = v - j;
      return (h[j * n + i] * (1 - a) + h[j * n + i + 1] * a) * (1 - b) + (h[(j + 1) * n + i] * (1 - a) + h[(j + 1) * n + i + 1] * a) * b;
    };
    const lift = (m) => (Math.max(0, m - 45) / 1000) * G.ex;
    return { n, h, at, y: (x, z) => lift(at(x, -z)), lift, dem };
  }

  /* ---------- 把线路切成带三种位置的线段 ---------- */
  function buildTrack(D, T) {
    const all = D.lines.concat([D.future]),
      runs = [];
    all.forEach((l, li) => {
      let s0 = 0;
      l.secs.forEach((s, si) => {
        const q = s[5],
          p = [[q[0] / 100, -q[1] / 100]];
        for (let i = 2; i < q.length; i += 2) {
          const a = p[p.length - 1];
          p.push([a[0] + q[i] / 100, a[1] - q[i + 1] / 100]);
        }
        let len = 0;
        const cum = [0];
        for (let i = 1; i < p.length; i++) {
          len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
          cum.push(len);
        }
        const o = { li, si, t: s[2] ? dec(s[2]) : 2026.995, flag: s[6] || 0, p, cum, len, s0 };
        s0 += len;
        const last = runs[runs.length - 1];
        if (o.t < 1970 && runs.p1) {
          runs.p1.secs.push(o);
          return;
        } // 一期工程连成一根线
        const run = { t: o.t, li, si, secs: [o] };
        if (o.t < 1970) runs.p1 = run;
        runs.push(run);
      });
    });
    runs.sort((a, b) => a.t - b.t || a.li - b.li || a.si - b.si);

    // 每个方向上线路伸出多远，用来给年轮塑形
    const reach = new Float32Array(72).fill(4);
    runs.forEach(
      (r) =>
        r.t < 2026.9 &&
        r.secs.forEach((s) =>
          s.p.forEach(([x, z]) => {
            const b = Math.floor(((Math.atan2(-z, x) / TAU + 1) % 1) * 72) % 72;
            reach[b] = Math.max(reach[b], Math.hypot(x, z));
          }),
        ),
    );
    const soft = new Float32Array(72);
    let mean = 0;
    for (let i = 0; i < 72; i++) {
      let a = 0,
        w = 0;
      for (let k = -12; k <= 12; k++) {
        const g = Math.exp((-k * k) / 32);
        a += reach[(i + k + 72) % 72] * g;
        w += g;
      }
      soft[i] = a / w;
      mean += soft[i] / 72;
    }
    const bulge = (th) => {
      const u = ((((th / TAU) % 1) + 1) % 1) * 72,
        i = u | 0,
        f = u - i;
      return (soft[i % 72] * (1 - f) + soft[(i + 1) % 72] * f) / mean - 1;
    };

    const total = runs.reduce((a, r) => a + (r.t < 2026.9 ? r.secs.reduce((x, s) => x + s.len, 0) : 0), 0);
    const yearKm = {};
    runs.forEach((r) => {
      const y = Math.floor(r.t);
      yearKm[y] = (yearKm[y] || 0) + r.secs.reduce((x, s) => x + s.len, 0);
    });

    // 年与年之间留一道缝；停顿越久，缝越宽
    let prev = null,
      g = 0;
    runs.forEach((r) => {
      if (prev !== null && r.t - prev > 0.02) {
        const dy = r.t - prev;
        g += (Math.floor(r.t) === Math.floor(prev) ? 0.15 : Math.min(2.1, 0.42 + 0.11 * dy)) / G.turns;
      }
      r.gap = g;
      prev = r.t;
    });
    const gapAll = runs.filter((r) => r.t < 2026.9).pop().gap,
      R0 = 0.05;

    const ringAt = (c, gap, yv) => {
      const rb = Math.sqrt(R0 * R0 + ((1 - R0 * R0) * c) / total),
        th = TAU * G.turns * rb;
      let r = rb * (1 - gapAll) + gap;
      r *= 1 + 0.15 * Math.pow(Math.min(r, 1), 1.25) * bulge(th) + 0.01 * Math.sin(3 * th + 7 * r) + 0.006 * Math.sin(5 * th - 9 * r + 1.7);
      return [r, th, (G.y1 - yv) / (G.y1 - G.y0)];
    };

    const F = 29,
      out = [],
      marks = {};
    let c = 0;
    const inYear = {};
    runs.forEach((run) => {
      const head = run.secs[0],
        tail = run.secs[run.secs.length - 1],
        far = (q) => Math.hypot(q[0], q[1]);
      const rev = far(head.p[0]) > far(tail.p[tail.p.length - 1]); // 总是从靠城里的一头往外长
      const secs = rev ? run.secs.slice().reverse() : run.secs,
        L = secs.reduce((a, s) => a + s.len, 0);
      const year = Math.floor(run.t),
        max = run.t < 1988 ? 0.07 : run.t < 2004 ? 0.14 : 0.26;
      let a = 0;
      secs.forEach((s) => {
        const col = rgb(all[s.li].g),
          n = s.p.length;
        for (let e = 0; e < n - 1; e++) {
          const i = rev ? n - 1 - e : e,
            j = rev ? i - 1 : i + 1,
            A = s.p[i],
            B = s.p[j],
            d = Math.hypot(B[0] - A[0], B[1] - A[1]),
            m = Math.max(1, Math.ceil(d / max));
          for (let k = 0; k < m; k++) {
            const f0 = k / m,
              f1 = (k + 1) / m,
              ax = A[0] + (B[0] - A[0]) * f0,
              az = A[1] + (B[1] - A[1]) * f0,
              bx = A[0] + (B[0] - A[0]) * f1,
              bz = A[1] + (B[1] - A[1]) * f1,
              dl = d / m;
            const y0 = inYear[year] || 0,
              y1 = y0 + dl,
              yk = yearKm[year];
            const ra = ringAt(c, run.gap, year + (y0 / yk) * 0.97),
              rb = ringAt(c + dl, run.gap, year + (y1 / yk) * 0.97);
            const st = Math.floor((y0 + y1) / 2),
              xa = Math.max(0, y0 - st),
              xb = Math.min(1, y1 - st);
            const sa = s.s0 + s.cum[i] + (s.cum[j] - s.cum[i]) * f0,
              sb = s.s0 + s.cum[i] + (s.cum[j] - s.cum[i]) * f1;
            out.push(
              ra[0],
              ra[1],
              ra[2],
              rb[0],
              rb[1],
              rb[2],
              ax,
              T.y(ax, az) + 0.1,
              az,
              sa,
              bx,
              T.y(bx, bz) + 0.1,
              bz,
              sb,
              year - G.y0 + 0.09 + xa * 0.82,
              st + 0.5,
              year - G.y0 + 0.09 + xb * 0.82,
              st + 0.5,
              run.t,
              s.li,
              s.flag,
              0,
              a / L,
              (a + dl) / L,
              c / total,
              (c + dl) / total,
              col[0],
              col[1],
              col[2],
            );
            c += dl;
            a += dl;
            inYear[year] = y1;
          }
        }
      });
      marks[year] = marks[year] || { c0: c - L, gap: run.gap };
      marks[year].c1 = c;
      marks[year].gap1 = run.gap;
    });
    const nTrack = out.length / F;
    // 隧道里的年份环：每年一圈
    for (let y = G.y0; y <= G.y1 - 1; y++)
      for (let k = 0; k < 64; k++) {
        const z = (G.y1 - y) / (G.y1 - G.y0),
          t0 = (k / 64) * TAU,
          t1 = ((k + 1) / 64) * TAU;
        out.push(1, t0, z, 1, t1, z, 0, -99, 0, 0, 0, -99, 0, 0, 0, 0, 0, 0, 0, 39, 5, 0, 0, 0, 0, 0, 0.62, 0.7, 0.78);
      }
    const ringPoint = (year, f, th) => {
      // 圆盘上某一年、某一方向的点，给标注用
      const m = marks[year],
        cc = m.c0 + (m.c1 - m.c0) * f,
        gap = m.gap + (m.gap1 - m.gap) * f,
        rb = Math.sqrt(R0 * R0 + ((1 - R0 * R0) * cc) / total);
      let r = rb * (1 - gapAll) + gap;
      r *= 1 + 0.15 * Math.pow(Math.min(r, 1), 1.25) * bulge(th) + 0.01 * Math.sin(3 * th + 7 * r) + 0.006 * Math.sin(5 * th - 9 * r + 1.7);
      return [r, th];
    };
    return { data: new Float32Array(out), F, nTrack, nAll: out.length / F, total, yearKm, ringPoint, red: rgb(D.lines[0].g) };
  }

  /* ---------- 着色器 ---------- */
  const VS_TRACK = `#version 300 es
precision highp float;
layout(location=0) in vec2 aC; layout(location=1) in vec3 aRA; layout(location=2) in vec3 aRB; layout(location=3) in vec4 aMA; layout(location=4) in vec4 aMB;
layout(location=5) in vec4 aBar; layout(location=6) in vec4 aMeta; layout(location=7) in vec4 aU; layout(location=8) in vec3 aCol;
uniform mat4 uVP,uRing,uBar; uniform vec2 uRes; uniform vec4 uRg,uF,uS,uL,uW,uK; uniform vec3 uRed; uniform vec4 uX; uniform vec4 uSh; uniform float uGh; uniform float uVis[40];
flat out vec4 vSeg,vPar,vSU; flat out vec3 vCol; flat out vec2 vD;
const float PI=3.14159265;
vec3 ringP(vec3 p,float flag){
  float th=p.y+uL.w*p.z*uL.z, R=mix(p.x*uRg.x,flag>4.5?uRg.y*1.24:uRg.y,uL.z), z=mix(-(1.-p.x)*(1.-p.x)*uRg.w,-p.z*uRg.z,uL.z);
  return (uRing*vec4(R*cos(th),R*sin(th),z,1.)).xyz;
}
vec3 form(float f,vec3 r,vec4 m,vec2 b,float t,float flag){
  if(f<.5) return ringP(r,flag);
  if(f<1.5) return vec3(m.x,m.y+uL.x*(t-1969.)*${G.lift.toFixed(3)},m.z);
  return (uBar*vec4(b,0.,1.)).xyz;
}
float ez(float x){ x=clamp(x,0.,1.); return x*x*x*(x*(x*6.-15.)+10.); }
void main(){
  float t=aMeta.x, flag=aMeta.z, T=uS.x; gl_Position=vec4(3.,3.,0.,1.); vSeg=vPar=vSU=vec4(0.); vCol=vec3(0.); vD=vec2(0.);
  float laid=flag>3.5?1.:(T-t)/uS.y, gh=0.; if(laid<=0.){ if(uGh<.01||t>1970.) return; laid=1.; gh=1.; }   // gh：一期工程开建前的规划虚线
  if(flag<4.5 && aU.z>uS.z) return;
  float kA=uX.x>.5?aU.x:min(aU.z,1.), kB=uX.x>.5?aU.y:min(aU.w,1.), same=abs(uF.x-uF.y)<.1?1.:0.;
  float mA=ez(uF.z*(1.+uF.w)-uF.w*kA), mB=ez(uF.z*(1.+uF.w)-uF.w*kB); if(same>.5){ mA=1.; mB=1.; }
  vec3 A=form(uF.y,aRA,aMA,aBar.xy,t,flag), B=form(uF.y,aRB,aMB,aBar.zw,t,flag);
  if(same<.5){
    A=mix(form(uF.x,aRA,aMA,aBar.xy,t,flag),A,mA); B=mix(form(uF.x,aRB,aMB,aBar.zw,t,flag),B,mB);
    A+=uL.y*sin(PI*mA)*vec3(sin(kA*41.+1.),1.+.6*sin(kA*27.),cos(kA*33.)); B+=uL.y*sin(PI*mB)*vec3(sin(kB*41.+1.),1.+.6*sin(kB*27.),cos(kB*33.));
  }
  float m=.5*(mA+mB), isMap=mix(float(uF.x>.5&&uF.x<1.5),float(uF.y>.5&&uF.y<1.5),m), isRing=mix(float(uF.x<.5),float(uF.y<.5),m);
  vec4 a=uVP*vec4(A,1.), b=uVP*vec4(B,1.); const float nw=.12;
  if(a.w<nw&&b.w<nw) return;
  if(a.w<nw) a=mix(a,b,(nw-a.w)/(b.w-a.w)); else if(b.w<nw) b=mix(b,a,(nw-b.w)/(a.w-b.w));
  vec2 pa=a.xy/a.w*.5*uRes, pb=b.xy/b.w*.5*uRes, d=pb-pa; float len=length(d); vec2 dir=len>1e-3?d/len:vec2(1.,0.), nr=vec2(-dir.y,dir.x);
  float ww=isRing*uW.x+isMap*uW.y+(1.-isRing-isMap)*uW.z; if(flag>4.5) ww*=.32;
  float wa=ww*uW.w/a.w, wb=ww*uW.w/b.w, I=min(1.,max(wa,wb)/uK.x); wa=clamp(wa,uK.x,uX.y); wb=clamp(wb,uK.x,uX.y);
  float age=T-t; if(flag<3.5) I*=mix(uK.y,1.,1.-smoothstep(uK.z*.55,uK.z,age));
  I*=uVis[int(aMeta.y+.5)];
  if(uK.w>0.&&(flag<.5||flag>3.5)) I*=1.-.86*uK.w;
  float split=smoothstep(1987.9,1988.1,T)*isMap; if(flag>2.5&&flag<3.5) I*=1.-split;
  if(flag>3.5&&flag<4.5) I*=uX.z; if(gh>.5) I*=uGh;
  if(flag>4.5) I*=uL.z*.5*exp(-max(a.w-4.,0.)*.012)*smoothstep(1.,5.,a.w);
  I*=mix(1.,smoothstep(.2,2.2,min(a.w,b.w))*(.25+.75*exp(-max(a.w-10.,0.)*.0085)),uL.z*isRing);          // 隧道里远处变暗
  if(isRing>.01&&flag<3.5){                                                   // 圆盘像唱片一样只在几个方向上反光
    float th=aRA.y, a0=uSh.x+aRA.x*uSh.w, l1=pow(abs(cos(th-a0)),uSh.y), l2=pow(abs(cos(th-a0-1.05)),uSh.y*2.2), l3=pow(abs(cos(th-a0+.62)),uSh.y*4.);
    float sh=uSh.z+(1.-uSh.z)*min(1.25,l1+.42*l2+.24*l3); I*=mix(1.,sh,isRing*(1.-uL.z));
  }
  if(I<.004) return;
  float ex=max(wa,wb)*4.2+2.; vec2 p=(aC.x<.5?pa-dir*ex:pb+dir*ex)+nr*aC.y*ex;
  gl_Position=vec4(p/(.5*uRes),0.,1.); vSeg=vec4(pa,pb); vPar=vec4(wa,wb,I,gh>.5?4.:flag); vSU=vec4(aU.x,aU.y,laid,ex);
  vCol=(flag>1.5&&flag<2.5)?mix(uRed,aCol,split):aCol; vD=mix(vec2(aMA.w,aMB.w),flag>3.5&&flag<4.5?vec2(aRA.y,aRB.y)*9.93:aU.zw*uX.w,isRing);   // 虚线按角度对齐，一圈 24 段
}`;
  const FS_TRACK = `#version 300 es
precision highp float;
flat in vec4 vSeg,vPar,vSU; flat in vec3 vCol; flat in vec2 vD; uniform vec2 uRes; uniform vec4 uS,uPl; out vec4 o;
void main(){
  vec2 p=gl_FragCoord.xy-.5*uRes,a=vSeg.xy,ab=vSeg.zw-a; float q=clamp(dot(p-a,ab)/max(dot(ab,ab),1e-4),0.,1.);
  float d=length(p-a-ab*q),w=mix(vPar.x,vPar.y,q),u=mix(vSU.x,vSU.y,q),I=vPar.z,s=mix(vD.x,vD.y,q),head=0.;
  if(vSU.z<1.){ if(u>vSU.z) discard; head=exp(-(vSU.z-u)*24.); }
  float core=1.-smoothstep(max(w-.65,0.),w+.65,d), fade=max(0.,1.-d/vSU.w), halo=exp(-d/(w*1.5+.6))*.30*fade*fade;
  if(vPar.w>3.5&&vPar.w<4.5){ float h=fract(s/2.6-uS.w*.35); float k=smoothstep(.0,.08,h)*(1.-smoothstep(.52,.6,h)); core*=.12+.88*k; halo*=.4+.6*k; }
  vec3 c=vCol*I*(core+halo);
  if(uPl.x>0.&&vPar.w<4.5){
    float f1=fract((s-uS.w*uPl.y)/uPl.z), f2=fract((-s-uS.w*uPl.y)/uPl.z+.43), tr=max(exp(-(1.-f1)*uPl.z/uPl.w),exp(-(1.-f2)*uPl.z/uPl.w));
    c+=mix(vCol,vec3(1.),.72)*tr*uPl.x*I*(core+halo*1.2);
  }
  c+=mix(vCol,vec3(1.),.65)*head*(core*1.6+halo*1.6);
  o=vec4(c,1.);
}`;
  const VS_PT = `#version 300 es
precision highp float;
layout(location=0) in vec4 aP; layout(location=1) in vec4 aCol; uniform mat4 uVP; uniform vec4 uA,uB2; uniform float uVis[40]; out vec4 vC; out float vN;
void main(){
  float age=uA.x-aP.w; gl_Position=vec4(3.,3.,0.,1.); gl_PointSize=1.; vC=vec4(0.); vN=0.; if(age<.12) return;
  int li=int(aCol.w+.5); vec4 c=uVP*vec4(aP.x,aP.y+uB2.x*(aP.w-1969.)*${G.lift.toFixed(3)},aP.z,1.); if(c.w<.2) return;
  float pop=exp(-max(age-.12,0.)*5.), sz=clamp(uA.y*uA.z/c.w,uB2.y,uB2.z)*(1.+1.4*pop);
  gl_Position=c; gl_PointSize=sz; float rec=1.-smoothstep(uB2.w*.55,uB2.w,age);
  vC=vec4(aCol.rgb,uA.w*uVis[li]*mix(.42,1.,rec)*smoothstep(.12,.2,age)); vN=sz;
}`;
  const FS_PT = `#version 300 es
precision highp float; in vec4 vC; in float vN; out vec4 o;
void main(){ float r=length(gl_PointCoord-.5)*vN, R=vN*.5; float disc=1.-smoothstep(R-1.2,R-.2,r), inner=1.-smoothstep(R*.42,R*.42+1.,r); o=vec4(mix(vC.rgb*.95,vec3(1.),inner)*disc*vC.a,1.); }`;
  const VS_TER = `#version 300 es
precision highp float; layout(location=0) in vec3 aP; uniform mat4 uVP; out vec3 vW; out float vH;
void main(){ vH=aP.z; vW=vec3(aP.x,max(0.,aP.z-45.)*.001*${G.ex.toFixed(2)},-aP.y); gl_Position=uVP*vec4(vW,1.); }`;
  const FS_TER = `#version 300 es
precision highp float; in vec3 vW; in float vH; uniform vec4 uE; uniform vec3 uTint; out vec4 o;
float iso(float v){ float w=fwidth(v); return (1.-smoothstep(.35,1.35,abs(fract(v-.5)-.5)/max(w,1e-5)))*smoothstep(.55,.12,w); }
void main(){
  float r=length((vW.xz-vec2(6.,-8.))/vec2(78.,70.)), edge=1.-smoothstep(.62,1.,r);
  float hill=smoothstep(70.,190.,vH), minor=iso(vH/100.)*.34, major=iso(vH/500.)*.8;
  vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); float lam=clamp(dot(n,normalize(vec3(-.55,.5,.45)))*(n.y<0.?-1.:1.),0.,1.);
  vec3 c=mix(vec3(.62,.72,.80),uTint,.22)*(max(minor,major)*hill*(.35+.65*smoothstep(80.,1400.,vH)))*.62;
  c+=mix(vec3(.30,.38,.46),uTint,.25)*hill*(.045+.13*pow(lam,1.6))*(.4+.6*smoothstep(100.,1500.,vH));
  vec2 g=vW.xz/10.,gw=fwidth(g),f=abs(fract(g-.5)-.5); float arm=.045; vec2 ln=1.-smoothstep(vec2(.4),vec2(1.4),f/gw);
  float plus=max(ln.x*step(f.y,arm),ln.y*step(f.x,arm)); c+=vec3(.55,.62,.70)*plus*(1.-hill)*.30*smoothstep(.5,.06,max(gw.x,gw.y));
  o=vec4(c*edge*uE.x,1.);
}`;
  const VS_FULL = `#version 300 es
out vec2 v; void main(){ v=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(v*2.-1.,0.,1.); }`;
  const FS_DOWN = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D uT; uniform vec2 uH; uniform float uTh; out vec4 o;
void main(){ vec3 s=texture(uT,v).rgb*4.+texture(uT,v-uH).rgb+texture(uT,v+uH).rgb+texture(uT,v+vec2(uH.x,-uH.y)).rgb+texture(uT,v-vec2(uH.x,-uH.y)).rgb; s/=8.; if(uTh>0.){ float l=max(s.r,max(s.g,s.b)); s*=smoothstep(uTh*.4,uTh*1.6,l); } o=vec4(s,1.); }`;
  const FS_UP = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D uT; uniform vec2 uH; out vec4 o;
void main(){ vec3 s=texture(uT,v+vec2(-uH.x*2.,0.)).rgb+texture(uT,v+vec2(uH.x*2.,0.)).rgb+texture(uT,v+vec2(0.,uH.y*2.)).rgb+texture(uT,v-vec2(0.,uH.y*2.)).rgb+2.*(texture(uT,v+vec2(-uH.x,uH.y)).rgb+texture(uT,v+uH).rgb+texture(uT,v+vec2(uH.x,-uH.y)).rgb+texture(uT,v-uH).rgb); o=vec4(s/12.,1.); }`;
  const FS_OUT = `#version 300 es
precision highp float; in vec2 v; uniform sampler2D uT,uG; uniform vec4 uQ; uniform vec3 uAu; uniform vec4 uC; out vec4 o;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){
  vec2 q=(v-.5)*vec2(uQ.x,1.), dir=(v-.5)*uQ.w; vec3 s=texture(uT,v).rgb;
  if(uQ.w>0.){ s.r=max(s.r*.4,texture(uT,v+dir).r); s.b=max(s.b*.4,texture(uT,v-dir).b); }
  vec3 b=texture(uG,v).rgb; float tm=uQ.y;
  vec3 bg=mix(vec3(.026,.032,.040),vec3(.013,.017,.023),smoothstep(.05,1.05,length(q-uC.xy)));
  float a1=exp(-dot(q-uC.xy-vec2(.22*sin(tm*.07),.12*cos(tm*.09)),q-uC.xy-vec2(.22*sin(tm*.07),.12*cos(tm*.09)))*2.4);
  float a2=exp(-pow(length((q-vec2(-.55+.16*sin(tm*.05),-.62))*vec2(.8,1.3)),2.)*2.2);
  bg+=uAu*(a1*.062+a2*.034)+vec3(.05,.08,.13)*a2*.30*(.6+.4*sin(tm*.11));
  vec3 c=s+b*uQ.z; float m=max(c.r,max(c.g,c.b)); c/=1.+max(0.,m-.86)*.80; c+=vec3(1.)*smoothstep(1.9,4.2,m)*.28;
  c=(bg*(1.-clamp(m,0.,1.)*.75)+c)*uC.z; c*=1.-.32*smoothstep(.55,1.35,length(q));
  o=vec4(c+(h(gl_FragCoord.xy+fract(tm)*61.)-.5)*.016,1.);
}`;

  /* ---------- 场景 ---------- */
  function createScene(canvas, D, opt) {
    opt = opt || {};
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    const T = terrain(D.dem),
      K = buildTrack(D, T);

    const prog = (vs, fs) => {
      const p = gl.createProgram();
      for (const [t, s] of [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ]) {
        const o = gl.createShader(t);
        gl.shaderSource(o, s);
        gl.compileShader(o);
        if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
        gl.attachShader(p, o);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {},
        n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const a = gl.getActiveUniform(p, i);
        u[a.name.replace('[0]', '')] = gl.getUniformLocation(p, a.name);
      }
      return { p, u };
    };
    const P = {
      track: prog(VS_TRACK, FS_TRACK),
      pt: prog(VS_PT, FS_PT),
      ter: prog(VS_TER, FS_TER),
      down: prog(VS_FULL, FS_DOWN),
      up: prog(VS_FULL, FS_UP),
      out: prog(VS_FULL, FS_OUT),
    };
    const buf = (d, t) => {
      const b = gl.createBuffer();
      gl.bindBuffer(t || gl.ARRAY_BUFFER, b);
      gl.bufferData(t || gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
      return b;
    };

    // 轨道
    const quad = buf(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1])),
      inst = buf(K.data),
      sizes = [3, 3, 4, 4, 4, 4, 4, 3];
    const trackVAO = (first) => {
      const v = gl.createVertexArray();
      gl.bindVertexArray(v);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      let off = first * K.F * 4;
      sizes.forEach((n, i) => {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, n, gl.FLOAT, false, K.F * 4, off);
        gl.vertexAttribDivisor(i + 1, 1);
        off += n * 4;
      });
      return v;
    };
    const vTrack = trackVAO(0),
      vFrame = trackVAO(K.nTrack);

    // 车站
    const pts = [];
    D.lines.forEach((l, li) => {
      const c = rgb(l.g);
      l.st.forEach((s) => {
        if (!s[4]) return;
        const x = s[2] / 100,
          z = -s[3] / 100;
        pts.push(x, T.y(x, z) + 0.12, z, dec(s[4]), c[0], c[1], c[2], li);
      });
    });
    const vPt = gl.createVertexArray();
    gl.bindVertexArray(vPt);
    buf(new Float32Array(pts));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    const nPt = pts.length / 8;

    // 地形网格
    const step = opt.lite ? 2 : 1,
      tn = Math.floor((T.n - 1) / step) + 1,
      tv = new Float32Array(tn * tn * 3),
      ti = new Uint32Array((tn - 1) * (tn - 1) * 6),
      dm = D.dem;
    for (let j = 0, k = 0; j < tn; j++)
      for (let i = 0; i < tn; i++) {
        const a = Math.min(T.n - 1, i * step),
          b = Math.min(T.n - 1, j * step);
        tv[k++] = dm.x0 + ((dm.x1 - dm.x0) * a) / (T.n - 1);
        tv[k++] = dm.y0 + ((dm.y1 - dm.y0) * b) / (T.n - 1);
        tv[k++] = T.h[b * T.n + a];
      }
    for (let j = 0, k = 0; j < tn - 1; j++)
      for (let i = 0; i < tn - 1; i++) {
        const a = j * tn + i;
        ti[k++] = a;
        ti[k++] = a + 1;
        ti[k++] = a + tn;
        ti[k++] = a + 1;
        ti[k++] = a + tn + 1;
        ti[k++] = a + tn;
      }
    const vTer = gl.createVertexArray();
    gl.bindVertexArray(vTer);
    buf(tv);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    buf(ti, gl.ELEMENT_ARRAY_BUFFER);
    const vNone = gl.createVertexArray();
    gl.bindVertexArray(null);

    // 渲染目标
    let W = 0,
      H = 0,
      scale = opt.scale || 1,
      fbo = null,
      mips = [];
    const target = (w, h, depth) => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, hdr ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
      for (const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      let r = null;
      if (depth) {
        r = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r);
      }
      return { t, f, r, w, h };
    };
    const drop = (o) => {
      if (!o) return;
      gl.deleteTexture(o.t);
      gl.deleteFramebuffer(o.f);
      if (o.r) gl.deleteRenderbuffer(o.r);
    };
    function resize(force) {
      const dpr = Math.min(window.devicePixelRatio || 1, opt.maxDpr || 2) * scale,
        w = Math.max(2, Math.round(canvas.clientWidth * dpr)),
        h = Math.max(2, Math.round(canvas.clientHeight * dpr));
      if (w === W && h === H && !force) return;
      W = w;
      H = h;
      canvas.width = w;
      canvas.height = h;
      drop(fbo);
      mips.forEach(drop);
      fbo = target(w, h, true);
      mips = [];
      let a = w,
        b = h;
      for (let i = 0; i < 6; i++) {
        a = Math.max(2, a >> 1);
        b = Math.max(2, b >> 1);
        mips.push(target(a, b, false));
        if (Math.min(a, b) < 12) break;
      }
    }

    const visAll = new Float32Array(40).fill(1),
      cam = { vp: null, focal: 1, eye: [0, 0, 0] };
    const RING_A = M4.trs(0, G.axis, G.z0, 0, 1);

    /* s：一帧的全部状态，见 app.js 的 DEFAULTS */
    function render(s, clock) {
      resize();
      const px = W / canvas.clientWidth,
        ce = Math.cos(s.el),
        eye = [s.tx + s.d * Math.sin(s.az) * ce, s.ty + s.d * Math.sin(s.el), s.tz + s.d * Math.cos(s.az) * ce];
      const fov = (s.fov * Math.PI) / 180,
        vp = M4.mul(M4.persp(fov, W / H, 0.1, 900, s.ox, s.oy), M4.look(eye, [s.tx, s.ty, s.tz])),
        focal = H / 2 / Math.tan(fov / 2);
      cam.vp = vp;
      cam.focal = focal / px;
      cam.eye = eye;
      const ringM = s.ringAt ? M4.trs(s.ringAt[0], s.ringAt[1], s.ringAt[2], s.ringAt[3], s.ringAt[4]) : RING_A,
        vis = s.vis || visAll;

      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.f);
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 1);
      gl.clearDepth(1);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.disable(gl.CULL_FACE);

      if (s.world > 0.004) {
        gl.enable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        const u = P.ter.u;
        gl.useProgram(P.ter.p);
        gl.uniformMatrix4fv(u.uVP, false, vp);
        gl.uniform4f(u.uE, s.world, 0, 0, 0);
        gl.uniform3fv(u.uTint, s.aura);
        gl.bindVertexArray(vTer);
        gl.drawElements(gl.TRIANGLES, ti.length, gl.UNSIGNED_INT, 0);
      }
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
      {
        const u = P.track.u;
        gl.useProgram(P.track.p);
        gl.uniformMatrix4fv(u.uVP, false, vp);
        gl.uniformMatrix4fv(u.uRing, false, ringM);
        const bs = s.bar;
        gl.uniformMatrix4fv(u.uBar, false, new Float32Array([bs[3], 0, 0, 0, 0, bs[4], 0, 0, 0, 0, 1, 0, bs[0], bs[1], bs[2], 1]));
        gl.uniform2f(u.uRes, W, H);
        gl.uniform4f(u.uRg, G.disc, G.tun, G.len, s.bowl);
        gl.uniform4f(u.uF, s.f0, s.f1, s.mix, s.stag);
        gl.uniform4f(u.uS, s.T, s.dur, s.reveal, clock);
        gl.uniform4f(u.uL, s.lift, s.arc, s.tun, s.spin);
        gl.uniform4f(u.uW, s.wRing, (s.wMap * px * s.d) / focal, bs[4] * 0.3, focal);
        gl.uniform4f(u.uK, 0.62 * px, s.dim, s.win, s.part);
        gl.uniform4f(u.uX, s.byU ? 1 : 0, 10 * px, s.fut, K.total);
        gl.uniform3fv(u.uRed, K.red);
        gl.uniform4f(u.uSh, s.sheen, s.shPow, s.shBase, s.shTwist);
        gl.uniform1f(u.uGh, s.ghost || 0);
        gl.uniform4f(u.uPl, s.pulse, s.pv, s.pl, s.pt);
        gl.uniform1fv(u.uVis, vis);
        gl.bindVertexArray(vTrack);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, K.nTrack);
        if (s.tun > 0.01 && s.f1 < 0.5) {
          gl.bindVertexArray(vFrame);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, K.nAll - K.nTrack);
        }
      }
      if (s.sta > 0.01) {
        const u = P.pt.u;
        gl.useProgram(P.pt.p);
        gl.uniformMatrix4fv(u.uVP, false, vp);
        gl.uniform4f(u.uA, s.T, (s.ptw * px * s.d) / focal, focal, s.sta);
        gl.uniform4f(u.uB2, s.lift, 2.2 * px, 13 * px, s.win);
        gl.uniform1fv(u.uVis, vis);
        gl.bindVertexArray(vPt);
        gl.drawArrays(gl.POINTS, 0, nPt);
      }

      // 泛光
      gl.disable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.bindVertexArray(vNone);
      gl.activeTexture(gl.TEXTURE0);
      gl.useProgram(P.down.p);
      gl.uniform1i(P.down.u.uT, 0);
      let src = fbo;
      mips.forEach((m, i) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, m.f);
        gl.viewport(0, 0, m.w, m.h);
        gl.bindTexture(gl.TEXTURE_2D, src.t);
        gl.uniform2f(P.down.u.uH, 0.5 / m.w, 0.5 / m.h);
        gl.uniform1f(P.down.u.uTh, i ? 0 : 0.42);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        src = m;
      });
      gl.useProgram(P.up.p);
      gl.uniform1i(P.up.u.uT, 0);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = mips.length - 1; i > 0; i--) {
        const m = mips[i],
          d = mips[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, d.f);
        gl.viewport(0, 0, d.w, d.h);
        gl.bindTexture(gl.TEXTURE_2D, m.t);
        gl.uniform2f(P.up.u.uH, 0.5 / m.w, 0.5 / m.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);

      // 合成
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      const u = P.out.u;
      gl.useProgram(P.out.p);
      gl.uniform1i(u.uT, 0);
      gl.uniform1i(u.uG, 1);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mips[0].t);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, fbo.t);
      gl.uniform4f(u.uQ, W / H, clock, s.glow, s.warp);
      gl.uniform3fv(u.uAu, s.aura);
      gl.uniform4f(u.uC, (s.ox * 0.5 * W) / H, s.oy * 0.5, s.gain, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    /* 世界坐标 -> CSS 像素；w 是到相机的距离 */
    function project(x, y, z) {
      if (!cam.vp) return null;
      const c = M4.apply(cam.vp, x, y, z);
      return {
        x: ((c[0] / c[3]) * 0.5 + 0.5) * canvas.clientWidth,
        y: (0.5 - (c[1] / c[3]) * 0.5) * canvas.clientHeight,
        w: c[3],
        k: cam.focal / c[3],
      };
    }
    function ringWorld(year, f, th, s) {
      const [r, a] = K.ringPoint(year, f, th),
        z = -(1 - r) * (1 - r) * s.bowl,
        m = s.ringAt ? M4.trs(s.ringAt[0], s.ringAt[1], s.ringAt[2], s.ringAt[3], s.ringAt[4]) : RING_A;
      return M4.apply(m, r * G.disc * Math.cos(a), r * G.disc * Math.sin(a), z);
    }
    return {
      gl,
      G,
      render,
      resize,
      project,
      ringWorld,
      cam,
      groundY: T.y,
      elev: (x, z) => T.at(x, -z),
      yearKm: K.yearKm,
      totalKm: K.total,
      segments: K.nTrack,
      get scale() {
        return scale;
      },
      set scale(v) {
        if (Math.abs(v - scale) > 0.01) {
          scale = v;
          resize(true);
        }
      },
      tunnelZ: (y) => G.z0 - ((G.y1 - y) / (G.y1 - G.y0)) * G.len,
      yearAtZ: (z) => G.y1 - ((G.z0 - z) / G.len) * (G.y1 - G.y0),
    };
  }

  window.MetroScene = { create: createScene, RING, MAP, BARS, dec, rgb, M4 };
})();
