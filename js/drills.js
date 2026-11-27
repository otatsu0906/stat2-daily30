// 計算ドリルの自動生成
// 数値を毎回ランダムに変えて出題する。誤答の選択肢は「よくある間違い」から作り、
// 選んだ誤答に対して「どこで間違えたか」を返せるようにしている。

const Drills = (() => {
  "use strict";
  const S = typeof Stats !== "undefined" ? Stats : require("./stats.js");

  // ---------- 乱数・表示の小道具 ----------
  const int = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const uni = (a, b) => a + Math.random() * (b - a);
  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const sqrt = Math.sqrt;
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  // 小数d桁に丸めた文字列（-0 は 0 にする）
  function fmt(x, d) {
    const p = Math.pow(10, d);
    let s = (Math.round(x * p) / p).toFixed(d);
    if (/^-0(\.0+)?$/.test(s)) s = s.slice(1);
    return s;
  }
  // 問題文用：末尾の0を消した表記
  const num = (x) => String(parseFloat(x.toFixed(6)));
  const L = (...lines) => lines.join("<br>");

  // 数値の4択を作る。wrongs = [{ v: 値, why: 間違いの説明 }]
  // 選択肢は本番のCBTと同じく小さい順に並べる。
  // opt.gap：選択肢どうしの最小の差。丸め誤差程度しか違わない紛らわしい選択肢を作らないため。
  function numMC(correct, wrongs, d, opt = {}) {
    const unit = Math.pow(10, -d);
    const gap = opt.gap !== undefined ? Math.max(opt.gap, unit) : d === 0 ? 1 : Math.max(2 * unit, Math.abs(correct) * 0.004);
    const ok = (v) => Number.isFinite(v) && (opt.min === undefined || v >= opt.min) && (opt.max === undefined || v <= opt.max);
    const c = fmt(correct, d);
    const items = [{ s: c, v: correct, why: null }];
    const fits = (s, v) => !items.some((it) => it.s === s || Math.abs(Number(it.s) - Number(s)) < gap - 1e-9);
    const add = (v, why) => {
      if (items.length >= 4 || !ok(v)) return;
      const s = fmt(v, d);
      if (fits(s, v)) items.push({ s, v, why });
    };
    for (const w of wrongs) add(w.v, w.why || null);
    // 足りなければもっともらしい値で埋める
    for (const f of [1.25, 0.8, 1.5, 0.6, 1.1, 0.9, 2, 0.5, 1.35, 0.7, 3]) add(correct * f, null);
    const step = Math.max(unit, gap, Math.abs(correct) * 0.05);
    for (let k = 1; items.length < 4 && k < 200; k++) add(correct + step * Math.ceil(k / 2) * (k % 2 ? 1 : -1), null);
    items.sort((a, b) => a.v - b.v);
    return {
      choices: items.map((i) => i.s),
      answer: items.findIndex((i) => i.s === c),
      why: items.map((i) => i.why),
    };
  }

  // 文字の選択肢（正解は先頭で渡す）。order: "keep" なら渡した順のまま
  function textMC(correct, wrongs, order) {
    const items = [{ s: correct, why: null }, ...wrongs.map((w) => ({ s: w.s, why: w.why || null }))];
    if (order !== "keep") shuffle(items);
    return { choices: items.map((i) => i.s), answer: items.findIndex((i) => i.s === correct), why: items.map((i) => i.why) };
  }

  const T = [];
  const def = (id, topic, name, gen) => T.push({ id, topic, name, gen });
  const Q = (q, mc, exp) => ({ q, choices: mc.choices, answer: mc.answer, why: mc.why, exp });

  function table(head, rows) {
    const th = head.map((h) => `<th>${h}</th>`).join("");
    const tr = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
    return `<table class="qtable"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>`;
  }

  // ---------- 記述統計 ----------

  def("d_freq", "center", "度数分布表の平均", () => {
    const w = pick([5, 10, 20]);
    const start = pick([0, 10, 20, 40, 100]);
    const k = int(4, 5);
    const lows = Array.from({ length: k }, (_, i) => start + w * i);
    const mids = lows.map((l) => l + w / 2);
    let freqs;
    do { freqs = Array.from({ length: k }, () => int(1, 12)); } while (new Set(freqs).size < 3);
    const N = sum(freqs);
    const sxf = sum(mids.map((m, i) => m * freqs[i]));
    const mean = sxf / N;
    const modeMid = mids[freqs.indexOf(Math.max(...freqs))];
    const tbl = table(["階級", "階級値", "度数"], lows.map((l, i) => [`${l}以上${l + w}未満`, num(mids[i]), freqs[i]]));
    const mc = numMC(mean, [
      { v: sum(mids) / k, why: "階級値をそのまま平均しています。度数で重みをつけて平均します。" },
      { v: sxf / k, why: "階級の数で割っています。割るのは度数の合計です。" },
      { v: modeMid, why: "最頻値（度数が最も多い階級の階級値）を答えています。" },
    ], 2, { min: 0 });
    return Q(`次の度数分布表から平均を求めよ（小数第2位まで）。${tbl}`, mc,
      L(`平均 = Σ(階級値 × 度数) ÷ 度数の合計`,
        `= ${num(sxf)} ÷ ${N} = <b>${fmt(mean, 2)}</b>`));
  });

  def("d_var", "spread", "分散・不偏分散の計算", () => {
    let devs;
    for (;;) {
      devs = [int(-6, 6), int(-6, 6), int(-6, 6), int(-6, 6)];
      devs.push(-sum(devs));
      if (Math.abs(devs[4]) <= 8 && new Set(devs).size >= 4) break;
    }
    const m = int(10, 60);
    const data = devs.map((d) => m + d).sort((a, b) => a - b);
    const ss = sum(devs.map((d) => d * d));
    const unbiased = Math.random() < 0.6;
    const ans = unbiased ? ss / 4 : ss / 5;
    const mc = numMC(ans, unbiased ? [
      { v: ss / 5, why: "nで割っています。不偏分散は n−1 で割ります。" },
      { v: sqrt(ss / 4), why: "標準偏差（√不偏分散）を答えています。" },
      { v: ss, why: "偏差の2乗の合計のままです。n−1 で割ります。" },
    ] : [
      { v: ss / 4, why: "n−1 で割っています。この問題は n で割る分散です。" },
      { v: sqrt(ss / 5), why: "標準偏差を答えています。" },
      { v: ss, why: "偏差の2乗の合計のままです。n で割ります。" },
    ], 2, { min: 0 });
    const kind = unbiased ? "不偏分散（n−1で割る）" : "分散（nで割る）";
    return Q(`次の5個のデータの${kind}を求めよ。<div class="qdata">${data.join(", ")}</div>`, mc,
      L(`平均 = ${sum(data)} ÷ 5 = ${m}`,
        `偏差の2乗の合計 = ${data.map((x) => `(${x}−${m})²`).join("+")} = ${ss}`,
        `${kind} = ${ss} ÷ ${unbiased ? 4 : 5} = <b>${fmt(ans, 2)}</b>`));
  });

  def("d_corr", "corr", "相関係数の計算", () => {
    const sx = pick([2, 3, 4, 5, 6, 8, 10]);
    const sy = pick([2, 3, 4, 5, 6, 8, 12, 15]);
    const r0 = pick([0.35, 0.42, 0.5, 0.6, 0.75, 0.8, 0.9, -0.4, -0.55, -0.7, -0.85]);
    const cov = Math.round(r0 * sx * sy * 10) / 10;
    const r = cov / (sx * sy);
    const givenVar = Math.random() < 0.5;
    if (givenVar) {
      const vx = sx * sx, vy = sy * sy;
      const mc = numMC(r, [
        { v: cov / (vx * vy), why: "分散の積で割っています。√をとって標準偏差の積で割ります。" },
        { v: cov / vx, why: "回帰直線の傾き（共分散 ÷ xの分散）を計算しています。" },
        { v: cov / (sx + sy), why: "標準偏差の和で割っています。積で割ります。" },
      ], 2, { min: -1, max: 1 });
      return Q(`xの分散が${vx}、yの分散が${vy}、xとyの共分散が${num(cov)}のとき、相関係数は？`, mc,
        L(`標準偏差は sₓ = √${vx} = ${sx}、sᵧ = √${vy} = ${sy}`,
          `r = 共分散 ÷ (sₓ × sᵧ) = ${num(cov)} ÷ ${sx * sy} = <b>${fmt(r, 2)}</b>`));
    }
    const mc = numMC(r, [
      { v: cov / (sx * sx), why: "回帰直線の傾き（共分散 ÷ xの分散）を計算しています。" },
      { v: cov / (sx + sy), why: "標準偏差の和で割っています。積で割ります。" },
      { v: cov / (sx * sx * sy * sy), why: "分散の積で割っています。標準偏差の積で割ります。" },
    ], 2, { min: -1, max: 1 });
    return Q(`xの標準偏差が${sx}、yの標準偏差が${sy}、共分散が${num(cov)}のとき、相関係数は？`, mc,
      L(`r = 共分散 ÷ (sₓ × sᵧ) = ${num(cov)} ÷ (${sx} × ${sy}) = <b>${fmt(r, 2)}</b>`));
  });

  def("d_reg", "reg", "回帰直線の傾き・予測", () => {
    const kind = pick(["slope", "cov", "pred"]);
    const sx = pick([2, 4, 5, 8, 10]);
    const sy = pick([3, 6, 10, 12, 15, 20]);
    const r = pick([0.4, 0.5, 0.6, 0.7, 0.8, 0.9, -0.5, -0.6, -0.8]);
    const b = r * sy / sx;
    if (kind === "slope") {
      const mc = numMC(b, [
        { v: r * sx / sy, why: "sₓ と sᵧ が逆です。傾き = r × sᵧ ÷ sₓ（yの標準偏差が分子）。" },
        { v: r, why: "相関係数をそのまま傾きにしています。" },
        { v: r * sy * sy / (sx * sx), why: "標準偏差ではなく分散の比を掛けています。" },
      ], 2);
      return Q(`xの標準偏差 ${sx}、yの標準偏差 ${sy}、相関係数 ${r} のとき、yをxで予測する回帰直線の傾きは？`, mc,
        L(`傾き b = r × sᵧ ÷ sₓ = ${r} × ${sy} ÷ ${sx} = <b>${fmt(b, 2)}</b>`));
    }
    if (kind === "cov") {
      const vx = sx * sx;
      const cov = Math.round(b * vx * 10) / 10;
      const bb = cov / vx;
      const vy = sy * sy;
      const mc = numMC(bb, [
        { v: cov / sx, why: "xの分散ではなく標準偏差で割っています。" },
        { v: cov / (sx * sy), why: "相関係数を計算しています。" },
        { v: cov / vy, why: "yの分散で割っています。xの分散で割ります。" },
      ], 2);
      return Q(`xの分散 ${vx}、yの分散 ${vy}、共分散 ${num(cov)} のとき、yをxで予測する回帰直線の傾きは？`, mc,
        L(`傾き b = 共分散 ÷ xの分散 = ${num(cov)} ÷ ${vx} = <b>${fmt(bb, 2)}</b>`));
    }
    const xbar = int(20, 80), ybar = int(30, 200);
    let x0; do { x0 = xbar + int(-12, 12); } while (x0 === xbar);
    const y0 = ybar + b * (x0 - xbar);
    const mc = numMC(y0, [
      { v: b * x0, why: "切片を足していません。ŷ = ȳ + b(x₀ − x̄) です。" },
      { v: ybar + r * (x0 - xbar), why: "傾きに相関係数をそのまま使っています（b = r × sᵧ ÷ sₓ）。" },
      { v: ybar + b * x0, why: "x̄ を引いていません。ŷ = ȳ + b(x₀ − x̄) です。" },
    ], 2, { gap: Math.max(0.05, 0.05 * Math.abs(b * (x0 - xbar))) });
    return Q(`x̄ = ${xbar}、ȳ = ${ybar}、sₓ = ${sx}、sᵧ = ${sy}、相関係数 r = ${r}。x = ${x0} のときのyの予測値は？`, mc,
      L(`傾き b = r × sᵧ ÷ sₓ = ${r} × ${sy} ÷ ${sx} = ${num(b)}`,
        `回帰直線は (x̄, ȳ) を通るので ŷ = ȳ + b(x₀ − x̄)`,
        `= ${ybar} + ${num(b)} × (${x0} − ${xbar}) = <b>${fmt(y0, 2)}</b>`));
  });

  // ---------- 確率 ----------

  def("d_bayes", "prob", "ベイズの定理（検査の陽性）", () => {
    const prev = pick([0.001, 0.005, 0.01, 0.02, 0.05, 0.1]);
    const sens = pick([0.8, 0.9, 0.95, 0.99]);
    const spec = pick([0.9, 0.95, 0.98, 0.99]);
    const tp = sens * prev, fp = (1 - spec) * (1 - prev);
    const ans = tp / (tp + fp);
    const mc = numMC(ans, [
      { v: sens, why: "P(陽性｜病気) をそのまま答えています。求めるのは P(病気｜陽性) です。" },
      { v: tp, why: "P(病気 かつ 陽性) です。これを P(陽性) で割ります。" },
      { v: fp, why: "病気でないのに陽性になる確率 P(病気でない かつ 陽性) です。" },
    ], 4, { min: 0, max: 1 });
    const pct = (p) => num(p * 100) + "%";
    return Q(`ある病気の有病率は${pct(prev)}。検査は、病気の人の${pct(sens)}を陽性と判定し、病気でない人の${pct(spec)}を陰性と判定する。陽性と判定された人が実際に病気である確率は？`, mc,
      L(`P(病気 かつ 陽性) = ${num(prev)} × ${num(sens)} = ${num(tp)}`,
        `P(病気でない かつ 陽性) = ${num(1 - prev)} × ${num(1 - spec)} = ${num(fp)}`,
        `P(病気｜陽性) = ${num(tp)} ÷ (${num(tp)} + ${num(fp)}) = <b>${fmt(ans, 4)}</b>`,
        `有病率が低いと、陽性でも病気でない人の割合が大きくなる。`));
  });

  def("d_linear", "rv", "aX+b の期待値・分散", () => {
    const kind = pick(["E", "V", "SD"]);
    const a = pick([-3, -2, 2, 3, 4, 5]);
    let b; do { b = int(-10, 10); } while (b === 0);
    const m = int(2, 20);
    const sign = b > 0 ? `+ ${b}` : `− ${-b}`;
    const Y = `Y = ${a}X ${sign}`;
    if (kind === "E") {
      const ans = a * m + b;
      const mc = numMC(ans, [
        { v: a * m, why: "b を足し忘れています。E[aX + b] = aE[X] + b。" },
        { v: a * (m + b), why: "b にも a を掛けています。" },
        { v: a * a * m + b, why: "期待値では a を2乗しません（2乗するのは分散）。" },
      ], 0);
      return Q(`E[X] = ${m} のとき、${Y} の期待値 E[Y] は？`, mc,
        L(`E[aX + b] = aE[X] + b = ${a} × ${m} ${sign} = <b>${ans}</b>`));
    }
    if (kind === "V") {
      const v = int(2, 16);
      const ans = a * a * v;
      const mc = numMC(ans, [
        { v: Math.abs(a) * v, why: "a を2乗していません。V[aX + b] = a²V[X]。" },
        { v: a * a * v + b, why: "定数 b は分散に影響しません。" },
        { v: Math.abs(a) * v + b, why: "a を2乗し忘れ、b も足しています。" },
      ], 0, { min: 0 });
      return Q(`V[X] = ${v} のとき、${Y} の分散 V[Y] は？`, mc,
        L(`V[aX + b] = a²V[X]（b は消える）`, `= (${a})² × ${v} = <b>${ans}</b>`));
    }
    const sd = pick([2, 3, 4, 5]);
    const v = sd * sd;
    const ans = Math.abs(a) * sd;
    const mc = numMC(ans, [
      { v: a * a * sd, why: "標準偏差は |a| 倍です（a² 倍になるのは分散）。" },
      { v: a * a * v, why: "分散 V[Y] を答えています。√をとります。" },
      { v: Math.abs(a) * sd + b, why: "定数 b は標準偏差に影響しません。" },
    ], 0, { min: 0 });
    return Q(`V[X] = ${v} のとき、${Y} の標準偏差は？`, mc,
      L(`X の標準偏差 = √${v} = ${sd}`, `aX + b の標準偏差 = |a| × ${sd} = ${Math.abs(a)} × ${sd} = <b>${ans}</b>`));
  });

  def("d_varsum", "rv", "独立な確率変数の和の分散", () => {
    const a = pick([1, 2, 3]);
    const b = pick([-3, -2, -1, 1, 2]);
    const vx = int(2, 9), vy = int(2, 9);
    const ans = a * a * vx + b * b * vy;
    const expr = `${a === 1 ? "" : a}X ${b < 0 ? "−" : "+"} ${Math.abs(b) === 1 ? "" : Math.abs(b)}Y`;
    const wr = [
      { v: Math.abs(a) * vx + Math.abs(b) * vy, why: "係数を2乗していません。V[aX + bY] = a²V[X] + b²V[Y]（独立のとき）。" },
      { v: Math.sqrt(ans), why: "標準偏差を答えています。" },
    ];
    if (b < 0) wr.unshift({ v: a * a * vx - b * b * vy, why: "引き算でも、独立なら分散は足し算になります。" });
    else wr.push({ v: (a + b) * (a + b) * (vx + vy) / 2, why: null });
    const mc = numMC(ans, wr, 0, { min: 0 });
    return Q(`X と Y は独立で、V[X] = ${vx}、V[Y] = ${vy}。${expr} の分散は？`, mc,
      L(`独立なので V[aX + bY] = a²V[X] + b²V[Y]`,
        `= ${a * a} × ${vx} + ${b * b} × ${vy} = <b>${ans}</b>`,
        b < 0 ? `（Y の係数が負でも b² は正。分散は足し算）` : ``));
  });

  // ---------- 確率分布 ----------

  def("d_binom", "binpois", "二項分布の分散", () => {
    const kind = Math.random() < 0.65 ? "X" : "ratio";
    const p = pick([0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8]);
    if (kind === "X") {
      const n = pick([10, 20, 25, 40, 50, 100, 200]);
      const ans = n * p * (1 - p);
      const mc = numMC(ans, [
        { v: n * p, why: "期待値 np を答えています。分散は np(1 − p)。" },
        { v: sqrt(ans), why: "標準偏差（√np(1 − p)）を答えています。" },
        { v: n * p * p, why: "(1 − p) ではなく p を掛けています。" },
      ], 2, { min: 0 });
      return Q(`X が二項分布 B(${n}, ${p}) に従うとき、X の分散は？`, mc,
        L(`V[X] = np(1 − p) = ${n} × ${p} × ${num(1 - p)} = <b>${fmt(ans, 2)}</b>`));
    }
    const n = pick([25, 50, 100]);
    const ans = p * (1 - p) / n;
    const mc = numMC(ans, [
      { v: n * p * (1 - p), why: "X の分散です。X/n の分散は n² で割ります。" },
      { v: p * (1 - p), why: "n で割っていません。" },
      { v: sqrt(ans), why: "標準偏差（標準誤差）を答えています。" },
    ], 5, { min: 0 });
    return Q(`X が二項分布 B(${n}, ${p}) に従うとき、標本比率 X/${n} の分散は？`, mc,
      L(`V[X/n] = V[X] ÷ n² = np(1 − p) ÷ n² = p(1 − p) ÷ n`,
        `= ${p} × ${num(1 - p)} ÷ ${n} = <b>${fmt(ans, 5)}</b>`));
  });

  const fact = (k) => (k <= 1 ? 1 : k * fact(k - 1));
  const poi = (lam, k) => Math.exp(-lam) * Math.pow(lam, k) / fact(k);

  def("d_poisson", "binpois", "ポアソン分布の確率", () => {
    const lam = pick([0.5, 1, 1.5, 2, 2.5, 3, 4]);
    if (Math.random() < 0.3) {
      const ans = 1 - Math.exp(-lam);
      const mc = numMC(ans, [
        { v: Math.exp(-lam), why: "0回の確率 P(X = 0) です。1 から引きます。" },
        { v: poi(lam, 1), why: "ちょうど1回の確率 P(X = 1) です。" },
        { v: 1 - poi(lam, 1), why: "1 − P(X = 1) にしています。引くのは P(X = 0) です。" },
      ], 4, { min: 0, max: 1 });
      return Q(`ある窓口に来る客の数は1分あたり平均${lam}人のポアソン分布に従う。ある1分間に少なくとも1人来る確率は？`, mc,
        L(`P(X ≧ 1) = 1 − P(X = 0) = 1 − e^(−${lam})`,
          `= 1 − ${fmt(Math.exp(-lam), 4)} = <b>${fmt(ans, 4)}</b>`));
    }
    const k = pick([0, 1, 2, 3]);
    const ans = poi(lam, k);
    let cum = 0; for (let i = 0; i <= k; i++) cum += poi(lam, i);
    const mc = numMC(ans, [
      { v: Math.pow(lam, k) / fact(k), why: "e^(−λ) を掛け忘れています。" },
      { v: Math.exp(-lam) * Math.pow(lam, k), why: "k! で割り忘れています。" },
      { v: cum, why: "「ちょうど k 回」ではなく「k 回以下」の確率です。" },
    ], 4, { min: 0, max: 1 });
    return Q(`X がポアソン分布 Po(${lam}) に従うとき、P(X = ${k}) は？`, mc,
      L(`P(X = k) = e^(−λ) λᵏ ÷ k!`,
        `= e^(−${lam}) × ${lam}^${k} ÷ ${k}! = ${fmt(Math.exp(-lam), 4)} × ${num(Math.pow(lam, k))} ÷ ${fact(k)} = <b>${fmt(ans, 4)}</b>`));
  });

  def("d_norm", "normal", "正規分布の確率", () => {
    const sigma = pick([2, 3, 4, 5, 6, 8, 10]);
    const mu = pick([50, 60, 70, 100, 120, 170]);
    const k = pick([0.5, 1, 1.25, 1.5, 2, 2.5]);
    const kind = pick(["upper", "lower", "between"]);
    const Qk = S.normUpper(k);
    const wrongSigma = S.normUpper(k / sigma); // 分散で割ってしまった場合
    const head = `X が正規分布 N(${mu}, ${sigma * sigma}) に従うとき、`;
    if (kind === "between") {
      const lo = mu - k * sigma, hi = mu + k * sigma;
      const ans = 1 - 2 * Qk;
      const mc = numMC(ans, [
        { v: 0.5 - Qk, why: "片側だけ（平均から上側の部分）の確率です。両側を足します。" },
        { v: Qk, why: "上側の確率そのものです。" },
        { v: 1 - 2 * wrongSigma, why: "σ ではなく分散 σ² で割って標準化しています。" },
      ], 4, { min: 0, max: 1 });
      return Q(`${head}P(${num(lo)} ≦ X ≦ ${num(hi)}) は？`, mc,
        L(`σ = √${sigma * sigma} = ${sigma}`,
          `標準化：(${num(hi)} − ${mu}) ÷ ${sigma} = ${num(k)}、下限は −${num(k)}`,
          `P(−${num(k)} ≦ Z ≦ ${num(k)}) = 1 − 2 × P(Z > ${num(k)}) = 1 − 2 × ${fmt(Qk, 4)} = <b>${fmt(ans, 4)}</b>`));
    }
    const a = kind === "upper" ? mu + k * sigma : mu - k * sigma;
    const ans = Qk;
    const mc = numMC(ans, [
      { v: 1 - Qk, why: kind === "upper" ? "下側（a 以下）の確率を答えています。" : "上側（a 以上）の確率を答えています。" },
      { v: wrongSigma, why: "σ ではなく分散 σ² で割って標準化しています。" },
      { v: 2 * Qk, why: "両側の確率になっています。片側だけです。" },
    ], 4, { min: 0, max: 1 });
    const ev = kind === "upper" ? `X ≧ ${num(a)}` : `X ≦ ${num(a)}`;
    return Q(`${head}P(${ev}) は？`, mc,
      L(`σ = √${sigma * sigma} = ${sigma}`,
        `標準化：z = (${num(a)} − ${mu}) ÷ ${sigma} = ${kind === "upper" ? "" : "−"}${num(k)}`,
        `${kind === "upper" ? `P(Z ≧ ${num(k)})` : `P(Z ≦ −${num(k)}) = P(Z ≧ ${num(k)})`} = <b>${fmt(ans, 4)}</b>（数表の上側確率）`));
  });

  def("d_other", "otherdist", "一様分布・指数分布", () => {
    if (Math.random() < 0.5) {
      const a = int(0, 5);
      const w = pick([2, 3, 4, 6, 10, 12]);
      const b = a + w;
      const ans = w * w / 12;
      const mc = numMC(ans, [
        { v: w / 12, why: "(b − a) を2乗していません。" },
        { v: w * w / 4, why: "12 で割ります。V = (b − a)² ÷ 12。" },
        { v: (a + b) / 2, why: "期待値 (a + b) ÷ 2 を答えています。" },
      ], 2, { min: 0 });
      return Q(`X が区間 [${a}, ${b}] の一様分布に従うとき、X の分散は？`, mc,
        L(`V[X] = (b − a)² ÷ 12 = ${w}² ÷ 12 = <b>${fmt(ans, 2)}</b>`));
    }
    const mean = pick([2, 4, 5, 10]);
    const t = pick([1, 2, 3, 5]);
    const ans = Math.exp(-t / mean);
    const mc = numMC(ans, [
      { v: 1 - ans, why: "P(X ≦ t)（t 分以内に来る確率）を答えています。" },
      { v: Math.exp(-t * mean), why: "λ = 1 ÷ 平均 です。平均を掛けています。" },
      { v: 1 - t / mean, why: null },
    ], 4, { min: 0.0005, max: 1 });
    return Q(`バスの待ち時間 X（分）は平均${mean}分の指数分布に従う。${t}分より長く待つ確率 P(X > ${t}) は？`, mc,
      L(`平均 ${mean} 分なので λ = 1/${mean}`,
        `P(X > t) = e^(−λt) = e^(−${t}/${mean}) = <b>${fmt(ans, 4)}</b>`));
  });

  // ---------- 標本分布 ----------

  def("d_se", "sampling", "標本平均の標準誤差", () => {
    const n = pick([4, 9, 16, 25, 36, 49, 64, 100]);
    if (Math.random() < 0.6) {
      const sigma = pick([2, 3, 4, 5, 6, 8, 10, 12, 15, 20]);
      const ans = sigma / sqrt(n);
      const mc = numMC(ans, [
        { v: sigma / n, why: "√n ではなく n で割っています。" },
        { v: sigma * sigma / n, why: "分散 σ²/n を答えています。√をとります。" },
        { v: sigma, why: "n で割っていません。標本平均のばらつきは小さくなります。" },
      ], 2, { min: 0 });
      return Q(`母標準偏差 ${sigma} の母集団から大きさ ${n} の標本を無作為に取る。標本平均の標準偏差（標準誤差）は？`, mc,
        L(`標準誤差 = σ ÷ √n = ${sigma} ÷ ${sqrt(n)} = <b>${fmt(ans, 2)}</b>`));
    }
    const v = pick([4, 9, 16, 25, 36, 50, 64, 100]);
    const ans = v / n;
    const mc = numMC(ans, [
      { v: v / sqrt(n), why: "分散のときは √n ではなく n で割ります。" },
      { v: sqrt(v) / sqrt(n), why: "標準偏差（標準誤差）を答えています。" },
      { v: v / (n * n), why: "n² で割っています。V[X̄] = σ² ÷ n。" },
    ], 3, { min: 0 });
    return Q(`母分散 ${v} の母集団から大きさ ${n} の標本を無作為に取る。標本平均 X̄ の分散は？`, mc,
      L(`V[X̄] = σ² ÷ n = ${v} ÷ ${n} = <b>${fmt(ans, 3)}</b>`));
  });

  // ---------- 推定 ----------

  def("d_ci_z", "ci_mean", "母平均の信頼区間（σ既知）", () => {
    const xbar = int(400, 1500) / 10;
    const sigma = pick([3, 4, 5, 6, 8, 10, 12, 15]);
    const n = pick([16, 25, 36, 49, 64, 81, 100]);
    const conf = Math.random() < 0.7 ? 95 : 99;
    const z = conf === 95 ? 1.96 : 2.576;
    const zo = conf === 95 ? 2.576 : 1.96;
    const upper = Math.random() < 0.5;
    const sgn = upper ? 1 : -1;
    const se = sigma / sqrt(n);
    const ans = xbar + sgn * z * se;
    const mc = numMC(ans, [
      { v: xbar + sgn * z * sigma / n, why: "√n ではなく n で割っています。" },
      { v: xbar + sgn * zo * se, why: `信頼係数 ${conf}% の値を取り違えています（${conf}% は ${z}）。` },
      { v: xbar + sgn * 1.645 * se, why: "1.645 は片側5%の値です。両側95%は 1.96。" },
      { v: xbar + sgn * z * sigma, why: "σ/√n ではなく σ をそのまま使っています。" },
    ], 2, { gap: 0.05 * z * se });
    return Q(`母標準偏差 ${sigma} の正規母集団から大きさ ${n} の標本を取り、標本平均 ${num(xbar)} を得た。母平均の${conf}%信頼区間の${upper ? "上限" : "下限"}は？`, mc,
      L(`σ が既知なので x̄ ± z × σ/√n（${conf}% → z = ${z}）`,
        `σ/√n = ${sigma} ÷ ${sqrt(n)} = ${num(se)}`,
        `${upper ? "上限" : "下限"} = ${num(xbar)} ${upper ? "+" : "−"} ${z} × ${num(se)} = <b>${fmt(ans, 2)}</b>`));
  });

  def("d_ci_t", "ci_mean", "母平均の信頼区間（σ未知・t分布）", () => {
    const n = pick([5, 6, 8, 9, 10, 12, 15, 16, 20, 25]);
    const df = n - 1;
    const xbar = int(100, 900) / 10;
    const giveVar = Math.random() < 0.4;
    const s = giveVar ? pick([2, 3, 4, 5, 6]) : pick([1.2, 2, 2.5, 3, 3.6, 4, 5]);
    const t = S.tUpper(0.025, df);
    const tn = S.tUpper(0.025, n);
    const se = s / sqrt(n);
    const ans = xbar + t * se;
    const wr = [
      { v: xbar + 1.96 * se, why: "σ 未知の小標本なので、z（1.96）ではなく t 分布の値を使います。" },
      { v: xbar + tn * se, why: `自由度は n ではなく n − 1 = ${df} です。` },
      { v: xbar + t * s / n, why: "√n ではなく n で割っています。" },
    ];
    if (giveVar) wr.unshift({ v: xbar + t * s * s / sqrt(n), why: "不偏分散のまま使っています。√をとって s にします。" });
    const mc = numMC(ans, wr, 2, { gap: 0.05 * t * se });
    const sText = giveVar ? `不偏分散 ${s * s}` : `不偏分散の正の平方根 s = ${num(s)}`;
    return Q(`正規母集団から大きさ ${n} の標本を取り、標本平均 ${num(xbar)}、${sText} を得た。母平均の95%信頼区間の上限は？（t分布表を使う）`, mc,
      L(giveVar ? `s = √${s * s} = ${s}` : `s = ${num(s)}`,
        `自由度 n − 1 = ${df}、t₀.₀₂₅(${df}) = ${fmt(t, 3)}`,
        `s/√n = ${num(s)} ÷ √${n} = ${fmt(se, 4)}`,
        `上限 = ${num(xbar)} + ${fmt(t, 3)} × ${fmt(se, 4)} = <b>${fmt(ans, 2)}</b>`));
  });

  def("d_ci_p", "ci_prop", "母比率の信頼区間", () => {
    const n = pick([100, 200, 400, 500, 1000]);
    const p = pick([0.1, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6]);
    const x = Math.round(n * p);
    const se = sqrt(p * (1 - p) / n);
    const ans = p + 1.96 * se;
    const mc = numMC(ans, [
      { v: p + 1.96 * p * (1 - p) / n, why: "√をとり忘れています。" },
      { v: p + 1.96 * sqrt(p * (1 - p)) / n, why: "n にも √ が必要です（√(p̂(1−p̂)/n)）。" },
      { v: p + 1.645 * se, why: "1.645 は片側5%の値です。95%信頼区間は 1.96。" },
      { v: p + 1.96 * sqrt(p * (1 - p)), why: "n で割っていません。" },
    ], 3, { min: 0, max: 1, gap: 0.05 * 1.96 * se });
    return Q(`無作為に選んだ ${n} 人のうち ${x} 人が賛成だった。賛成の母比率の95%信頼区間の上限は？`, mc,
      L(`p̂ = ${x} ÷ ${n} = ${p}`,
        `標準誤差 = √(p̂(1 − p̂)/n) = √(${p} × ${num(1 - p)} ÷ ${n}) = ${fmt(se, 4)}`,
        `上限 = ${p} + 1.96 × ${fmt(se, 4)} = <b>${fmt(ans, 3)}</b>`));
  });

  const ceil = (x) => Math.ceil(x - 1e-9);

  def("d_nsize", "ci_prop", "必要な標本の大きさ", () => {
    if (Math.random() < 0.55) {
      const e = pick([0.01, 0.02, 0.03, 0.04, 0.05]);
      const raw = Math.pow(1.96 / e, 2) * 0.25;
      const ans = ceil(raw);
      const mc = numMC(ans, [
        { v: ceil(Math.pow(1.96 / e, 2)), why: "p(1 − p) = 0.25 を掛け忘れています。" },
        { v: ceil(Math.pow(1.645 / e, 2) * 0.25), why: "1.645 は片側5%の値です。95%は 1.96。" },
        { v: ceil(1.96 * 1.96 * 0.25 / e), why: "e も2乗します。" },
      ], 0, { min: 1 });
      return Q(`母比率を95%信頼区間で推定したい。区間の半分の幅（誤差）を ${num(e)} 以下にするのに必要な最小の標本の大きさは？（母比率の見当はつかないものとする）`, mc,
        L(`見当がつかないので p(1 − p) が最大になる p = 0.5（p(1 − p) = 0.25）を使う`,
          `1.96 × √(0.25/n) ≦ ${num(e)} → n ≧ (1.96 ÷ ${num(e)})² × 0.25 = ${num(raw)}`,
          `切り上げて <b>${ans}</b>`));
    }
    const sigma = pick([5, 10, 12, 15, 20]);
    const e = pick([1, 2, 2.5, 3]);
    const raw = Math.pow(1.96 * sigma / e, 2);
    const ans = ceil(raw);
    const mc = numMC(ans, [
      { v: ceil(1.96 * sigma / e), why: "2乗を忘れています。" },
      { v: ceil(Math.pow(2.576 * sigma / e, 2)), why: "2.576 は99%の値です。95%は 1.96。" },
      { v: ceil(Math.pow(1.96 / e, 2) * sigma), why: "σ も2乗します（σ²）。" },
    ], 0, { min: 1 });
    return Q(`母標準偏差 ${sigma} の母集団で母平均を95%信頼区間で推定したい。区間の半分の幅を ${num(e)} 以下にするのに必要な最小の標本の大きさは？`, mc,
      L(`1.96 × ${sigma}/√n ≦ ${num(e)} → n ≧ (1.96 × ${sigma} ÷ ${num(e)})² = ${fmt(raw, 2)}`,
        `切り上げて <b>${ans}</b>`));
  });

  def("d_ci_var", "ci_prop", "母分散の信頼区間", () => {
    const n = pick([8, 10, 11, 13, 16, 21]);
    const df = n - 1;
    const s2 = pick([4, 6.5, 9, 12, 16, 25]);
    const hi = S.chi2Upper(0.025, df);  // 上側2.5%点（大きい方）
    const lo = S.chi2Upper(0.975, df);  // 上側97.5%点（小さい方）
    const upper = Math.random() < 0.5;
    const ss = df * s2;
    const ans = upper ? ss / lo : ss / hi;
    const mc = numMC(ans, [
      { v: upper ? ss / hi : ss / lo, why: `${upper ? "下限" : "上限"}を計算しています。${upper ? "上限は小さい方の χ² 値で割ります" : "下限は大きい方の χ² 値で割ります"}。` },
      { v: upper ? n * s2 / lo : n * s2 / hi, why: `分子は (n − 1)s² です（n を掛けています）。` },
      { v: upper ? ss / S.chi2Upper(0.975, n) : ss / S.chi2Upper(0.025, n), why: `自由度は n − 1 = ${df} です。` },
    ], 2, { min: 0 });
    return Q(`正規母集団から大きさ ${n} の標本を取り、不偏分散 ${num(s2)} を得た。母分散の95%信頼区間の${upper ? "上限" : "下限"}は？（χ²分布表を使う）`, mc,
      L(`(n − 1)s² = ${df} × ${num(s2)} = ${num(ss)}、自由度 ${df}`,
        `χ²の上側2.5%点 = ${fmt(hi, 3)}、上側97.5%点 = ${fmt(lo, 3)}`,
        `区間は [${num(ss)} ÷ ${fmt(hi, 3)}, ${num(ss)} ÷ ${fmt(lo, 3)}]（左右非対称）`,
        `${upper ? "上限" : "下限"} = <b>${fmt(ans, 2)}</b>`));
  });

  // ---------- 検定 ----------

  def("d_t_stat", "test_mean", "t検定の検定統計量", () => {
    const mu0 = pick([50, 100, 200, 500]);
    const n = pick([9, 16, 25, 36, 49, 64, 100]);
    const s = pick([2, 3, 4, 5, 6, 8, 10, 12]);
    const shift = (Math.random() < 0.5 ? -1 : 1) * (s / sqrt(n)) * uni(0.5, 3.2);
    const xbar = Math.round((mu0 + shift) * 10) / 10;
    const d = xbar - mu0;
    const ans = d / (s / sqrt(n));
    const mc = numMC(ans, [
      { v: d / s, why: "s ではなく s/√n で割ります。" },
      { v: d / (s / n), why: "√n ではなく n で割っています。" },
      { v: d / (s / sqrt(n - 1)), why: "√(n − 1) ではなく √n で割ります（自由度の n − 1 と混同）。" },
    ], 2, { gap: 0.02 * Math.abs(ans) });
    return Q(`母平均 μ = ${mu0} かどうかを検定する。大きさ ${n} の標本で標本平均 ${num(xbar)}、不偏分散の正の平方根 s = ${s} を得た。検定統計量 t の値は？`, mc,
      L(`t = (x̄ − μ₀) ÷ (s/√n)`,
        `= (${num(xbar)} − ${mu0}) ÷ (${s} ÷ ${sqrt(n)}) = ${num(d)} ÷ ${num(s / sqrt(n))} = <b>${fmt(ans, 2)}</b>`));
  });

  def("d_t_decide", "test", "t検定の判定（棄却域）", () => {
    const n = int(6, 25), df = n - 1;
    const kind = pick(["two5", "two5", "one5", "two1"]);
    const alpha = kind === "two1" ? 0.01 : 0.05;
    const two = kind !== "one5";
    const crit = S.tUpper(two ? alpha / 2 : alpha, df);
    let wrongCrit, wrongWhy;
    if (Math.random() < 0.5) {
      wrongCrit = S.tUpper(two ? alpha : alpha / 2, df);
      wrongWhy = two ? `両側検定なので上側${num(alpha * 50)}%点を使います（片側の値を使っています）。` : `片側検定なので上側${num(alpha * 100)}%点を使います（両側の値を使っています）。`;
    } else {
      wrongCrit = S.tUpper(two ? alpha / 2 : alpha, n);
      wrongWhy = `自由度は n ではなく n − 1 = ${df} です。`;
    }
    if (fmt(wrongCrit, 3) === fmt(crit, 3)) {
      wrongCrit = S.tUpper(two ? alpha : alpha / 2, df);
      wrongWhy = two ? `両側検定なので上側${num(alpha * 50)}%点を使います（片側の値を使っています）。` : `片側検定なので上側${num(alpha * 100)}%点を使います（両側の値を使っています）。`;
    }
    let ratio; do { ratio = uni(0.6, 1.45); } while (Math.abs(ratio - 1) < 0.06);
    let t = crit * ratio;
    if (two && Math.random() < 0.4) t = -t;
    const tv = Number(fmt(t, 2));
    const reject = Math.abs(tv) > crit;
    const c3 = fmt(crit, 3), w3 = fmt(wrongCrit, 3);
    const lowFirst = crit < wrongCrit;
    const [ca, cb] = lowFirst ? [c3, w3] : [w3, c3];
    const opts = [`境界 ${ca}、H₀ を棄却する`, `境界 ${ca}、H₀ を棄却しない`, `境界 ${cb}、H₀ を棄却する`, `境界 ${cb}、H₀ を棄却しない`];
    const correct = `境界 ${c3}、H₀ を${reject ? "棄却する" : "棄却しない"}`;
    const why = opts.map((o) => {
      if (o === correct) return null;
      if (o.startsWith(`境界 ${c3}`)) return "境界の値は合っていますが、判定が逆です。|t| が境界より大きければ棄却します。";
      return wrongWhy;
    });
    const H1 = two ? "μ ≠ μ₀" : "μ > μ₀";
    const pt = two ? num(alpha * 50) : num(alpha * 100);
    return {
      q: `母平均の t 検定。標本の大きさ n = ${n}、検定統計量 t = ${fmt(tv, 2)}。対立仮説 H₁: ${H1}、有意水準 ${num(alpha * 100)}% のとき、正しいものは？`,
      choices: opts, answer: opts.indexOf(correct), why,
      exp: L(`自由度 n − 1 = ${df}`,
        `${two ? "両側" : "片側"}${num(alpha * 100)}%なので t 分布の上側${pt}%点を使う：${c3}`,
        `${two ? `|t| = ${fmt(Math.abs(tv), 2)}` : `t = ${fmt(tv, 2)}`} ${reject ? ">" : "≦"} ${c3} なので <b>H₀ を${reject ? "棄却する" : "棄却しない"}</b>`),
    };
  });

  def("d_z_prop", "test_prop", "母比率の検定統計量", () => {
    const p0 = pick([0.5, 0.4, 0.3, 0.2]);
    const n = pick([100, 200, 400, 500, 1000]);
    const se0 = sqrt(p0 * (1 - p0) / n);
    let x;
    do { x = Math.round(n * (p0 + (Math.random() < 0.5 ? -1 : 1) * se0 * uni(0.8, 3.2))); } while (x <= 0 || x >= n);
    const ph = x / n;
    const ans = (ph - p0) / se0;
    const mc = numMC(ans, [
      { v: (ph - p0) / sqrt(ph * (1 - ph) / n), why: "検定では分母に帰無仮説の値 p₀ を使います（p̂ を使っています）。" },
      { v: (ph - p0) / sqrt(p0 * (1 - p0)), why: "n で割っていません。√(p₀(1 − p₀)/n) です。" },
      { v: (ph - p0) / (p0 * (1 - p0) / n), why: "√をとり忘れています。" },
    ], 2, { gap: 0.02 * Math.abs(ans) });
    return Q(`ある政策の支持率が ${p0} かどうかを検定する。${n} 人を調べたら ${x} 人が支持した。検定統計量 z の値は？`, mc,
      L(`p̂ = ${x} ÷ ${n} = ${num(ph)}`,
        `z = (p̂ − p₀) ÷ √(p₀(1 − p₀)/n) = (${num(ph)} − ${p0}) ÷ √(${p0} × ${num(1 - p0)} ÷ ${n})`,
        `= ${num(ph - p0)} ÷ ${fmt(se0, 4)} = <b>${fmt(ans, 2)}</b>`));
  });

  def("d_chisq", "chisq", "χ²検定（期待度数・統計量・自由度）", () => {
    const kind = pick(["expected", "stat", "df"]);
    if (kind === "expected") {
      const N = pick([100, 200, 300, 400, 500]);
      const R1 = Math.round(N * pick([0.3, 0.4, 0.45, 0.6]));
      const C1 = Math.round(N * pick([0.2, 0.25, 0.35, 0.5, 0.55]));
      const E = R1 * C1 / N;
      let O11;
      do { O11 = Math.round(E + int(-12, 12)); } while (O11 < 1 || R1 - O11 < 1 || C1 - O11 < 1 || N - R1 - C1 + O11 < 1 || O11 === Math.round(E));
      const R2 = N - R1, C2 = N - C1;
      const tbl = table(["", "はい", "いいえ", "計"], [
        ["男性", O11, R1 - O11, R1], ["女性", C1 - O11, R2 - (C1 - O11), R2], ["計", C1, C2, N]]);
      const mc = numMC(E, [
        { v: N / 4, why: "総数をセル数で割っています。独立性の検定の期待度数は 行計 × 列計 ÷ 総数。" },
        { v: R1 / 2, why: "行の合計を列の数で割っています。" },
        { v: O11, why: "観測度数そのものです。" },
      ], 1, { min: 0 });
      return Q(`次の分割表で独立性の検定をする。「男性・はい」のセルの期待度数は？${tbl}`, mc,
        L(`期待度数 = 行の合計 × 列の合計 ÷ 総数`, `= ${R1} × ${C1} ÷ ${N} = <b>${fmt(E, 1)}</b>`));
    }
    if (kind === "stat") {
      const E = pick([20, 25, 30, 50]);
      let devs;
      for (;;) {
        devs = [int(-10, 10), int(-10, 10), int(-10, 10)];
        devs.push(-sum(devs));
        if (Math.abs(devs[3]) <= 12 && devs.some((d) => d !== 0)) break;
      }
      const obs = devs.map((d) => E + d);
      const ss = sum(devs.map((d) => d * d));
      const ans = ss / E;
      const tbl = table(["", "A", "B", "C", "D"], [["観測度数", ...obs], ["期待度数", E, E, E, E]]);
      const mc = numMC(ans, [
        { v: ss, why: "期待度数で割っていません。" },
        { v: sum(devs.map((d, i) => d * d / obs[i])), why: "観測度数で割っています。割るのは期待度数です。" },
        { v: sum(devs.map((d) => Math.abs(d))) / E, why: "差を2乗していません。" },
      ], 2, { min: 0 });
      return Q(`4つの商品 A〜D の選ばれ方が均等かを適合度検定で調べる。χ² 統計量の値は？${tbl}`, mc,
        L(`χ² = Σ (観測 − 期待)² ÷ 期待`,
          `= (${devs.map((d) => `${d}²`).join(" + ")}) ÷ ${E} = ${ss} ÷ ${E} = <b>${fmt(ans, 2)}</b>`,
          `（自由度は 4 − 1 = 3）`));
    }
    const r = int(2, 4), c = int(2, 5);
    const ans = (r - 1) * (c - 1);
    const mc = numMC(ans, [
      { v: r * c - 1, why: "セル数 − 1 は（推定なしの）適合度検定の考え方です。" },
      { v: (r - 1) + (c - 1), why: "足し算ではなく掛け算です：(行 − 1) × (列 − 1)。" },
      { v: r * c, why: "セルの数そのものです。" },
    ], 0, { min: 1 });
    return Q(`${r} 行 × ${c} 列の分割表で独立性の χ² 検定を行う。自由度は？`, mc,
      L(`自由度 = (行数 − 1) × (列数 − 1) = ${r - 1} × ${c - 1} = <b>${ans}</b>`));
  });

  def("d_anova", "anova", "一元配置分散分析のF値", () => {
    const k = pick([3, 4, 5]);
    const m = pick([4, 5, 6, 8, 10]);
    const N = k * m;
    const msw = pick([2, 2.5, 3, 4, 5, 6]);
    const ssw = msw * (N - k);
    const ssb = Math.round(uni(0.8, 6) * msw * (k - 1));
    const F = (ssb / (k - 1)) / (ssw / (N - k));
    const mc = numMC(F, [
      { v: ssb / ssw, why: "平方和のまま割っています。それぞれ自由度で割って平均平方にします。" },
      { v: (ssb / k) / (ssw / N), why: "自由度が違います。群間は k − 1、群内は N − k。" },
      { v: (ssb / (k - 1)) / (ssw / (N - 1)), why: `群内の自由度は N − k = ${N - k} です。` },
    ], 2, { min: 0 });
    return Q(`${k} 群（各 ${m} 人、計 ${N} 人）の一元配置分散分析で、群間平方和 ${num(ssb)}、群内平方和 ${num(ssw)} だった。F 値は？`, mc,
      L(`群間の平均平方 = ${num(ssb)} ÷ (${k} − 1) = ${fmt(ssb / (k - 1), 3)}`,
        `群内の平均平方 = ${num(ssw)} ÷ (${N} − ${k}) = ${fmt(ssw / (N - k), 3)}`,
        `F = ${fmt(ssb / (k - 1), 3)} ÷ ${fmt(ssw / (N - k), 3)} = <b>${fmt(F, 2)}</b>`));
  });

  // 1問にかかる時間の目安（秒）。毎日のメニューを時間で組むのに使う
  const SEC = {
    d_freq: 150, d_var: 150, d_corr: 90, d_reg: 120, d_bayes: 150, d_linear: 60, d_varsum: 60,
    d_binom: 75, d_poisson: 120, d_norm: 120, d_other: 90, d_se: 60, d_ci_z: 120, d_ci_t: 150,
    d_ci_p: 150, d_nsize: 120, d_ci_var: 180, d_t_stat: 120, d_t_decide: 90, d_z_prop: 150,
    d_chisq: 120, d_anova: 150,
  };
  T.forEach((t) => { t.sec = SEC[t.id] || 120; });

  const byId = Object.fromEntries(T.map((t) => [t.id, t]));
  return { templates: T, byId, fmt, numMC, textMC, shuffle };
})();

if (typeof module !== "undefined") module.exports = Drills;
