"use strict";
(async () => {
  const DAY = 864e5;
  const NS = "http://www.w3.org/2000/svg";
  const MINUS = "−";
  const WEEKDAY = "日一二三四五六";
  const $ = (s) => document.querySelector(s);

  // ---------- DOM 小工具（資料一律走 textContent） ----------
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "style") n.style.cssText = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c instanceof Node ? c : String(c));
    return n;
  }
  function sv(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  }
  function stext(parent, x, y, str, attrs) {
    const t = sv("text", { x, y, ...attrs }, parent);
    t.textContent = str;
    return t;
  }

  // ---------- 數字格式 ----------
  const nf = new Intl.NumberFormat("zh-TW");
  const fmt = (n) => nf.format(Math.round(n));
  const fx = (n, d) => n.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
  // 先四捨五入再決定正負號，避免出現「+0.00」
  const sign = (n) => (n > 0 ? "+" : n < 0 ? MINUS : "");
  const sfmt = (n) => { const r = Math.round(n); return sign(r) + fmt(Math.abs(r)); };
  const spct = (r, d = 2) => { const v = +(r * 100).toFixed(d); return sign(v) + fx(Math.abs(v), d) + "%"; };
  const spp = (pp, d = 2) => { const v = +pp.toFixed(d); return sign(v) + fx(Math.abs(v), d); };
  const dir = (n) => (n > 0 ? "up" : n < 0 ? "down" : "flat");
  const arrow = (n) => (n > 0 ? "▲" : n < 0 ? "▼" : "");
  const trimZeros = (s) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  function wan(n, d = 1) {
    const a = Math.abs(n);
    if (a >= 1e8) return trimZeros(fx(n / 1e8, 2)) + "億";
    if (a >= 1e4) return trimZeros(fx(n / 1e4, d)) + "萬";
    return fmt(n);
  }
  function money(v) { // 元 → 「2.5 萬」「2,540 萬」「1.27 億」
    if (v >= 1e8) return trimZeros(fx(v / 1e8, 2)) + " 億";
    if (v >= 1e6) return fmt(v / 1e4) + " 萬";
    if (v >= 1e4) return trimZeros(fx(v / 1e4, 1)) + " 萬";
    return fmt(v);
  }
  const dow = (d) => WEEKDAY[new Date(d + "T00:00:00Z").getUTCDay()];
  const dText = (d) => { const [y, m, dd] = d.split("-"); return `${y}/${+m}/${+dd}`; };
  const md = (d) => { const [, m, dd] = d.split("-"); return `${+m}/${+dd}`; };

  // ---------- 資料 ----------
  function levelLabel(lo, hi) {
    if (lo <= 1) return "不足 1 張";
    const a = fmt((lo - 1) / 1000);
    return hi == null ? `${a} 張以上` : `${a}–${fmt(hi / 1000)} 張`;
  }

  // 六個級距群組（索引是 0 起算的集保級距）
  const GROUPS = [
    { name: "零股", range: "不足 1 張", lv: [0] },
    { name: "小額", range: "1–10 張", lv: [1, 2] },
    { name: "中小戶", range: "10–50 張", lv: [3, 4, 5, 6, 7] },
    { name: "中實戶", range: "50–400 張", lv: [8, 9, 10] },
    { name: "大戶", range: "400–1,000 張", lv: [11, 12, 13] },
    { name: "千張大戶", range: "1,000 張以上", lv: [14] },
  ];
  const gColor = (gi) => `var(--g${gi})`;
  const lvGroup = [];
  GROUPS.forEach((g, gi) => g.lv.forEach((k) => (lvGroup[k] = gi)));
  const sum = (a) => a.reduce((s, v) => s + v, 0);

  // 目前這檔股票的資料（換股票時整組換掉）
  let D, LV, W, L, curF, firstCmp, breaks, split, presets;
  const state = { range: "all", heat: "p", pick: 0, base: "prev", tables: new Set() };
  {
    const r = new URLSearchParams(location.hash.slice(1)).get("r");
    if (r) state.range = r;
  }

  const ratioText = (r) => fx(r, Number.isInteger(r) ? 0 : 2);
  function breakLabel(b) {
    const r = b.ratio;
    let t;
    if (r >= 1) t = Number.isInteger(r) ? `1 拆 ${r}` : `股本 ×${ratioText(r)}`;
    else {
      const inv = 1 / r;
      t = Math.abs(inv - Math.round(inv)) < 1e-4 ? `${Math.round(inv)} 合 1` : `股本 ×${ratioText(r)}`;
    }
    return (b.est ? "約 " : "") + t;
  }

  function setData(doc) {
    D = doc;
    LV = D.levels.map(([lo, hi], i) => ({ i, lo, hi, label: levelLabel(lo, hi) }));
    W = D.weeks.map((w, i) => {
      const lots = (w.ts * w.f) / 1000; // 總張數，換成現在的單位
      const gp = GROUPS.map((g) => sum(g.lv.map((k) => w.p[k])));
      const gs = GROUPS.map((g) => sum(g.lv.map((k) => w.s[k])));
      const gpct = gs.map((s) => (s / w.ts) * 100);
      return {
        i, d: w.d, t: Date.parse(w.d + "T00:00:00Z"), f: w.f, tp: w.tp, ts: w.ts, adj: w.adj,
        lots, avg: lots / w.tp, close: w.c != null ? w.c / w.pf : null, cd: w.cd, raw: w,
        p: w.p, s: w.s, gp, gs, gpct,
        k1pct: gpct[5], k1n: gp[5], b4pct: gpct[4] + gpct[5], b4n: gp[4] + gp[5],
      };
    });
    W.forEach((w, i) => {
      const p = W[i - 1] || null;
      w.prev = p;
      w.cmp = p && p.f === w.f ? p : null; // 級距可比的前一週（跨股本變動就不可比）
      w.dtp = p ? w.tp - p.tp : null;
      w.dclose = p && p.close && w.close ? w.close / p.close - 1 : null;
    });
    L = W[W.length - 1];
    curF = L.f;
    firstCmp = W.findIndex((w) => w.f === curF);
    breaks = (D.splits || [])
      .map((s) => ({ ...s, t: Date.parse(s.date + "T00:00:00Z") }))
      .filter((s) => s.t > W[0].t && s.t <= L.t + 7 * DAY);
    split = breaks[breaks.length - 1] || null;

    const lastT = L.t;
    presets = [
      { k: "3m", label: "近 3 個月", from: lastT - 13 * 7 * DAY + 1 },
      { k: "6m", label: "近半年", from: lastT - 26 * 7 * DAY + 1 },
    ];
    if (lastT - W[0].t > 400 * DAY) presets.push({ k: "1y", label: "近 1 年", from: lastT - 52 * 7 * DAY + 1 });
    if (split) presets.push({ k: "split", label: split.ratio >= 1 ? "分割後" : "股本變動後", from: split.t });
    presets.push({ k: "all", label: "全部", from: -Infinity });
    if (!presets.some((p) => p.k === state.range)) state.range = "all";
    state.pick = W.length - 1;
  }

  const rangeWeeks = () => {
    const p = presets.find((p) => p.k === state.range);
    return W.filter((w) => w.t >= p.from);
  };
  const emptyState = (host, text) => host.replaceChildren(el("p", { class: "empty", text }));
  const needMore = (n) => `目前只有 ${n} 週資料，至少要兩週才畫得出走勢。歷史回補中，或等每週末自動累積。`;

  // ---------- 提示框 ----------
  const tip = $("#tooltip");
  function showTip(node, cx, cy) {
    tip.replaceChildren(node);
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    const pad = 16;
    let x = cx + pad, y = cy + pad;
    if (x + r.width > innerWidth - 8) x = cx - r.width - pad;
    if (y + r.height > innerHeight - 8) y = cy - r.height - pad;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }
  const hideTip = () => { tip.hidden = true; };
  // rows: { key: 顏色, box: 方塊鍵, v: 數值, d: 增減字串, dc: 增減方向, n: 名稱, hl: 強調 }
  function tipBody(head, right, rows, note) {
    return el("div", null,
      el("div", { class: "tt-head" }, el("b", { text: head }), right ? el("span", { text: right }) : null),
      rows.map((r) => el("div", { class: "row" + (r.hl ? " hl" : "") },
        r.key ? el("span", { class: "k" + (r.box ? " box" : ""), style: `background:${r.key}` }) : el("span"),
        el("span", null, el("span", { class: "v", text: r.v }), r.d ? el("span", { class: dir(r.dc), text: " " + r.d }) : null),
        el("span", { class: "n", text: r.n }))),
      note ? el("div", { class: "tt-note", text: note }) : null);
  }
  const clearers = new Set();
  document.addEventListener("pointerdown", (e) => {
    if (!e.target.closest(".chart")) { clearers.forEach((f) => f()); hideTip(); }
  });

  // ---------- 刻度與比例尺 ----------
  function niceTicks(min, max, count = 4) {
    if (!(max > min)) { const c = min || 1; min = c - Math.abs(c) * 0.1 - 1e-9; max = c + Math.abs(c) * 0.1 + 1e-9; }
    const raw = (max - min) / count;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const e = raw / mag;
    const step = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
    const lo = Math.floor(min / step + 1e-9) * step;
    const hi = Math.ceil(max / step - 1e-9) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
    return { lo, hi, ticks, step };
  }
  function tickFormatter(ticks, step) {
    const big = Math.max(...ticks.map(Math.abs)) >= 1e4;
    const dec = step < 1 ? Math.min(2, Math.ceil(-Math.log10(step) - 1e-9)) : 0;
    return (v) => {
      if (Math.abs(v) < 1e-9) return "0";
      const a = Math.abs(v);
      return (v < 0 ? MINUS : "") + (big ? wan(a) : fx(a, dec));
    };
  }
  function timeX(weeks, x0, x1) {
    const t0 = weeks[0].t - 3.5 * DAY, t1 = weeks[weeks.length - 1].t + 3.5 * DAY;
    const k = (x1 - x0) / (t1 - t0);
    const f = (t) => x0 + (t - t0) * k;
    f.inv = (px) => t0 + (px - x0) / k;
    Object.assign(f, { t0, t1, k });
    return f;
  }
  function nearest(weeks, t) {
    let lo = 0, hi = weeks.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (weeks[mid].t <= t) lo = mid; else hi = mid; }
    return Math.abs(weeks[hi].t - t) < Math.abs(weeks[lo].t - t) ? hi : lo;
  }
  const barWidth = (x) => Math.max(2, Math.min(24, 7 * DAY * x.k * 0.6));
  function barPath(x0, w, yBase, yVal, r = 4) {
    const h = Math.abs(yVal - yBase);
    if (h < 0.5) return null;
    r = Math.min(r, h, w / 2);
    const x1 = x0 + w;
    if (yVal < yBase)
      return `M${x0},${yBase}V${yVal + r}A${r},${r} 0 0 1 ${x0 + r},${yVal}H${x1 - r}A${r},${r} 0 0 1 ${x1},${yVal + r}V${yBase}Z`;
    return `M${x0},${yBase}V${yVal - r}A${r},${r} 0 0 0 ${x0 + r},${yVal}H${x1 - r}A${r},${r} 0 0 0 ${x1},${yVal - r}V${yBase}Z`;
  }
  function linePath(pts) {
    let d = "", pen = false;
    for (const p of pts) {
      if (!p) { pen = false; continue; }
      d += (pen ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1);
      pen = true;
    }
    return d;
  }

  // 一個時間軸面板：格線、左側刻度、標題，回傳 y 比例尺與圖層
  function panel(host, { width, height, m, values, zero, title, ticks = 4, label }) {
    const svg = sv("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label || title || "" });
    host.append(svg);
    const plot = { l: m.l, r: width - m.r, t: m.t, b: height - m.b };
    const vals = values.filter((v) => v != null);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    else { const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05; lo -= pad; hi += pad; }
    const nt = niceTicks(lo, hi, ticks);
    const y = (v) => plot.b - ((v - nt.lo) / (nt.hi - nt.lo)) * (plot.b - plot.t);
    const tf = tickFormatter(nt.ticks, nt.step);
    const gGrid = sv("g", { class: "grid" }, svg);
    for (const v of nt.ticks) {
      const py = Math.round(y(v)) + 0.5;
      if (Math.abs(v) < 1e-9 && zero) sv("line", { class: "baseline", x1: plot.l, x2: plot.r, y1: py, y2: py }, svg);
      else sv("line", { x1: plot.l, x2: plot.r, y1: py, y2: py }, gGrid);
      stext(svg, plot.l - 8, py, tf(v), { class: "tick", "text-anchor": "end", "dominant-baseline": "middle" });
    }
    if (title) stext(svg, plot.l, 14, title, { class: "panel-title" });
    const gMarks = sv("g", null, svg);
    const gOver = sv("g", { "pointer-events": "none" }, svg);
    return { svg, plot, y, nt, gMarks, gOver, height };
  }

  function xAxis(svg, x, plot, { minGap = 46 } = {}) {
    if (!zeroAt(svg)) sv("line", { class: "baseline", x1: plot.l, x2: plot.r, y1: plot.b + 0.5, y2: plot.b + 0.5 }, svg);
    const monthPx = 30.44 * DAY * x.k;
    const step = [1, 2, 3, 6, 12].find((s) => s * monthPx >= minGap) || 12;
    const s = new Date(x.t0);
    let yy = s.getUTCFullYear(), mm = s.getUTCMonth() + 1;
    for (let guard = 0; guard < 400; guard++) {
      if (mm === 12) { mm = 0; yy++; }
      const t = Date.UTC(yy, mm, 1);
      if (t > x.t1) break;
      if ((yy * 12 + mm) % step === 0) {
        const px = Math.round(x(t)) + 0.5;
        if (px >= plot.l - 1 && px <= plot.r + 1) {
          sv("line", { class: "baseline", x1: px, x2: px, y1: plot.b, y2: plot.b + 4 }, svg);
          stext(svg, px, plot.b + 17, mm === 0 ? String(yy) : `${mm + 1}月`, { class: "tick", "text-anchor": "middle" });
        }
      }
      mm++;
    }
  }
  const zeroAt = (svg) => svg.querySelector(":scope > .baseline");

  function splitMark(P, x, withLabel) {
    for (const b of breaks) {
      if (b.t < x.t0 || b.t > x.t1) continue;
      const px = Math.round(x(b.t)) + 0.5;
      sv("line", { class: "split-line", x1: px, x2: px, y1: P.plot.t - 6, y2: P.plot.b }, P.gMarks);
      if (withLabel) stext(P.svg, px + 5, P.plot.t + 4, `${md(b.date)} ${breakLabel(b)}`, { class: "split-label" });
    }
  }

  function endDot(P, cx, cy, color, r = 4) {
    return sv("circle", { class: "dot", cx, cy, r, visibility: "hidden", style: `fill:${color}` }, P.gOver);
  }

  // 多個共用時間軸的面板：同一條十字線、同一個提示框、可用鍵盤左右移動
  function bindHover(host, { panels, x, weeks, mark, content, pick }) {
    let cur = -1;
    for (const p of panels) {
      p.cross = sv("line", { class: "crosshair", y1: p.plot.t - 4, y2: p.plot.b, visibility: "hidden" }, p.gOver);
      const hit = sv("rect", { class: "hit", x: p.plot.l - 8, y: 0, width: p.plot.r - p.plot.l + 16, height: p.height }, p.svg);
      const move = (e) => {
        const r = p.svg.getBoundingClientRect();
        set(nearest(weeks, x.inv(e.clientX - r.left)), e.clientX, e.clientY);
      };
      hit.addEventListener("pointermove", move);
      hit.addEventListener("pointerdown", move);
      hit.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") clear(); });
      if (pick) hit.addEventListener("click", () => { if (cur >= 0) pick(weeks[cur]); });
    }
    function set(i, cx, cy) {
      if (i < 0 || i >= weeks.length) return;
      cur = i;
      const px = Math.round(x(weeks[i].t)) + 0.5;
      for (const p of panels) {
        p.cross.setAttribute("x1", px);
        p.cross.setAttribute("x2", px);
        p.cross.setAttribute("visibility", "visible");
      }
      mark(i);
      if (cx == null) {
        const r = panels[0].svg.getBoundingClientRect();
        cx = r.left + px; cy = r.top + panels[0].plot.t + 24;
      }
      showTip(content(i), cx, cy);
    }
    function clear() {
      if (cur < 0) return;
      cur = -1;
      panels.forEach((p) => p.cross.setAttribute("visibility", "hidden"));
      mark(-1);
      hideTip();
    }
    clearers.add(clear);
    host.tabIndex = 0;
    host.onfocus = () => { if (cur < 0 && host.matches(":focus-visible")) set(weeks.length - 1); };
    host.onblur = clear;
    host.onkeydown = (e) => {
      const k = e.key;
      if (k === "ArrowLeft" || k === "ArrowRight") { set(Math.max(0, Math.min(weeks.length - 1, (cur < 0 ? weeks.length : cur) + (k === "ArrowLeft" ? -1 : 1)))); e.preventDefault(); }
      else if (k === "Home") { set(0); e.preventDefault(); }
      else if (k === "End") { set(weeks.length - 1); e.preventDefault(); }
      else if (k === "Escape") clear();
      else if (k === "Enter" && pick && cur >= 0) pick(weeks[cur]);
    };
  }

  // ---------- 標頭、摘要、重點數字 ----------
  function renderHeader() {
    $("#ticker").textContent = D.stock;
    $("#fund").textContent = D.name;
    $("#mkt").textContent = D.market || "";
    $("#meta").replaceChildren(
      "資料日期 ", el("b", { text: `${dText(L.d)}（${dow(L.d)}）` }),
      ` · 共 ${W.length} 週（${dText(W[0].d)} 起） · 每週末自動更新 · 頁面產生於 ${D.generated.slice(0, 16).replace("T", " ").replace(/-/g, "/")}`);
    const sn = $("#split-note");
    if (breaks.length) {
      const b = split;
      const how = b.est ? "（比例由集保總股數與股價推估）" : "";
      sn.hidden = false;
      sn.replaceChildren(el("b", { text: "股本變動" }),
        `：${D.stock} 在 ${breaks.map((x) => `${dText(x.date)}（${breakLabel(x)}）`).join("、")} 有分割、合併或減資${how}。` +
        `為了前後可比，變動前的總張數、平均張數已換算成現在的單位，股價也做了同倍數的換算。` +
        `但集保級距是依當時持有的股數劃分的，換算不回來，所以級距相關的圖表只從 ${dText(W[firstCmp].d)} 開始。`);
    } else sn.hidden = true;
    const nt = $("#notice");
    const bf = D.backfill || {};
    if (!bf.done) {
      nt.hidden = false;
      nt.textContent = `這檔的一年歷史還在排隊回補${bf.pos ? `（第 ${fmt(bf.pos)} 位）` : ""}，目前有 ${W.length} 週資料。` +
        "集保的整批資料只有最新一週，更早的要一週一週向集保官網查，每週末會自動補一批。";
    } else nt.hidden = true;
    document.title = `${D.stock} ${D.name} 集保戶追蹤｜每週股權分散`;
  }

  function renderSummary() {
    const P = L.prev;
    const box = $("#summary");
    box.replaceChildren();
    if (!P) { box.textContent = `${dText(L.d)} 集保人數 ${fmt(L.tp)} 人。`; return; }
    let streak = 0;
    const s0 = Math.sign(L.dtp);
    for (let i = W.length - 1; i > 0 && s0 !== 0 && Math.sign(W[i].dtp) === s0; i--) streak++;
    const maxTp = Math.max(...W.map((w) => w.tp)), minTp = Math.min(...W.map((w) => w.tp));
    const parts = [
      el("b", { text: md(L.d) }), " 這週集保人數 ", el("b", { text: fmt(L.tp) }), " 人，比前一週（", md(P.d), "）",
      el("span", { class: dir(L.dtp), text: L.dtp === 0 ? "持平" : `${L.dtp > 0 ? "增加" : "減少"} ${fmt(Math.abs(L.dtp))} 人（${spct(L.dtp / P.tp)}）` }),
    ];
    if (streak >= 2) parts.push(`，已連續 ${streak} 週${s0 > 0 ? "增加" : "減少"}`);
    if (L.tp === maxTp) parts.push(`，是 ${dText(W[0].d).slice(0, 7)} 有紀錄以來最多`);
    else if (L.tp === minTp) parts.push(`，是 ${dText(W[0].d).slice(0, 7)} 有紀錄以來最少`);
    parts.push("。");
    if (L.cmp) {
      const d1 = L.k1pct - L.cmp.k1pct;
      parts.push("千張大戶持股 ", el("b", { text: fx(L.k1pct, 2) + "%" }), "（",
        el("span", { class: dir(d1), text: `${spp(d1)} 個百分點` }), "），400 張以上 ", fx(L.b4pct, 2), "%；");
    }
    parts.push(`平均每人 ${fx(L.avg, 1)} 張。`);
    if (L.close != null && L.dclose != null) {
      parts.push(`收盤價 ${fx(L.close, 2)} 元，週`, el("span", { class: dir(L.dclose), text: `${L.dclose >= 0 ? "漲" : "跌"} ${fx(Math.abs(L.dclose * 100), 2)}%` }), "。");
    }
    box.append(...parts);
  }

  function spark(host, values, hero) {
    const w = host.clientWidth || 200, h = hero ? 72 : 28;
    const svg = sv("svg", { width: w, height: h, viewBox: `0 0 ${w} ${h}`, "aria-hidden": "true" });
    host.replaceChildren(svg);
    const vals = values.filter((v) => v != null);
    if (vals.length < 2) return;
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = 5;
    const X = (i) => pad + (i / (values.length - 1)) * (w - pad * 2);
    const Y = (v) => h - pad - ((v - lo) / (hi - lo || 1)) * (h - pad * 2);
    const pts = values.map((v, i) => (v == null ? null : [X(i), Y(v)]));
    if (hero) {
      const first = pts.find(Boolean), last = pts[pts.length - 1];
      sv("path", { d: linePath(pts) + `L${last[0]},${h}L${first[0]},${h}Z`, style: "fill:var(--series-1);opacity:.08" }, svg);
    }
    sv("path", { d: linePath(pts), fill: "none", style: `stroke:${hero ? "var(--series-1)" : "var(--spark)"};stroke-width:${hero ? 2 : 1.5};stroke-linejoin:round;stroke-linecap:round` }, svg);
    const p = pts[pts.length - 1];
    sv("circle", { cx: p[0], cy: p[1], r: hero ? 4 : 3, class: "dot", style: "fill:var(--series-1)" }, svg);
  }

  function renderKpis() {
    const P = L.prev, C = L.cmp;
    const last = (n, f, cmpOnly) => W.slice(-n).map((w) => (cmpOnly && w.f !== curF ? null : f(w)));
    const tiles = [
      {
        hero: true, label: "集保總人數", value: fmt(L.tp), unit: "人",
        delta: P && L.dtp, dtext: P && `${arrow(L.dtp)} ${fmt(Math.abs(L.dtp))} 人（${spct(L.dtp / P.tp)}）`,
        note: P && [`較 ${md(P.d)}`, W.length > 4 ? `；近 4 週 ${sfmt(L.tp - W[W.length - 5].tp)} 人` : "",
          `；集保總張數 ${wan(L.lots)}張（${sign(L.lots - P.lots)}${wan(Math.abs(L.lots - P.lots))}）`].join(""),
        spark: last(26, (w) => w.tp),
      },
      {
        label: "千張大戶持股", value: fx(L.k1pct, 2), unit: "%",
        delta: C && L.k1pct - C.k1pct, dtext: C && `${arrow(L.k1pct - C.k1pct)} ${fx(Math.abs(L.k1pct - C.k1pct), 2)} 個百分點`,
        note: `${fmt(L.k1n)} 人`, spark: last(12, (w) => w.k1pct, true),
      },
      {
        label: "400 張以上持股", value: fx(L.b4pct, 2), unit: "%",
        delta: C && L.b4pct - C.b4pct, dtext: C && `${arrow(L.b4pct - C.b4pct)} ${fx(Math.abs(L.b4pct - C.b4pct), 2)} 個百分點`,
        note: `${fmt(L.b4n)} 人`, spark: last(12, (w) => w.b4pct, true),
      },
      {
        label: "平均每人持有", value: fx(L.avg, 1), unit: "張",
        delta: P && L.avg - P.avg, dtext: P && `${arrow(L.avg - P.avg)} ${fx(Math.abs(L.avg - P.avg), 2)} 張`,
        note: L.close ? `約 ${money(L.avg * 1000 * L.close)} 元` : "", spark: last(12, (w) => w.avg),
      },
      {
        label: "收盤價", value: L.close != null ? fx(L.close, 2) : "—", unit: "元",
        delta: L.dclose, dtext: L.dclose != null && `${arrow(L.dclose)} ${fx(Math.abs(L.dclose * 100), 2)}%`,
        note: L.cd ? `${md(L.cd)} 收盤` : "", spark: last(12, (w) => w.close),
      },
    ];
    const box = $("#kpis");
    box.replaceChildren();
    const sparks = [];
    for (const t of tiles) {
      const sp = el("div", { class: "spark" });
      box.append(el("article", { class: "tile" + (t.hero ? " hero" : "") },
        el("div", { class: "label", text: t.label }),
        el("div", { class: "value" }, t.value, el("small", { text: t.unit })),
        t.dtext ? el("div", { class: "delta " + dir(t.delta), text: t.dtext }) : null,
        t.note ? el("div", { class: "note", text: t.note }) : null,
        sp));
      sparks.push([sp, t.spark, t.hero]);
    }
    sparks.forEach(([sp, v, hero]) => spark(sp, v, hero));
  }

  // ---------- 期間篩選、外觀 ----------
  function renderFilters() {
    const box = $("#range");
    box.replaceChildren(...presets.map((p) => el("button", {
      type: "button", role: "radio", "aria-checked": String(p.k === state.range), text: p.label,
      onclick: () => {
        state.range = p.k;
        history.replaceState(null, "", hashFor(D.stock));
        renderFilters();
        renderCharts();
      },
    })));
    const ws = rangeWeeks();
    $("#range-note").textContent = `${ws.length} 週 · ${dText(ws[0].d)} – ${dText(ws[ws.length - 1].d)}`;
  }

  function initTheme() {
    const btns = document.querySelectorAll("[data-theme-set]");
    const cur = () => document.documentElement.dataset.theme || "auto";
    const sync = () => btns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.themeSet === cur())));
    btns.forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.themeSet;
      if (v === "auto") delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = v;
      try { v === "auto" ? localStorage.removeItem("theme") : localStorage.setItem("theme", v); } catch (e) {}
      sync();
    }));
    sync();
  }

  // ---------- 表格 ----------
  function tableView(host, head, rows, { tall = true } = {}) {
    host.replaceChildren(el("div", { class: "table-wrap" + (tall ? " tall" : "") },
      el("table", null,
        el("thead", null, el("tr", null, head.map((h) => el("th", { scope: "col", text: h })))),
        el("tbody", null, rows.map((r) => el("tr", null, r.map((c, i) =>
          c instanceof Node ? el("td", null, c) : el(i === 0 ? "th" : "td", i === 0 ? { scope: "row", style: "font-weight:500" } : null, c ?? "—"))))))));
  }
  const deltaSpan = (n, text) => el("span", { class: dir(n), text });

  // ---------- 圖 1：集保人數、每週增減、收盤價 ----------
  function renderHolders() {
    const host = $("#chart-holders");
    const weeks = rangeWeeks();
    if (state.tables.has("card-holders")) {
      tableView(host, ["資料日期", "集保人數", "週增減", "增減幅度", "收盤價", "週漲跌"],
        weeks.slice().reverse().map((w) => [dText(w.d), fmt(w.tp),
          w.dtp != null ? deltaSpan(w.dtp, sfmt(w.dtp)) : "—", w.dtp != null ? spct(w.dtp / w.prev.tp) : "—",
          w.close != null ? fx(w.close, 2) : "—", w.dclose != null ? deltaSpan(w.dclose, spct(w.dclose)) : "—"]));
      return;
    }
    if (weeks.length < 2) return emptyState(host, needMore(weeks.length));
    host.replaceChildren();
    const width = host.clientWidth;
    const narrow = width < 520;
    const m = { l: 46, r: narrow ? 62 : 74, t: 30, b: 10 };
    const x = timeX(weeks, m.l, width - m.r);
    const bw = barWidth(x);

    // 集保人數
    const P1 = panel(host, { width, height: narrow ? 200 : 240, m, values: weeks.map((w) => w.tp), zero: true, title: "集保人數（人）", label: "集保人數走勢" });
    const pts = weeks.map((w) => [x(w.t), P1.y(w.tp)]);
    const base = P1.y(0);
    sv("path", { d: linePath(pts) + `L${pts[pts.length - 1][0]},${base}L${pts[0][0]},${base}Z`, style: "fill:var(--series-1);opacity:.1" }, P1.gMarks);
    sv("path", { d: linePath(pts), fill: "none", style: "stroke:var(--series-1);stroke-width:2;stroke-linejoin:round;stroke-linecap:round" }, P1.gMarks);
    const lp = pts[pts.length - 1];
    sv("circle", { class: "dot", cx: lp[0], cy: lp[1], r: 4, style: "fill:var(--series-1)" }, P1.gMarks);
    stext(P1.svg, lp[0] + 9, lp[1], narrow ? wan(L.tp) : fmt(weeks[weeks.length - 1].tp), { class: "end-label", "dominant-baseline": "middle" });

    // 每週增減
    const P2 = panel(host, { width, height: narrow ? 110 : 130, m: { ...m, t: 28 }, values: weeks.map((w) => w.dtp), zero: true, ticks: 3, title: "每週增減（人）", label: "每週集保人數增減" });
    const y0 = P2.y(0);
    const bars = weeks.map((w) => {
      if (w.dtp == null) return null;
      const d = barPath(x(w.t) - bw / 2, bw, y0, P2.y(w.dtp));
      return d && sv("path", { d, style: `fill:var(${w.dtp >= 0 ? "--up" : "--down"})` }, P2.gMarks);
    });
    const lw = weeks[weeks.length - 1];
    if (lw.dtp != null) stext(P2.svg, x(lw.t) + bw / 2 + 6, P2.y(lw.dtp), sfmt(lw.dtp), { class: "end-label", "dominant-baseline": "middle" });

    // 收盤價
    const P3 = panel(host, { width, height: narrow ? 140 : 160, m: { ...m, t: 28, b: 28 }, values: weeks.map((w) => w.close), zero: false, ticks: 3, title: breaks.some((b) => b.t > weeks[0].t) ? "收盤價（元，股本變動前已換算）" : "收盤價（元）", label: "收盤價走勢" });
    const pp = weeks.map((w) => (w.close != null ? [x(w.t), P3.y(w.close)] : null));
    sv("path", { d: linePath(pp), fill: "none", style: "stroke:var(--series-2);stroke-width:2;stroke-linejoin:round;stroke-linecap:round" }, P3.gMarks);
    const lpp = pp[pp.length - 1];
    if (lpp) {
      sv("circle", { class: "dot", cx: lpp[0], cy: lpp[1], r: 4, style: "fill:var(--series-2)" }, P3.gMarks);
      stext(P3.svg, lpp[0] + 9, lpp[1], fx(lw.close, 2), { class: "end-label", "dominant-baseline": "middle" });
    }
    xAxis(P3.svg, x, P3.plot);
    [P1, P2, P3].forEach((P, i) => splitMark(P, x, i === 0));

    const d1 = endDot(P1, 0, 0, "var(--series-1)");
    const d3 = endDot(P3, 0, 0, "var(--series-2)");
    bindHover(host, {
      panels: [P1, P2, P3], x, weeks,
      pick: (w) => pickWeek(w.i),
      mark(i) {
        const on = i >= 0;
        d1.setAttribute("visibility", on ? "visible" : "hidden");
        d3.setAttribute("visibility", on && weeks[i].close != null ? "visible" : "hidden");
        bars.forEach((b, j) => b && b.classList.toggle("col", true) && b.classList.toggle("dim", on && j !== i));
        if (!on) return;
        const w = weeks[i];
        d1.setAttribute("cx", x(w.t)); d1.setAttribute("cy", P1.y(w.tp));
        if (w.close != null) { d3.setAttribute("cx", x(w.t)); d3.setAttribute("cy", P3.y(w.close)); }
      },
      content(i) {
        const w = weeks[i];
        const rows = [{ key: "var(--series-1)", v: fmt(w.tp), n: "集保人數" }];
        if (w.dtp != null) rows.push({ key: `var(${w.dtp >= 0 ? "--up" : "--down"})`, box: true, v: sfmt(w.dtp), d: spct(w.dtp / w.prev.tp), dc: w.dtp, n: "週增減" });
        if (w.close != null) rows.push({ key: "var(--series-2)", v: fx(w.close, 2), d: w.dclose != null ? spct(w.dclose) : null, dc: w.dclose, n: "收盤價" });
        rows.push({ v: fmt(w.lots), n: "集保總張數" });
        return tipBody(`${dText(w.d)}（${dow(w.d)}）`, w.prev ? `較 ${md(w.prev.d)}` : "", rows,
          w.f !== curF ? `股本變動前：張數已 ×${ratioText(w.f)}、股價已 ÷${ratioText(w.f)}` : (w.prev && w.prev.f !== w.f ? "與股本變動前一週相比" : null));
      },
    });
  }

  // ---------- 圖 2：各級距持股比例（100% 堆疊柱） ----------
  function levelNote(id, weeks, extra) {
    const sub = $(id);
    sub.querySelector(".note")?.remove();
    if (split && weeks.length && weeks[0].f !== curF)
      sub.append(el("span", { class: "note", text: ` 股本變動前的級距不能直接比較，此圖從 ${dText(W[Math.min(W.length - 1, firstCmp + (extra || 0))].d)} 開始。` }));
  }

  function renderLegend() {
    $("#legend-structure").replaceChildren(...GROUPS.map((g, gi) =>
      el("span", { class: "key" }, el("span", { class: "sw", style: `background:${gColor(gi)}` }), `${g.name} ${g.range}`)));
    const steps = [["n4", "減少 10% 以上"], ["n3", "減少 5–10%"], ["n2", "減少 2–5%"], ["n1", "減少 0.5–2%"], ["d0", "±0.5% 以內"],
      ["u1", "增加 0.5–2%"], ["u2", "增加 2–5%"], ["u3", "增加 5–10%"], ["u4", "增加 10% 以上"]];
    $("#legend-heat").replaceChildren(el("span", { class: "cap", text: "減少" }),
      ...steps.map(([v, t]) => el("span", { class: "step", title: t, style: `background:var(--${v})` })),
      el("span", { class: "cap", text: "增加" }),
      el("span", { class: "muted", text: "（分界 0.5% · 2% · 5% · 10%）" }));
  }

  function renderStructure() {
    const host = $("#chart-structure");
    const all = rangeWeeks();
    const weeks = all.filter((w) => w.f === curF);
    levelNote("#structure-sub", all);
    if (state.tables.has("card-structure")) {
      tableView(host, ["資料日期", ...GROUPS.map((g) => `${g.name} ${g.range}`)],
        weeks.slice().reverse().map((w) => [dText(w.d), ...w.gpct.map((v) => fx(v, 2) + "%")]));
      return;
    }
    if (!weeks.length) return emptyState(host, "沒有可畫的週。");
    host.replaceChildren();
    const width = host.clientWidth;
    const narrow = width < 520;
    const m = { l: 44, r: narrow ? 46 : 58, t: 10, b: 28 };
    const height = narrow ? 260 : 320;
    const x = timeX(weeks, m.l, width - m.r);
    const svg = sv("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "各級距持股比例堆疊柱狀圖" });
    host.append(svg);
    const plot = { l: m.l, r: width - m.r, t: m.t, b: height - m.b };
    const y = (v) => plot.b - (v / 100) * (plot.b - plot.t);
    const gGrid = sv("g", { class: "grid" }, svg);
    for (const v of [25, 50, 75, 100]) {
      const py = Math.round(y(v)) + 0.5;
      sv("line", { x1: plot.l, x2: plot.r, y1: py, y2: py }, gGrid);
      stext(svg, plot.l - 8, py, v + "%", { class: "tick", "text-anchor": "end", "dominant-baseline": "middle" });
    }
    stext(svg, plot.l - 8, plot.b, "0%", { class: "tick", "text-anchor": "end", "dominant-baseline": "middle" });
    const bw = barWidth(x);
    const cols = weeks.map((w) => {
      const g = sv("g", { class: "col" }, svg);
      const cx = x(w.t);
      let cum = 0;
      const segs = [];
      for (let gi = GROUPS.length - 1; gi >= 0; gi--) {
        const v = w.gpct[gi];
        const yb = y(cum), yt = y(cum + v);
        segs[gi] = [yt, yb];
        cum += v;
        const top = gi === 0;
        const y1 = yt + (top ? 0 : 1), y2 = yb - (gi === GROUPS.length - 1 ? 0 : 1);
        if (y2 - y1 < 0.5) continue;
        if (top) sv("path", { d: barPath(cx - bw / 2, bw, y2, y1), style: `fill:${gColor(gi)}` }, g);
        else sv("rect", { x: cx - bw / 2, y: y1, width: bw, height: y2 - y1, style: `fill:${gColor(gi)}` }, g);
      }
      return { g, segs };
    });
    sv("line", { class: "baseline", x1: plot.l, x2: plot.r, y1: plot.b + 0.5, y2: plot.b + 0.5 }, svg);
    xAxis(svg, x, plot);
    // 最後一柱的各段比例（放得下才標）
    const lw = weeks[weeks.length - 1], lc = cols[cols.length - 1];
    GROUPS.forEach((g, gi) => {
      const [yt, yb] = lc.segs[gi];
      if (yb - yt >= 13) stext(svg, x(lw.t) + bw / 2 + 6, (yt + yb) / 2, fx(lw.gpct[gi], 1) + "%", { class: "end-label" + (gi === 5 ? "" : " muted"), "dominant-baseline": "middle" });
    });

    // 互動：整欄都是感應區，依游標高度決定是哪一段
    const P = { svg, plot, height, gOver: sv("g", { "pointer-events": "none" }, svg) };
    let hlSeg = -1;
    bindHover(host, {
      panels: [P], x, weeks,
      pick: (w) => pickWeek(w.i),
      mark(i) { cols.forEach((c, j) => c.g.classList.toggle("dim", i >= 0 && j !== i)); },
      content(i) {
        const w = weeks[i], c = w.cmp;
        return tipBody(`${dText(w.d)}（${dow(w.d)}）`, c ? `較 ${md(c.d)}` : "",
          GROUPS.map((g, gi) => ({
            key: gColor(gi), box: true, v: fx(w.gpct[gi], 2) + "%", hl: gi === hlSeg,
            d: c ? spp(w.gpct[gi] - c.gpct[gi]) : null, dc: c ? w.gpct[gi] - c.gpct[gi] : 0,
            n: `${g.name}・${fmt(w.gp[gi])} 人`,
          })), "增減單位：百分點");
      },
    });
    P.svg.querySelector(".hit").addEventListener("pointermove", (e) => {
      const r = svg.getBoundingClientRect();
      const py = e.clientY - r.top;
      const i = nearest(weeks, x.inv(e.clientX - r.left));
      const seg = cols[i].segs.findIndex((s) => s && py >= s[0] - 1 && py <= s[1] + 1);
      if (seg !== hlSeg) { hlSeg = seg; }
    }, { capture: true });
  }

  // ---------- 圖 3：各級距人數小圖 ----------
  function renderGroups() {
    const host = $("#chart-groups");
    const all = rangeWeeks();
    const weeks = all.filter((w) => w.f === curF);
    levelNote("#groups-sub", all);
    if (state.tables.has("card-groups")) {
      tableView(host, ["資料日期", ...GROUPS.map((g) => `${g.name} ${g.range}`)],
        weeks.slice().reverse().map((w) => [dText(w.d), ...w.gp.map(fmt)]));
      return;
    }
    if (weeks.length < 2) return emptyState(host, needMore(weeks.length));
    host.replaceChildren();
    const grid = el("div", { class: "multiples" });
    host.append(grid);
    const cells = GROUPS.map((g, gi) => {
      const v = el("span", { class: "v" }), d = el("span", { class: "d" }), s = el("span", { class: "s" });
      const chart = el("div");
      grid.append(el("div", { class: "mini" },
        el("h3", null, el("span", { class: "sw", style: `background:${gColor(gi)}` }), g.name, el("span", { class: "rng", text: g.range })),
        el("div", { class: "read" }, v, d, s), chart));
      return { v, d, s, chart };
    });
    const readout = (i) => {
      const w = weeks[i < 0 ? weeks.length - 1 : i];
      const c = w.cmp;
      cells.forEach((cell, gi) => {
        cell.v.textContent = fmt(w.gp[gi]);
        if (c) {
          const dd = w.gp[gi] - c.gp[gi];
          cell.d.className = "d " + dir(dd);
          cell.d.textContent = `${arrow(dd)} ${fmt(Math.abs(dd))}（${spct(c.gp[gi] ? dd / c.gp[gi] : 0, 1)}）`;
        } else { cell.d.className = "d flat"; cell.d.textContent = ""; }
        cell.s.textContent = i < 0 ? `持股 ${fx(w.gpct[gi], 2)}%` : `${md(w.d)}・持股 ${fx(w.gpct[gi], 2)}%`;
      });
    };
    readout(-1);
    const width = cells[0].chart.clientWidth;
    const m = { l: 40, r: 10, t: 8, b: 24 };
    const x = timeX(weeks, m.l, width - m.r);
    const panels = cells.map((cell, gi) => {
      const P = panel(cell.chart, { width, height: 120, m, values: weeks.map((w) => w.gp[gi]), zero: false, ticks: 2, label: `${GROUPS[gi].name}人數走勢` });
      const pts = weeks.map((w) => [x(w.t), P.y(w.gp[gi])]);
      sv("path", { d: linePath(pts), fill: "none", style: "stroke:var(--series-1);stroke-width:2;stroke-linejoin:round;stroke-linecap:round" }, P.gMarks);
      const lp = pts[pts.length - 1];
      sv("circle", { class: "dot", cx: lp[0], cy: lp[1], r: 4, style: "fill:var(--series-1)" }, P.gMarks);
      xAxis(P.svg, x, P.plot, { minGap: 54 });
      P.hov = endDot(P, 0, 0, "var(--series-1)");
      P.pts = pts;
      return P;
    });
    bindHover(host, {
      panels, x, weeks,
      pick: (w) => pickWeek(w.i),
      mark(i) {
        readout(i);
        panels.forEach((P) => {
          P.hov.setAttribute("visibility", i >= 0 ? "visible" : "hidden");
          if (i >= 0) { P.hov.setAttribute("cx", P.pts[i][0]); P.hov.setAttribute("cy", P.pts[i][1]); }
        });
      },
      content(i) {
        const w = weeks[i], c = w.cmp;
        return tipBody(`${dText(w.d)}（${dow(w.d)}）`, c ? `較 ${md(c.d)}` : "",
          GROUPS.map((g, gi) => ({ key: gColor(gi), box: true, v: fmt(w.gp[gi]), d: c ? sfmt(w.gp[gi] - c.gp[gi]) : null, dc: c ? w.gp[gi] - c.gp[gi] : 0, n: g.name })));
      },
    });
  }

  // ---------- 圖 4：熱度圖 ----------
  const bin = (r) => {
    const a = Math.abs(r);
    if (!isFinite(r)) return r > 0 ? "u4" : "n4";
    const k = a < 0.005 ? 0 : a < 0.02 ? 1 : a < 0.05 ? 2 : a < 0.1 ? 3 : 4;
    return k === 0 ? "d0" : (r > 0 ? "u" : "n") + k;
  };
  function heatVal(w, k, mode) {
    const cur = mode === "p" ? w.p[k] : w.s[k] / 1000;
    const prev = mode === "p" ? w.cmp.p[k] : w.cmp.s[k] / 1000;
    const r = prev > 0 ? cur / prev - 1 : cur > 0 ? Infinity : 0;
    return { cur, prev, r };
  }

  function renderHeat() {
    const host = $("#chart-heat");
    const all = rangeWeeks();
    const cols = all.filter((w) => w.f === curF && w.cmp);
    levelNote("#heat-sub", all, 1);
    document.querySelectorAll("#heat-mode button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === state.heat)));
    const mode = state.heat, unit = mode === "p" ? "人" : "張";
    if (state.tables.has("card-heat")) {
      tableView(host, ["資料日期", ...LV.map((l) => l.label)],
        cols.slice().reverse().map((w) => [dText(w.d), ...LV.map((l) => { const h = heatVal(w, l.i, mode); return isFinite(h.r) ? spct(h.r, 1) : "新增"; })]));
      return;
    }
    if (!cols.length) return emptyState(host, needMore(all.filter((w) => w.f === curF).length));
    host.replaceChildren();
    const width = host.clientWidth;
    const narrow = width < 520;
    const m = { l: narrow ? 66 : 80, r: 4, t: 2, b: 26 };
    const ch = narrow ? 16 : 19;
    const height = m.t + ch * LV.length + m.b;
    const svg = sv("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `各級距每週${mode === "p" ? "人數" : "持股張數"}增減熱度圖` });
    host.append(svg);
    const cw = (width - m.l - m.r) / cols.length;
    const gap = cw > 5 ? 2 : 1;
    const plotB = m.t + ch * LV.length;
    LV.forEach((l, ri) => stext(svg, m.l - 8, m.t + ri * ch + ch / 2, l.label, { class: "row-label", "text-anchor": "end", "dominant-baseline": "middle" }));
    const cells = cols.map((w, ci) => LV.map((l, ri) => {
      const h = heatVal(w, l.i, mode);
      return sv("rect", {
        class: "cell", x: m.l + ci * cw + gap / 2, y: m.t + ri * ch + gap / 2,
        width: Math.max(1, cw - gap), height: ch - gap, rx: cw > 8 ? 2 : 0,
        style: `fill:var(--${bin(h.r)})`,
      }, svg);
    }));
    // 月份標籤：每個月第一個出現的欄
    let lastLabelX = -Infinity, prevMonth = "";
    cols.forEach((w, ci) => {
      const mo = w.d.slice(0, 7);
      if (mo === prevMonth) return;
      prevMonth = mo;
      const px = m.l + ci * cw + cw / 2;
      if (px - lastLabelX < 44) return;
      lastLabelX = px;
      const [yy, mm] = mo.split("-");
      stext(svg, px, plotB + 17, +mm === 1 ? yy : `${+mm}月`, { class: "tick", "text-anchor": "middle" });
    });
    // 選取中的週
    const pickedCol = cols.findIndex((w) => w.i === state.pick);
    if (pickedCol >= 0) sv("rect", { x: m.l + pickedCol * cw, y: m.t - 1, width: cw, height: ch * LV.length + 2, rx: 3, fill: "none", style: "stroke:var(--text-1);stroke-width:1.5;pointer-events:none" }, svg);

    // 外框用另一個矩形畫在最上層；不能把格子本身搬到最後，搬動會讓瀏覽器取消這次點擊
    const ring = sv("rect", { class: "cell on", fill: "none", width: Math.max(1, cw - gap), height: ch - gap, rx: cw > 8 ? 2 : 0, visibility: "hidden", "pointer-events": "none" }, svg);
    let cur = null;
    const show = (ci, ri, cx, cy) => {
      const c = cells[ci][ri];
      ring.setAttribute("x", c.getAttribute("x"));
      ring.setAttribute("y", c.getAttribute("y"));
      ring.setAttribute("visibility", "visible");
      cur = [ci, ri];
      const w = cols[ci], l = LV[ri], h = heatVal(w, l.i, mode);
      const dv = h.cur - h.prev;
      if (cx == null) { const r = svg.getBoundingClientRect(); cx = r.left + m.l + ci * cw + cw / 2; cy = r.top + m.t + ri * ch + ch; }
      showTip(tipBody(l.label, `${dText(w.d)}（${dow(w.d)}）`, [
        { key: `var(--${bin(h.r)})`, box: true, v: `${fmt(h.cur)} ${unit}`, n: mode === "p" ? "本週人數" : "本週持股" },
        { v: `${fmt(h.prev)} ${unit}`, n: `${md(w.cmp.d)}` },
        { v: sfmt(dv), d: isFinite(h.r) ? spct(h.r, 1) : "新增", dc: dv, n: "增減" },
      ], "點一下看這週的完整明細"), cx, cy);
    };
    const clear = () => { ring.setAttribute("visibility", "hidden"); cur = null; hideTip(); };
    clearers.add(clear);
    const locate = (e) => {
      const r = svg.getBoundingClientRect();
      const ci = Math.floor((e.clientX - r.left - m.l) / cw), ri = Math.floor((e.clientY - r.top - m.t) / ch);
      return ci >= 0 && ci < cols.length && ri >= 0 && ri < LV.length ? [ci, ri] : null;
    };
    svg.addEventListener("pointermove", (e) => { const p = locate(e); if (p) show(p[0], p[1], e.clientX, e.clientY); else clear(); });
    svg.addEventListener("pointerdown", (e) => { const p = locate(e); if (p) show(p[0], p[1], e.clientX, e.clientY); });
    svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") clear(); });
    svg.addEventListener("click", (e) => { const p = locate(e); if (p) { pickWeek(cols[p[0]].i); $("#card-detail").scrollIntoView({ behavior: "smooth", block: "nearest" }); } });
    host.tabIndex = 0;
    host.onfocus = () => { if (!cur && host.matches(":focus-visible")) show(cols.length - 1, LV.length - 1); };
    host.onblur = clear;
    host.onkeydown = (e) => {
      const mv = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (mv) {
        const [ci, ri] = cur || [cols.length - 1, LV.length - 1];
        show(Math.max(0, Math.min(cols.length - 1, ci + mv[0])), Math.max(0, Math.min(LV.length - 1, ri + mv[1])));
        e.preventDefault();
      } else if (e.key === "Enter" && cur) pickWeek(cols[cur[0]].i);
      else if (e.key === "Escape") clear();
    };
  }

  // ---------- 單週明細 ----------
  function pickWeek(i) {
    if (W[i].f !== curF) return; // 分割前的級距不能跟現在比
    state.pick = i;
    renderDetail();
    if (!state.tables.has("card-heat")) renderHeat();
  }

  const BASES = [
    { k: "prev", label: "前一週", at: (i) => i - 1 },
    { k: "4", label: "4 週前", at: (i) => i - 4 },
    { k: "13", label: "13 週前", at: (i) => i - 13 },
    { k: "first", label: "分割後第一週", at: () => firstCmp },
  ];

  function renderDetail() {
    const i = state.pick, w = W[i];
    const wsel = $("#detail-week");
    wsel.replaceChildren(...W.filter((x) => x.f === curF).reverse().map((x) =>
      el("option", { value: x.i, selected: x.i === i, text: `${dText(x.d)}（${dow(x.d)}）` })));
    const bsel = $("#detail-base");
    const opts = BASES.map((b) => {
      const j = b.at(i);
      const ok = j >= 0 && j !== i && W[j] && W[j].f === w.f;
      return { ...b, j, ok };
    });
    if (!opts.find((o) => o.k === state.base && o.ok)) state.base = (opts.find((o) => o.ok) || { k: "none" }).k;
    bsel.replaceChildren(...opts.filter((o) => o.ok).map((o) =>
      el("option", { value: o.k, selected: o.k === state.base, text: `${o.label}（${md(W[o.j].d)}）` })));
    if (!bsel.options.length) bsel.append(el("option", { text: "無可比較的週" }));
    const base = opts.find((o) => o.k === state.base && o.ok);
    const B = base ? W[base.j] : null;

    const maxPct = Math.max(...w.s.map((s) => s / w.ts));
    const price = w.close;
    const rows = LV.map((l) => {
      const k = l.i;
      const pct = (w.s[k] / w.ts) * 100;
      const dp = B ? w.p[k] - B.p[k] : null;
      const dpct = B ? pct - (B.s[k] / B.ts) * 100 : null;
      let mv = "—";
      if (price) {
        if (l.lo <= 1) mv = `不到 ${money(1000 * price)}`;
        else if (l.hi == null) mv = `${money((l.lo - 1) * price)} 以上`;
        else mv = `${money((l.lo - 1) * price)}–${money(l.hi * price)}`;
      }
      return el("tr", null,
        el("td", { class: "lv" }, el("span", { class: "sw", style: `background:${gColor(lvGroup[k])}` }), l.label),
        el("td", { class: "muted", text: mv }),
        el("td", { text: fmt(w.p[k]) }),
        el("td", null, B ? deltaSpan(dp, sfmt(dp)) : "—"),
        el("td", { class: "muted", text: B && B.p[k] ? spct(dp / B.p[k], 1) : "—" }),
        el("td", { text: fmt(w.s[k] / 1000) }),
        el("td", null, el("span", { class: "bar", style: `width:${Math.max(1, (pct / 100 / maxPct) * 72)}px;background:${gColor(lvGroup[k])}` }), fx(pct, 2) + "%"),
        el("td", null, B ? deltaSpan(Math.round(dpct * 100), spp(dpct)) : "—"));
    });
    const dt = B ? w.tp - B.tp : null;
    rows.push(el("tr", { class: "total" },
      el("td", { text: "合計" }), el("td"),
      el("td", { text: fmt(w.tp) }),
      el("td", null, B ? deltaSpan(dt, sfmt(dt)) : "—"),
      el("td", { class: "muted", text: B ? spct(dt / B.tp, 1) : "—" }),
      el("td", { text: fmt(w.ts / 1000) }),
      el("td", { text: "100.00%" }), el("td", { text: "" })));
    if (w.adj) rows.push(el("tr", { class: "pre" }, el("td", { text: "差異數調整" }), el("td"), el("td"), el("td"), el("td"), el("td", { text: fmt(w.adj / 1000) }), el("td"), el("td")));
    const cmpText = B ? `與 ${md(B.d)} 比` : "";
    $("#detail").replaceChildren(el("table", null,
      el("thead", null, el("tr", null, ["持股級距", `約當市值${price ? `（@${fx(price, 2)}）` : ""}`, "人數", `人數增減${cmpText ? "・" + cmpText : ""}`, "增減幅度", "持股張數", "占集保比例", "比例增減（百分點）"]
        .map((h) => el("th", { scope: "col", text: h })))),
      el("tbody", null, rows)));
  }

  // ---------- 歷史明細 ----------
  function renderHistory() {
    const weeks = rangeWeeks().slice().reverse();
    const na = () => el("span", { class: "na", title: "分割前的級距單位不同，無法比較", text: "—" });
    const head = ["資料日期", "收盤價", "週漲跌", "集保人數", "人數增減", "集保總張數", "平均張數", "400 張以上持股", "400 張以上人數", "千張持股", "千張人數", "零股人數"];
    $("#history").replaceChildren(el("table", null,
      el("thead", null, el("tr", null, head.map((h) => el("th", { scope: "col", text: h })))),
      el("tbody", null, weeks.map((w) => {
        const pre = w.f !== curF, c = w.cmp;
        const cell = (v, d) => el("td", null, v, d != null && c ? el("span", { class: "muted", text: "" }) : null);
        return el("tr", { class: pre ? "pre" : "" },
          el("td", { text: dText(w.d) }),
          el("td", { text: w.close != null ? fx(w.close, 2) : "—" }),
          el("td", null, w.dclose != null ? deltaSpan(w.dclose, spct(w.dclose)) : "—"),
          el("td", { text: fmt(w.tp) }),
          el("td", null, w.dtp != null ? deltaSpan(w.dtp, sfmt(w.dtp)) : "—"),
          el("td", { text: fmt(w.lots) }),
          el("td", { text: fx(w.avg, 2) }),
          pre ? el("td", null, na()) : cell(fx(w.b4pct, 2) + "%"),
          pre ? el("td", null, na()) : cell(fmt(w.b4n)),
          pre ? el("td", null, na()) : cell(fx(w.k1pct, 2) + "%"),
          pre ? el("td", null, na()) : cell(fmt(w.k1n)),
          pre ? el("td", null, na()) : cell(fmt(w.gp[0])));
      }))));
  }

  function downloadCsv() {
    const head = ["資料日期", "收盤價", "分割換算倍數", "集保人數", "集保總股數", "差異數調整股數",
      ...LV.flatMap((l) => [`${l.label.replace(/ /g, "")}_人數`, `${l.label.replace(/ /g, "")}_股數`])];
    const lines = [head.join(",")];
    for (const w of D.weeks) {
      lines.push([w.d, w.c ?? "", w.f, w.tp, w.ts, w.adj, ...w.p.flatMap((p, k) => [p, w.s[k]])].join(","));
    }
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `${D.stock}_集保戶股權分散_${L.d}.csv` });
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- 組裝 ----------
  function renderCharts() {
    clearers.clear();
    hideTip();
    renderHolders();
    renderStructure();
    renderGroups();
    renderHeat();
    renderHistory();
  }

  document.querySelectorAll("[data-table-toggle]").forEach((b) => {
    const card = b.closest(".card");
    b.setAttribute("aria-pressed", "false");
    b.addEventListener("click", () => {
      const on = !state.tables.has(card.id);
      on ? state.tables.add(card.id) : state.tables.delete(card.id);
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "圖表" : "表格";
      renderCharts();
    });
  });
  document.querySelectorAll("#heat-mode button").forEach((b) => b.addEventListener("click", () => { state.heat = b.dataset.v; renderHeat(); }));
  $("#detail-week").addEventListener("change", (e) => pickWeek(+e.target.value));
  $("#detail-base").addEventListener("change", (e) => { state.base = e.target.value; renderDetail(); });
  $("#download").addEventListener("click", downloadCsv);

  // ---------- 載入與切換股票 ----------
  let IDX = null; // { default, latest, stocks: [[代號, 名稱, 市場, 人數, 週增減, 週數]] }
  const page = $(".page");
  const DEFAULT = "00631L";
  function hashFor(code) {
    const p = new URLSearchParams();
    if (code && code !== (IDX?.default || DEFAULT)) p.set("s", code);
    if (state.range !== "all") p.set("r", state.range);
    const h = p.toString();
    return h ? "#" + h : location.pathname + location.search;
  }
  const wantedCode = () => (new URLSearchParams(location.hash.slice(1)).get("s") || IDX?.default || DEFAULT).toUpperCase();

  function renderStock() {
    renderHeader();
    renderSummary();
    renderKpis();
    renderFilters();
    renderCharts();
    renderDetail();
  }

  let loadSeq = 0;
  async function loadStock(code) {
    const seq = ++loadSeq;
    page.classList.add("loading");
    try {
      const r = await fetch(`s/${encodeURIComponent(code)}.json`, { cache: "no-cache" });
      if (!r.ok) throw new Error(r.status);
      const doc = await r.json();
      if (seq !== loadSeq) return; // 使用者已經又換了別檔
      setData(doc);
      renderStock();
      remember(code);
    } catch (e) {
      if (seq !== loadSeq) return;
      if (!D) {
        if (code !== (IDX?.default || DEFAULT)) return loadStock(IDX?.default || DEFAULT);
        $("#fund").textContent = "";
        $("#summary").textContent = "資料載入失敗，請稍後重新整理。";
      } else {
        const nt = $("#notice");
        nt.hidden = false;
        nt.textContent = `找不到「${code}」的集保資料（只收錄上市、上櫃股票與 ETF）。`;
      }
    } finally {
      if (seq === loadSeq) page.classList.remove("loading");
    }
  }
  window.addEventListener("hashchange", () => {
    const c = wantedCode();
    if (!D || c !== D.stock) loadStock(c);
  });

  // ---------- 搜尋 ----------
  const q = $("#q"), qList = $("#q-list");
  let qItems = [], qActive = -1;
  const RECENT_KEY = "recent";
  function recent() { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch (e) { return []; } }
  function remember(code) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([code, ...recent().filter((c) => c !== code)].slice(0, 6))); } catch (e) {}
  }
  const byCode = new Map();
  function search(text) {
    const s = text.trim().toUpperCase();
    const out = [];
    for (const x of IDX.stocks) {
      const code = x[0], name = x[1].toUpperCase();
      let score;
      if (code === s) score = 0;
      else if (name === s) score = 1;
      else if (code.startsWith(s)) score = 2;
      else if (name.startsWith(s)) score = 3;
      else if (name.includes(s)) score = 4;
      else if (code.includes(s)) score = 5;
      else continue;
      out.push([score, x]);
    }
    out.sort((a, b) => a[0] - b[0] || b[1][3] - a[1][3]); // 同分時集保人數多的在前
    return out.slice(0, 12).map((o) => o[1]);
  }
  function highlight(str, needle) {
    const i = needle ? str.toUpperCase().indexOf(needle.toUpperCase()) : -1;
    if (i < 0) return [str];
    return [str.slice(0, i), el("mark", { text: str.slice(i, i + needle.length) }), str.slice(i + needle.length)];
  }
  function renderList() {
    if (!IDX) return;
    const text = q.value.trim();
    const sections = [];
    if (text) sections.push(["", search(text)]);
    else {
      const rc = recent().map((c) => byCode.get(c)).filter(Boolean);
      if (rc.length) sections.push(["最近看過", rc]);
      sections.push(["集保人數最多", IDX.stocks.filter((x) => !rc.includes(x)).slice(0, rc.length ? 6 : 10)]);
    }
    qItems = [];
    const nodes = [];
    for (const [title, list] of sections) {
      if (title) nodes.push(el("li", { class: "q-sec", role: "presentation", text: title }));
      for (const x of list) {
        const idx = qItems.length;
        qItems.push(x[0]);
        const meta = x[5] < 4 ? `${fmt(x[3])} 人 · ${x[5]} 週` : `${fmt(x[3])} 人`;
        nodes.push(el("li", {
          class: "q-item", role: "option", id: `q-opt-${idx}`, "aria-selected": "false",
          onpointerdown: (e) => { e.preventDefault(); choose(x[0]); },
          onpointermove: () => setActive(idx),
        },
          el("span", { class: "q-code" }, ...highlight(x[0], text)),
          el("span", { class: "q-name" }, ...highlight(x[1], text), el("span", { class: "tag", text: x[2] })),
          el("span", { class: "q-meta", text: meta })));
      }
    }
    if (!qItems.length) nodes.push(el("li", { class: "q-empty", role: "presentation", text: `找不到「${text}」。可以輸入代號（2330）或名稱（台積電）。` }));
    qList.replaceChildren(...nodes);
    qList.hidden = false;
    q.setAttribute("aria-expanded", "true");
    setActive(text && qItems.length ? 0 : -1);
  }
  function setActive(i) {
    qActive = i;
    qList.querySelectorAll(".q-item").forEach((n, j) => n.setAttribute("aria-selected", String(j === i)));
    const n = i >= 0 ? $(`#q-opt-${i}`) : null;
    if (n) { q.setAttribute("aria-activedescendant", n.id); n.scrollIntoView({ block: "nearest" }); }
    else q.removeAttribute("aria-activedescendant");
  }
  function closeList() {
    qList.hidden = true;
    q.setAttribute("aria-expanded", "false");
    qActive = -1;
  }
  function choose(code) {
    closeList();
    q.value = "";
    q.blur();
    if (D && code === D.stock) return;
    const p = new URLSearchParams({ s: code });
    if (state.range !== "all") p.set("r", state.range);
    location.hash = p.toString(); // 由 hashchange 載入，瀏覽器上一頁也能回到前一檔
  }
  q.addEventListener("focus", renderList);
  q.addEventListener("input", renderList);
  q.addEventListener("blur", () => setTimeout(closeList, 120));
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (qList.hidden) renderList();
      const n = qItems.length;
      if (n) setActive(((qActive < 0 ? (e.key === "ArrowDown" ? -1 : 0) : qActive) + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
      e.preventDefault();
    } else if (e.key === "Enter") {
      const code = qItems[qActive >= 0 ? qActive : 0];
      if (code) choose(code);
      e.preventDefault();
    } else if (e.key === "Escape") {
      closeList();
      q.blur();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "")) {
      e.preventDefault();
      q.focus();
    }
  });

  initTheme();
  renderLegend();
  fetch("index.json", { cache: "no-cache" }).then((r) => r.json()).then((j) => {
    IDX = j;
    for (const x of j.stocks) byCode.set(x[0], x);
    if (document.activeElement === q) renderList();
  }).catch(() => { q.placeholder = "搜尋清單載入失敗"; });
  await loadStock(wantedCode());

  let lastW = $(".page").clientWidth, timer = 0;
  new ResizeObserver(() => {
    const w = $(".page").clientWidth;
    if (w === lastW) return;
    lastW = w;
    clearTimeout(timer);
    timer = setTimeout(() => { if (D) { renderKpis(); renderCharts(); } }, 120);
  }).observe($(".page"));
})();
