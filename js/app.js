// 統計検定2級 毎日30分 — 画面と学習ロジック
// 学習記録はこの端末の localStorage にだけ保存する（サーバーなし・API なし）。

(() => {
  "use strict";

  const KEY = "stat2-study-v1";
  const APP_VERSION = "1.0.1";
  const DAY_START_HOUR = 4; // 深夜4時までは前日扱い（夜遅くの勉強を前日に数える）
  const INTERVAL = [1, 3, 7, 14, 30]; // ○が続いたときの次の復習までの日数
  const MARK = ["①", "②", "③", "④", "⑤"];
  const SEC_LABEL = { review: "復習", new: "新しい論点", mix: "演習", retry: "もう一度", focus: "論点練習" };

  // ---------- データの索引 ----------
  const TOPIC = Object.fromEntries(TOPICS.map((t, i) => [t.id, Object.assign({ order: i }, t)]));
  const CONCEPT = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));
  const ITEMS = [
    ...CONCEPTS.map((c) => ({ id: c.id, topic: c.topic, kind: "concept", name: c.q })),
    ...Drills.templates.map((d) => ({ id: d.id, topic: d.topic, kind: "drill", name: d.name })),
  ];
  const ITEM = Object.fromEntries(ITEMS.map((i) => [i.id, i]));
  const itemsOf = (tid) => ITEMS.filter((i) => i.topic === tid);
  const GROUPS = [...new Set(TOPICS.map((t) => t.group))];

  // ---------- 日付 ----------
  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => ymd(new Date(Date.now() - DAY_START_HOUR * 3600e3));
  const parts = (s) => { const [y, m, d] = s.split("-").map(Number); return [y, m - 1, d]; };
  const parseDay = (s) => new Date(...parts(s));
  const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return ymd(d); };
  const diffDays = (a, b) => Math.round((Date.UTC(...parts(b)) - Date.UTC(...parts(a))) / 864e5);
  const WD = "日月火水木金土";
  const isWeekend = (s) => { const w = parseDay(s).getDay(); return w === 0 || w === 6; };
  const jpDate = (s) => { const d = parseDay(s); return `${d.getMonth() + 1}/${d.getDate()}(${WD[d.getDay()]})`; };
  function weekdaysBetween(a, b) {
    let n = 0;
    for (let s = a; s <= b; s = addDays(s, 1)) if (!isWeekend(s)) n++;
    return n;
  }
  const validDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

  // ---------- 保存 ----------
  function defaults() {
    return {
      v: 1,
      setupDone: false,
      startDate: null, // 使い始めた日（論点を読むペースの起点）
      settings: { examDate: "2027-03-14", readEnd: "2027-01-31", dailyMinutes: 30 },
      read: {},     // 論点ID → 読んだ日
      items: {},    // 問題ID → { box, due, n, ok, so, ng, last, lastR }
      days: {},     // 日付 → { n, ok, sec, reads, desk, done }
      desk: {},     // 論点ID → { r: "o"|"s"|"x", date }（机での自己評価）
      papers: [],   // 公式問題集の記録 { date, label, score, total, topics }
      session: null, // 今日のメニュー
      focus: null,   // 論点ごとの練習
      lastBackup: null,
    };
  }

  let storageOK = true;
  try { localStorage.setItem("__t", "1"); localStorage.removeItem("__t"); } catch (e) { storageOK = false; }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      return normalize(JSON.parse(raw));
    } catch (e) {
      return defaults();
    }
  }
  function normalize(s) {
    const d = defaults();
    const out = Object.assign(d, s || {});
    out.settings = Object.assign(defaults().settings, (s && s.settings) || {});
    if (![15, 20, 30, 45].includes(out.settings.dailyMinutes)) out.settings.dailyMinutes = 30;
    delete out.settings.dailyDrills;
    for (const k of ["read", "items", "days", "desk"]) if (!out[k] || typeof out[k] !== "object") out[k] = {};
    if (!validDay(out.startDate)) out.startDate = Object.values(out.read).sort()[0] || null;
    if (!Array.isArray(out.papers)) out.papers = [];
    // 削除された問題・論点を参照していたら取り除く
    for (const id of Object.keys(out.items)) if (!ITEM[id]) delete out.items[id];
    for (const id of Object.keys(out.read)) if (!TOPIC[id]) delete out.read[id];
    for (const ses of [out.session, out.focus]) {
      if (ses && Array.isArray(ses.queue)) ses.queue = ses.queue.filter((st) => (st.t === "read" ? TOPIC[st.topic] : ITEM[st.id]));
    }
    if (out.session && !Array.isArray(out.session.queue)) out.session = null;
    if (out.focus && !Array.isArray(out.focus.queue)) out.focus = null;
    return out;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); storageOK = true; } catch (e) { storageOK = false; }
  }

  let state = load();

  // 画面だけの一時状態（保存しない）
  const ui = { lastView: null, quick: false, toolTab: "calc", sheet: null, calc: { expr: "", result: null, ans: 0, error: false } };

  // ---------- 記録と集計 ----------
  function dayRec(d = today()) {
    if (!state.days[d]) state.days[d] = { n: 0, ok: 0, sec: 0, reads: 0, desk: false, done: false };
    return state.days[d];
  }
  const active = (d) => { const r = state.days[d]; return !!(r && (r.n > 0 || r.reads > 0 || r.desk)); };
  function streak() {
    let d = today();
    if (!active(d)) d = addDays(d, -1);
    let n = 0;
    while (active(d)) { n++; d = addDays(d, -1); }
    return n;
  }
  function topicStats(tid) {
    let n = 0, ok = 0;
    for (const it of itemsOf(tid)) { const s = state.items[it.id]; if (s) { n += s.n; ok += s.ok; } }
    return { n, ok, rate: n ? ok / n : null };
  }
  // 苦手：自分の平均より10ポイント以上低い（または5割未満の）論点と、
  // 机で△・×をつけてから3週間以内の論点
  function overallRate() {
    let n = 0, ok = 0;
    for (const s of Object.values(state.items)) { n += s.n; ok += s.ok; }
    return n ? ok / n : null;
  }
  // 机で△・×をつけてから3週間以内なら、その評価（"s" か "x"）を返す
  function deskFlag(tid) {
    const dk = state.desk[tid];
    return dk && dk.r !== "o" && diffDays(dk.date, today()) <= 21 ? dk.r : null;
  }
  function isWeak(tid, overall = overallRate()) {
    if (deskFlag(tid)) return true;
    const st = topicStats(tid);
    return st.n >= 4 && (st.rate < 0.5 || (overall !== null && st.rate < overall - 0.1));
  }
  function recordItem(id, r) {
    const s = state.items[id] || { box: 0, n: 0, ok: 0, so: 0, ng: 0 };
    s.n++;
    if (r === "o") { s.ok++; s.box = Math.min(s.box + 1, 4); s.due = addDays(today(), INTERVAL[s.box]); }
    else if (r === "s") { s.so++; s.box = 0; s.due = addDays(today(), 2); }
    else { s.ng++; s.box = 0; s.due = addDays(today(), 1); }
    s.last = today();
    s.lastR = r;
    state.items[id] = s;
  }
  const unreadTopics = () => TOPICS.filter((t) => !state.read[t.id]);
  const readSet = () => new Set(Object.keys(state.read));

  function phase(d = today()) {
    const left = diffDays(d, state.settings.examDate);
    if (left < 0) return "after";
    if (left <= 14) return "final";
    if (unreadTopics().length) return "input";
    return "practice";
  }
  const PHASE_LABEL = { input: "インプット期", practice: "過去問期", final: "直前期", after: "試験後" };

  // 目標日までに全論点を読むとしたら、日付 d の時点で読んでいるはずの論点数（平日だけで均等に割る）
  function plannedRead(d) {
    const N = TOPICS.length;
    const start = state.startDate || d;
    const end = state.settings.readEnd;
    if (d >= end) return N;
    const total = weekdaysBetween(start, end);
    if (total <= 0) return N;
    return Math.min(N, Math.ceil((N * weekdaysBetween(start, d)) / total));
  }
  // 今日新しく読む論点（0〜2個）
  function newTopicsFor(d) {
    if (phase(d) !== "input") return [];
    const unread = unreadTopics();
    const readN = TOPICS.length - unread.length;
    let n = Math.max(0, plannedRead(d) - readN);
    if (readN === 0) n = Math.max(n, 1);                 // 初日は曜日に関係なく始める
    if (isWeekend(d) && readN > 0 && n < 2) n = 0;        // 週末は机の日。大きく遅れたときだけ
    n = Math.min(n, 2);
    // 問題の少ない軽い論点が続くときは2つまとめて読む
    if (n === 1 && unread[1] && itemsOf(unread[0].id).length <= 2 && itemsOf(unread[1].id).length <= 2) n = 2;
    return unread.slice(0, n);
  }
  function pace(d = today()) {
    const N = TOPICS.length;
    const readN = N - unreadTopics().length;
    const end = state.settings.readEnd;
    if (readN >= N) return { ok: true, msg: "全論点を読み終わりました。週末は公式問題集で実戦練習です。" };
    const gap = plannedRead(d) - readN;
    if (gap > 0) return { ok: false, msg: `予定より${gap}論点遅れています。1日2論点の日を作って取り戻します（目標 ${jpDate(end)}）。` };
    if (gap < 0) return { ok: true, msg: `予定より${-gap}論点先に進んでいます（目標 ${jpDate(end)}・${readN}/${N}論点）。` };
    return { ok: true, msg: `予定どおりです。${jpDate(end)}までに全${N}論点を読み終わります（いま${readN}/${N}）。` };
  }

  // ---------- 今日のメニューを組む ----------
  function weight(it, d, overall = overallRate()) {
    const s = state.items[it.id];
    let w = 1;
    if (!s) w += 3;
    else {
      w += (4 - s.box) * 0.7;
      if (s.lastR === "x") w += 1.5; else if (s.lastR === "s") w += 0.8;
      w += Math.min(diffDays(s.last, d) / 7, 2);
    }
    if (isWeak(it.topic, overall)) w += 2;
    return w;
  }
  function sampleWeighted(pool, k, wf) {
    const arr = pool.map((x) => ({ x, w: Math.max(wf(x), 0.01) }));
    const out = [];
    while (out.length < k && arr.length) {
      let r = Math.random() * arr.reduce((a, b) => a + b.w, 0);
      let i = 0;
      for (; i < arr.length - 1; i++) { r -= arr[i].w; if (r <= 0) break; }
      out.push(arr[i].x);
      arr.splice(i, 1);
    }
    return out;
  }
  // 同じ問題が続かないように並べ替える
  function spread(q) {
    for (let i = 1; i < q.length; i++) {
      if (q[i].t === "item" && q[i - 1].t === "item" && q[i].id === q[i - 1].id) {
        const k = q.findIndex((s, j) => j > i && s.t === "item" && s.id !== q[i].id && s.sec === q[i].sec);
        if (k > 0) [q[i], q[k]] = [q[k], q[i]];
      }
    }
    return q;
  }

  // 1つあたりの時間の目安（秒）。計算ドリルは問題ごとに drills.js で決めている
  const COST = { read: 180, concept: 60 };
  const costOf = (it) => (it.kind === "drill" ? Drills.byId[it.id].sec : COST.concept);

  // メニューは「1日に使える時間」に収まるように組む。
  // ×の問題を最後にもう一度出す分として2割残す。週末は机が主役なのでスマホは半分。
  const REVIEW_SHARE = { input: 0.6, practice: 0.75, final: 0.85, after: 0.75 };
  function buildQueue(d) {
    const ph = phase(d);
    const read = readSet();
    const budget = state.settings.dailyMinutes * 60 * 0.8 * (isWeekend(d) ? 0.5 : 1);
    let spent = 0;
    const used = new Set();
    const count = {};
    const take = (it, sec) => {
      used.add(it.id);
      count[it.id] = (count[it.id] || 0) + 1;
      spent += costOf(it);
      return { t: "item", id: it.id, sec };
    };

    // 1. 新しい論点（目標日から逆算したペースで0〜2個）とその問題
    const fresh = newTopicsFor(d);
    const freshSteps = [];
    for (const t of fresh) {
      freshSteps.push({ t: "read", topic: t.id, sec: "new" });
      spent += COST.read;
      const its = itemsOf(t.id);
      [...its.filter((i) => i.kind === "concept"), ...its.filter((i) => i.kind === "drill")].slice(0, 3)
        .forEach((it) => freshSteps.push(take(it, "new")));
    }

    // 2. 復習：期日が来た問題を古い順に。残り時間のうち、インプット期は6割、
    //    全論点を読んだあとは75%、直前期は85%まで。最低3問
    const due = ITEMS.filter((it) => read.has(it.topic) && state.items[it.id] && state.items[it.id].due <= d)
      .sort((a, b) => {
        const A = state.items[a.id], B = state.items[b.id];
        return A.due < B.due ? -1 : A.due > B.due ? 1 : A.box - B.box;
      });
    const reviewCap = Math.max(0, budget - spent) * REVIEW_SHARE[ph];
    const reviewSteps = [];
    let reviewSpent = 0;
    for (const it of due) {
      const c = costOf(it);
      if (reviewSteps.length >= 3 && reviewSpent + c > reviewCap) break;
      reviewSpent += c;
      reviewSteps.push(take(it, "review"));
    }

    // 3. 演習：残りの時間を埋める。概念問題はまだ解いていないものだけ（解いたものは復習で出る）。
    //    計算ドリルは毎回数値が変わるので何度でも出す（同じ日に同じ種類は2回まで）。
    const avail = new Set([...read, ...fresh.map((t) => t.id)]);
    const pool = ITEMS.filter((it) => avail.has(it.topic) && !used.has(it.id) && (it.kind === "drill" || !state.items[it.id]));
    const mixSteps = [];
    for (const it of sampleWeighted(pool, pool.length, (x) => weight(x, d) * (x.kind === "drill" ? 1.3 : 1))) {
      if (spent + costOf(it) <= budget) mixSteps.push(take(it, "mix"));
    }
    const drills = ITEMS.filter((it) => avail.has(it.topic) && it.kind === "drill");
    for (let guard = 0; guard < 60; guard++) {
      const cand = drills.filter((it) => (count[it.id] || 0) < 2 && spent + costOf(it) <= budget);
      if (!cand.length) break;
      mixSteps.push(take(sampleWeighted(cand, 1, (x) => weight(x, d))[0], "mix"));
    }
    return spread([...reviewSteps, ...freshSteps, ...mixSteps]);
  }

  function getSession() {
    const d = today();
    if (!state.session || state.session.date !== d) {
      state.session = { date: d, queue: buildQueue(d), idx: 0, cur: null, pending: null, res: { o: 0, s: 0, x: 0 } };
      save();
    }
    return state.session;
  }
  // まだ手をつけていない今日のメニューは、設定や記録の変更を反映して組み直す
  function refreshUnstarted() {
    const s = state.session;
    if (s && s.date === today() && s.idx === 0 && !s.cur) state.session = null;
  }
  function appendMore(n) {
    const ses = getSession();
    const d = today();
    const read = readSet();
    const recent = new Set(ses.queue.slice(-4).map((s) => s.id));
    const pool = ITEMS.filter((it) => read.has(it.topic) && !recent.has(it.id) && (it.kind === "drill" || !state.items[it.id] || state.items[it.id].due <= addDays(d, 2)));
    sampleWeighted(pool, n, (it) => weight(it, d)).forEach((it) => ses.queue.push({ t: "item", id: it.id, sec: "mix" }));
    save();
  }
  function startFocus(tid) {
    const its = itemsOf(tid);
    const concepts = Drills.shuffle(its.filter((i) => i.kind === "concept"));
    const drills = its.filter((i) => i.kind === "drill");
    const list = concepts.slice();
    for (let k = 0; list.length < 6 && drills.length; k++) list.push(drills[k % drills.length]);
    const q = [];
    if (!state.read[tid]) q.push({ t: "read", topic: tid, sec: "focus" });
    Drills.shuffle(list).forEach((it) => q.push({ t: "item", id: it.id, sec: "focus" }));
    state.focus = { topic: tid, queue: spread(q), idx: 0, cur: null, pending: null, res: { o: 0, s: 0, x: 0 } };
    save();
  }
  const activeSession = () => (route()[0] === "focus" ? state.focus : state.session);

  // 出題する問題の実体（数値はここで決まる。途中で閉じても同じ問題を出せるよう保存する）
  function instance(ses) {
    const step = ses.queue[ses.idx];
    if (ses.cur && ses.cur.idx === ses.idx && ses.cur.id === step.id) {
      if (!ses.pending && Date.now() - ses.cur.t0 > 30 * 60e3) ses.cur.t0 = Date.now();
      return ses.cur.q;
    }
    const it = ITEM[step.id];
    let q;
    if (it.kind === "concept") {
      const c = CONCEPT[it.id];
      const order = Drills.shuffle(c.choices.map((_, i) => i));
      q = { q: c.q, choices: order.map((i) => c.choices[i]), answer: order.indexOf(c.a), why: order.map(() => null), exp: c.exp };
    } else {
      q = Drills.byId[it.id].gen();
    }
    ses.cur = { idx: ses.idx, id: step.id, q, t0: Date.now() };
    save();
    return q;
  }

  // ---------- 画面の小道具 ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const mmss = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}分${pad(sec % 60)}秒` : `${sec}秒`);
  const minutes = (sec) => `${Math.round(sec / 60)}分`;
  function summaryHTML(t) {
    return t.body.map(([h, items]) => `<section class="sum"><h3>${h}</h3><ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul></section>`).join("");
  }
  function rateMark(r) {
    return r === "o" ? `<span class="mk ok">○</span>` : r === "s" ? `<span class="mk so">△</span>` : r === "x" ? `<span class="mk ng">×</span>` : "";
  }
  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, 2600);
  }
  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [view, param] = h.split("/");
    return [view || "home", param ? decodeURIComponent(param) : null];
  }
  function go(path) {
    const target = "#/" + path;
    if (location.hash === target) render(); else location.hash = target;
  }

  // ---------- ホーム ----------
  function viewHome() {
    const d = today();
    const st = state.settings;
    const left = diffDays(d, st.examDate);
    const ses = getSession();
    const ph = phase(d);
    const readN = TOPICS.length - unreadTopics().length;
    const rec = state.days[d] || { n: 0, ok: 0, sec: 0 };
    const total = ses.queue.length;
    const doneN = Math.min(ses.idx, total);
    const finished = ses.idx >= total;
    const wk = isWeekend(d);

    // メニューの内訳
    const cnt = { review: [0, 0], new: [0, 0], mix: [0, 0], retry: [0, 0] };
    const reads = [];
    ses.queue.forEach((s, i) => {
      if (s.t === "read") reads.push({ topic: s.topic, done: i < ses.idx });
      else { cnt[s.sec][0]++; if (i < ses.idx) cnt[s.sec][1]++; }
    });
    const row = (label, val, done) => `<li class="${done ? "done" : ""}"><span class="dot" aria-hidden="true"></span><span class="ml">${label}</span><span class="mv">${val}</span></li>`;
    const menuRows = [];
    if (cnt.review[0]) menuRows.push(row("復習", `${cnt.review[1]}/${cnt.review[0]}問`, cnt.review[1] === cnt.review[0]));
    reads.forEach((r) => menuRows.push(row("新しい論点", esc(TOPIC[r.topic].title), r.done)));
    if (cnt.new[0]) menuRows.push(row("新しい論点の問題", `${cnt.new[1]}/${cnt.new[0]}問`, cnt.new[1] === cnt.new[0]));
    if (cnt.mix[0]) menuRows.push(row("演習", `${cnt.mix[1]}/${cnt.mix[0]}問`, cnt.mix[1] === cnt.mix[0]));
    if (cnt.retry[0]) menuRows.push(row("間違えた問題をもう一度", `${cnt.retry[1]}/${cnt.retry[0]}問`, cnt.retry[1] === cnt.retry[0]));

    let menu;
    if (!total) {
      menu = `<p class="muted">今日のスマホのメニューはありません。${wk ? "週末は机での勉強をどうぞ。" : ""}</p>`;
    } else if (finished) {
      menu = `
        <ul class="menu-list">${menuRows.join("")}</ul>
        <div class="finish">今日のメニュー完了。${rec.n}問・○${rec.ok}・${minutes(rec.sec)}</div>
        <button class="btn" data-act="more">あと5問やる</button>`;
    } else {
      const label = ses.idx === 0 && !ses.cur ? "始める" : `続きから（あと${total - doneN}）`;
      menu = `
        <ul class="menu-list">${menuRows.join("")}</ul>
        <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneN}"><div style="width:${(doneN / total) * 100}%"></div></div>
        <button class="btn primary big" data-act="start">${label}</button>
        <button class="btn ghost" data-act="one">疲れた日は1つだけ</button>`;
    }

    const banner = [];
    if (!storageOK) banner.push(`<div class="notice ng">この画面では記録を保存できません（プライベートブラウズなど）。通常のタブかホーム画面のアプリで開いてください。</div>`);
    if (ph === "final") banner.push(`<div class="notice warn">直前期です。新しいことより、△と×の見直しを優先しましょう。週末は残しておいた1回分で模試を。</div>`);
    const usedDays = Object.keys(state.days).length;
    if (usedDays >= 7 && (!state.lastBackup || diffDays(state.lastBackup, d) >= 14)) {
      banner.push(`<div class="notice">学習記録はこの端末の中だけにあります。<a href="#/settings">設定</a>からバックアップを書き出しておくと安心です。</div>`);
    }

    const deskCard = wk ? deskSuggestion(d, ph) : `<a class="card linkcard" href="#/desk"><span>机で勉強したら記録する</span><span aria-hidden="true">›</span></a>`;

    // 机で△・×をつけた論点はその記号を、それ以外はスマホでの○の割合を出す
    const weak = TOPICS.filter((t) => state.read[t.id] && isWeak(t.id))
      .map((t) => ({ t, s: topicStats(t.id), dk: deskFlag(t.id) }))
      .sort((a, b) => (a.dk ? 0.4 : a.s.rate ?? 0.5) - (b.dk ? 0.4 : b.s.rate ?? 0.5))
      .slice(0, 3);
    const weakCard = weak.length ? `
      <section class="card">
        <h2>苦手な論点</h2>
        <ul class="tlist">${weak.map(({ t, s, dk }) => `<li><a class="trow" href="#/topic/${t.id}"><span class="tt">${esc(t.title)}</span><span class="tacc">${dk ? "机で" + rateMark(dk) : "○" + pct(s.rate)}</span><span aria-hidden="true">›</span></a></li>`).join("")}</ul>
      </section>` : "";

    const pc = ph === "input" ? pace(d) : null;
    return `
      ${banner.join("")}
      <header class="top">
        <div>
          <div class="eyebrow">統計検定2級</div>
          <h1>${left >= 0 ? `試験まで あと<b>${left}</b>日` : "試験おつかれさまでした"}</h1>
          <div class="sub">${jpDate(st.examDate)}・${PHASE_LABEL[ph]}・論点 ${readN}/${TOPICS.length}</div>
        </div>
        <div class="streak" aria-label="連続${streak()}日"><div class="streak-n">${streak()}</div><div class="streak-l">日連続</div></div>
      </header>
      ${wk ? deskCard : ""}
      <section class="card">
        <div class="card-head"><h2>${wk ? "スマホでやること（時間があれば）" : "今日のメニュー"}</h2><span class="muted small">今日 ${rec.n}問・${minutes(rec.sec)}</span></div>
        ${menu}
      </section>
      ${wk ? "" : deskCard}
      ${weakCard}
      ${pc ? `<p class="pace ${pc.ok ? "" : "behind"}">${pc.msg}</p>` : ""}
    `;
  }

  function deskSuggestion(d, ph) {
    const recent = TOPICS.filter((t) => state.read[t.id] && diffDays(state.read[t.id], d) <= 7);
    const doneToday = state.days[d] && state.days[d].desk;
    let body;
    if (ph === "input") {
      body = recent.length
        ? `<p>BellCurve で、今週読んだ論点の例題を解きましょう。</p><ul class="bullets">${recent.map((t) => `<li>${esc(t.title)}</li>`).join("")}</ul>`
        : `<p>BellCurve の、次に読む論点（<b>${esc((unreadTopics()[0] || TOPICS[0]).title)}</b>）のあたりを読んで例題を解きましょう。</p>`;
    } else if (ph === "final") {
      body = `<p>残しておいた公式問題集の1回分を、本番と同じ90分で解きましょう。終わったら点数と間違えた論点を記録します。</p>`;
    } else {
      body = `<p>公式問題集を半分（前半か後半）解きましょう。終わったら点数と、間違えた問題の論点を記録します。間違えた論点はスマホの演習で多めに出ます。</p>`;
    }
    return `
      <section class="card desk-card">
        <div class="card-head"><h2>週末の机タイム（30〜60分）</h2>${doneToday ? `<span class="mk ok">記録済み</span>` : ""}</div>
        ${body}
        <a class="btn ${doneToday ? "" : "primary"}" href="#/desk">${doneToday ? "記録を見る・追加する" : "解いたら結果を記録する"}</a>
      </section>`;
  }

  // ---------- 出題 ----------
  function viewRun(kind) {
    const ses = kind === "focus" ? state.focus : getSession();
    if (!ses) { setTimeout(() => go("home")); return ""; }
    if (ses.idx >= ses.queue.length) return viewDone(kind, ses);
    const step = ses.queue[ses.idx];
    const total = ses.queue.length;
    const head = `
      <div class="runbar">
        <button class="iconbtn" data-act="exit" aria-label="中断して戻る">✕</button>
        <div class="runprog" aria-hidden="true"><div style="width:${(ses.idx / total) * 100}%"></div></div>
        <span class="runcount">${ses.idx + 1}/${total}</span>
        <button class="iconbtn tool" data-act="tools" aria-label="電卓と数表を開く">電卓・表</button>
      </div>`;
    if (step.t === "read") return head + viewRead(step);
    return head + viewQuestion(ses, step);
  }

  function viewRead(step) {
    const t = TOPIC[step.topic];
    return `
      <article class="read">
        <div class="chips"><span class="chip accent">${SEC_LABEL[step.sec] || "論点"}</span><span class="chip">${esc(t.group)}</span></div>
        <h2 class="read-title">${esc(t.title)}</h2>
        ${summaryHTML(t)}
        <p class="note">週末の机タイムに、BellCurve の該当箇所で例題を解きましょう。</p>
        <button class="btn primary big" data-act="readDone">読んだ → 問題へ</button>
      </article>`;
  }

  function viewQuestion(ses, step) {
    const it = ITEM[step.id];
    const q = instance(ses);
    const p = ses.pending;
    const choices = q.choices.map((c, i) => {
      let cls = "";
      if (p) cls = i === q.answer ? "correct" : i === p.choice ? "wrong" : "dim";
      return `<button class="choice ${cls}" data-act="choose" data-i="${i}" ${p ? "disabled" : ""}><span class="ck">${MARK[i]}</span><span class="ct">${c}</span></button>`;
    }).join("");
    let fb = "";
    if (p) {
      const why = !p.correct && q.why[p.choice];
      const timeNote = it.kind === "drill" ? `<span class="muted small">${mmss(p.sec)}（本番は1問2分半が目安）</span>` : `<span class="muted small">${mmss(p.sec)}</span>`;
      fb = `
        <div class="feedback ${p.correct ? "ok" : "ng"}" id="fb">
          <div class="fb-title"><strong>${p.correct ? "正解" : `不正解　正解は ${MARK[q.answer]}`}</strong>${timeNote}</div>
          ${why ? `<div class="why"><b>あなたの答えの原因：</b>${why}</div>` : ""}
          <div class="exp"><div class="exp-h">解き方</div>${q.exp}</div>
          <button class="linkbtn" data-act="peek" data-topic="${it.topic}">「${esc(TOPIC[it.topic].title)}」の要点を見る</button>
        </div>
        <div class="actions">
          ${p.correct
            ? `<button class="btn primary big" data-act="rate" data-r="o">自信あり ○</button><button class="btn" data-act="rate" data-r="s">まぐれ・あやしい △</button>`
            : `<button class="btn primary big" data-act="rate" data-r="x">次へ（あとでもう一度出ます）</button>`}
        </div>`;
    }
    return `
      <div class="qwrap">
        <div class="chips"><span class="chip accent">${SEC_LABEL[step.sec] || ""}</span><span class="chip">${esc(TOPIC[it.topic].title)}</span></div>
        <div class="qtext">${q.q}</div>
        <div class="choices">${choices}</div>
        ${fb}
      </div>`;
  }

  function viewDone(kind, ses) {
    const r = ses.res || { o: 0, s: 0, x: 0 };
    const n = r.o + r.s + r.x;
    const d = today();
    const read = readSet();
    const tomorrow = ITEMS.filter((it) => read.has(it.topic) && state.items[it.id] && state.items[it.id].due <= addDays(d, 1)).length;
    if (kind === "focus") {
      const t = TOPIC[ses.topic];
      return `
        <div class="done">
          <div class="done-mark" aria-hidden="true">✓</div>
          <h2>「${esc(t.title)}」の練習が終わりました</h2>
          <p class="big-stat">${n}問　○${r.o}　△${r.s}　×${r.x}</p>
          <button class="btn primary big" data-act="focus" data-topic="${t.id}">もう一度（数値が変わります）</button>
          <a class="btn" href="#/topic/${t.id}">論点に戻る</a>
        </div>`;
    }
    const rec = state.days[d] || { n: 0, ok: 0, sec: 0 };
    return `
      <div class="done">
        <div class="done-mark" aria-hidden="true">✓</div>
        <h2>今日のメニュー完了</h2>
        <p class="big-stat">${rec.n}問　○${r.o}　△${r.s}　×${r.x}　${minutes(rec.sec)}</p>
        <p>連続 <b>${streak()}</b> 日。明日の復習は ${tomorrow} 問です。</p>
        <button class="btn primary big" data-act="home">ホームへ</button>
        ${read.size ? `<button class="btn" data-act="more">あと5問やる</button>` : ""}
      </div>`;
  }

  // ---------- 論点 ----------
  function viewTopics() {
    const readN = TOPICS.length - unreadTopics().length;
    const groups = GROUPS.map((g) => {
      const rows = TOPICS.filter((t) => t.group === g).map((t) => {
        const s = topicStats(t.id);
        const read = !!state.read[t.id];
        const dk = state.desk[t.id];
        return `<li><a class="trow" href="#/topic/${t.id}">
          <span class="tstat ${read ? "read" : ""}" aria-label="${read ? "読んだ" : "未読"}">${read ? "✓" : ""}</span>
          <span class="tt">${esc(t.title)}</span>
          ${isWeak(t.id) && read ? `<span class="badge">苦手</span>` : ""}
          <span class="tacc">${s.rate !== null ? "○" + pct(s.rate) : ""}${dk ? " " + rateMark(dk.r) : ""}</span>
          <span aria-hidden="true">›</span></a></li>`;
      }).join("");
      return `<h3 class="group">${esc(g)}</h3><ul class="tlist card">${rows}</ul>`;
    }).join("");
    return `
      <header class="top simple"><div><h1>論点</h1><div class="sub">読んだ論点 ${readN}/${TOPICS.length}・○はスマホでの定着率、記号は机での自己評価</div></div></header>
      ${groups}`;
  }

  function viewTopic(tid) {
    const t = TOPIC[tid];
    if (!t) return viewTopics();
    const s = topicStats(tid);
    const read = state.read[tid];
    const dk = state.desk[tid];
    const list = itemsOf(tid).map((it) => {
      const st = state.items[it.id];
      const name = it.kind === "concept" ? it.name : `計算：${it.name}`;
      const meta = st ? `${rateMark(st.lastR)} <span class="muted small">${st.n}回・次 ${jpDate(st.due)}</span>` : `<span class="muted small">未出題</span>`;
      return `<li class="irow"><span class="iname">${esc(name)}</span><span class="imeta">${meta}</span></li>`;
    }).join("");
    return `
      <div class="backrow"><a href="#/topics">‹ 論点一覧</a></div>
      <h1 class="ttitle">${esc(t.title)}</h1>
      <div class="sub">${esc(t.group)}・${read ? `${jpDate(read)}に読んだ` : "未読"}</div>
      <div class="stats3">
        <div><div class="sv">${s.n}</div><div class="sl">解いた回数</div></div>
        <div><div class="sv">${s.rate === null ? "−" : pct(s.rate)}</div><div class="sl">○の割合</div></div>
        <div><div class="sv">${dk ? rateMark(dk.r) : "−"}</div><div class="sl">机での評価</div></div>
      </div>
      <button class="btn primary big" data-act="focus" data-topic="${tid}">この論点を練習する</button>
      ${read ? "" : `<button class="btn" data-act="markRead" data-topic="${tid}">BellCurve で読んだので「読んだ」にする</button>`}
      <article class="card summary">${summaryHTML(t)}</article>
      <h3 class="group">この論点の問題</h3>
      <ul class="card ilist">${list}</ul>`;
  }

  // ---------- 机（週末） ----------
  function viewDesk() {
    const d = today();
    const ph = phase(d);
    const recent = TOPICS.filter((t) => state.read[t.id] && diffDays(state.read[t.id], d) <= 7);
    const flagged = TOPICS.filter((t) => state.desk[t.id] && state.desk[t.id].r !== "o" && !recent.includes(t));
    const others = TOPICS.filter((t) => !recent.includes(t) && !flagged.includes(t));
    const rateRow = (t) => {
      const cur = state.desk[t.id] && state.desk[t.id].r;
      const b = (r, label) => `<button class="${cur === r ? "on " + r : ""}" data-act="deskRate" data-topic="${t.id}" data-r="${r}" aria-pressed="${cur === r}" aria-label="${esc(t.title)}：${label}">${label}</button>`;
      return `<li class="rrow"><span class="rt">${esc(t.title)}</span><span class="seg">${b("o", "○")}${b("s", "△")}${b("x", "×")}</span></li>`;
    };
    const papers = state.papers.slice().reverse().slice(0, 10).map((p) => `
      <li class="prow"><span>${jpDate(p.date)}</span><span class="pl">${esc(p.label)}</span><span class="ps">${p.total ? `${p.score}/${p.total}（${pct(p.score / p.total)}）` : p.score + "問正解"}</span></li>`).join("");
    const topicChecks = TOPICS.map((t) => `<label class="chk"><input type="checkbox" name="topics" value="${t.id}"><span>${esc(t.title)}</span></label>`).join("");
    const paperForm = `
      <section class="card" id="paper">
        <h2>公式問題集の記録</h2>
        <p class="muted small">間違えた問題の論点にチェックすると、その論点がスマホの演習で多めに出ます。</p>
        <form data-form="paper" class="form">
          <label>どの回・範囲？<input name="label" required placeholder="例：2019年6月 前半" autocomplete="off"></label>
          <div class="row2">
            <label>正解した数<input name="score" type="number" inputmode="numeric" min="0" required></label>
            <label>問題数<input name="total" type="number" inputmode="numeric" min="1" placeholder="例：18"></label>
          </div>
          <details><summary>間違えた問題の論点を選ぶ</summary><div class="chks">${topicChecks}</div></details>
          <button class="btn primary" type="submit">記録する</button>
        </form>
        ${papers ? `<h3 class="group">これまでの記録</h3><ul class="plist">${papers}</ul>` : ""}
      </section>`;
    const bellCard = `
      <section class="card">
        <h2>BellCurve の例題</h2>
        <p class="muted small">解いた論点を ○（解けた）△（あやしい）×（解けない）で記録します。△と×はスマホで多めに出ます。もう一度押すと取り消せます。</p>
        ${recent.length ? `<h3 class="group">今週読んだ論点</h3><ul class="rlist">${recent.map(rateRow).join("")}</ul>` : `<p>今週読んだ論点はまだありません。</p>`}
        ${flagged.length ? `<h3 class="group">△・×をつけた論点</h3><ul class="rlist">${flagged.map(rateRow).join("")}</ul>` : ""}
        <details><summary>ほかの論点</summary><ul class="rlist">${others.map(rateRow).join("")}</ul></details>
      </section>`;
    return `
      <header class="top simple"><div><h1>机での勉強</h1><div class="sub">週末に30〜60分。紙の教材で解いた結果をここに残します。</div></div></header>
      ${ph === "input" ? bellCard + paperForm : paperForm + bellCard}`;
  }

  // ---------- 電卓・数表 ----------
  const tableCache = {};
  function zTable() {
    if (tableCache.z) return tableCache.z;
    const cols = Array.from({ length: 10 }, (_, j) => j);
    let h = `<table class="ntable"><thead><tr><th>z</th>${cols.map((j) => `<th>.0${j}</th>`).join("")}</tr></thead><tbody>`;
    for (let i = 0; i <= 34; i++) {
      h += `<tr><th>${(i / 10).toFixed(1)}</th>${cols.map((j) => `<td>${Stats.normUpper(i / 10 + j / 100).toFixed(4)}</td>`).join("")}</tr>`;
    }
    return (tableCache.z = h + `</tbody></table>`);
  }
  function tTable() {
    if (tableCache.t) return tableCache.t;
    const al = [0.1, 0.05, 0.025, 0.01, 0.005];
    const dfs = [...Array.from({ length: 30 }, (_, i) => i + 1), 40, 60, 120, Infinity];
    let h = `<table class="ntable"><thead><tr><th>自由度</th>${al.map((a) => `<th>${a}</th>`).join("")}</tr></thead><tbody>`;
    for (const df of dfs) h += `<tr><th>${isFinite(df) ? df : "∞"}</th>${al.map((a) => `<td>${Stats.tUpper(a, df).toFixed(3)}</td>`).join("")}</tr>`;
    return (tableCache.t = h + `</tbody></table>`);
  }
  function chiTable() {
    if (tableCache.c) return tableCache.c;
    const al = [0.99, 0.975, 0.95, 0.05, 0.025, 0.01];
    const dfs = [...Array.from({ length: 30 }, (_, i) => i + 1), 40, 50, 60, 80, 100];
    const f = (v) => (v < 1 ? v.toPrecision(3) : v.toFixed(3));
    let h = `<table class="ntable"><thead><tr><th>自由度</th>${al.map((a) => `<th>${a}</th>`).join("")}</tr></thead><tbody>`;
    for (const df of dfs) h += `<tr><th>${df}</th>${al.map((a) => `<td>${f(Stats.chi2Upper(a, df))}</td>`).join("")}</tr>`;
    return (tableCache.c = h + `</tbody></table>`);
  }
  const CALC_KEYS = [
    ["C", "fn"], ["⌫", "fn"], ["(", "fn"], [")", "fn"],
    ["7"], ["8"], ["9"], ["÷", "op"],
    ["4"], ["5"], ["6"], ["×", "op"],
    ["1"], ["2"], ["3"], ["−", "op"],
    ["0"], ["."], ["√", "op"], ["+", "op"],
    ["x²", "op"], ["Ans", "fn"], ["=", "eq"],
  ];
  function calcHTML() {
    return `
      <div class="calc">
        <div class="calc-display" aria-live="polite">${calcDisplayInner()}</div>
        <div class="calc-keys">${CALC_KEYS.map(([k, c]) => `<button class="${c || ""}" data-act="key" data-k="${k}" aria-label="${k === "⌫" ? "1文字消す" : k}">${k}</button>`).join("")}</div>
        <p class="muted small">本番のCBTでも画面上の電卓と数表が使えます。√ は直後の数か（ ）にかかります。</p>
      </div>`;
  }
  function calcDisplayInner() {
    const c = ui.calc;
    const expr = esc(c.expr || "");
    const res = c.error ? "エラー" : c.result !== null ? esc(fmtCalc(c.result)) : "";
    return `<div class="calc-expr">${expr || "&nbsp;"}</div><div class="calc-res">${res || (c.expr ? "" : "0")}</div>`;
  }
  const fmtCalc = (v) => (Math.abs(v) >= 1e12 || (Math.abs(v) < 1e-6 && v !== 0) ? v.toExponential(6) : String(parseFloat(v.toPrecision(10))));

  function calcEval(src) {
    const s = src.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-").replace(/Ans/g, "A");
    let i = 0;
    const peek = () => s[i];
    const isNum = (ch) => ch !== undefined && /[0-9.]/.test(ch);
    function number() {
      const j = i;
      while (isNum(s[i])) i++;
      const tok = s.slice(j, i);
      if (!/^(\d+\.?\d*|\.\d+)$/.test(tok)) throw new Error("num");
      return parseFloat(tok);
    }
    function primary() {
      const ch = peek();
      if (ch === "(") { i++; const v = expr(); if (peek() === ")") i++; return v; }
      if (ch === "√") { i++; const v = unary(); if (v < 0) throw new Error("sqrt"); return Math.sqrt(v); }
      if (ch === "A") { i++; return ui.calc.ans; }
      if (isNum(ch)) return number();
      throw new Error("syntax");
    }
    function postfix() { let v = primary(); while (peek() === "²") { i++; v = v * v; } return v; }
    function unary() {
      if (peek() === "-") { i++; return -unary(); }
      if (peek() === "+") { i++; return unary(); }
      return postfix();
    }
    function term() {
      let v = unary();
      for (;;) {
        const ch = peek();
        if (ch === "*") { i++; v *= unary(); }
        else if (ch === "/") { i++; v /= unary(); }
        else if (ch === "(" || ch === "√" || ch === "A" || isNum(ch)) v *= unary(); // 2(3) や 2√5 は掛け算
        else return v;
      }
    }
    function expr() {
      let v = term();
      for (;;) {
        const ch = peek();
        if (ch === "+") { i++; v += term(); }
        else if (ch === "-") { i++; v -= term(); }
        else return v;
      }
    }
    const v = expr();
    if (i !== s.length || !Number.isFinite(v)) throw new Error("syntax");
    return v;
  }
  function calcKey(k) {
    const c = ui.calc;
    const ops = ["+", "−", "×", "÷", "x²"];
    if (k === "C") { c.expr = ""; c.result = null; c.error = false; }
    else if (k === "⌫") {
      if (c.result !== null || c.error) { c.result = null; c.error = false; }
      else c.expr = c.expr.endsWith("Ans") ? c.expr.slice(0, -3) : c.expr.slice(0, -1);
    } else if (k === "=") {
      if (!c.expr) return;
      try { const v = calcEval(c.expr); c.result = v; c.ans = v; c.error = false; } catch (e) { c.error = true; c.result = null; }
    } else {
      const tok = k === "x²" ? "²" : k;
      if (c.result !== null || c.error) {
        // 計算結果のあとに演算子を押したら結果の続きから、数字なら新しい式
        c.expr = ops.includes(k) && !c.error ? "Ans" + tok : tok;
        c.result = null; c.error = false;
      } else c.expr += tok;
    }
    document.querySelectorAll(".calc-display").forEach((el) => { el.innerHTML = calcDisplayInner(); });
  }
  function toolsHTML() {
    const tabs = [["calc", "電卓"], ["z", "正規分布"], ["t", "t分布"], ["chi", "χ²分布"]];
    const tab = ui.toolTab;
    let body;
    if (tab === "z") body = `<p class="muted small">標準正規分布の上側確率 P(Z > z)。行が小数第1位、列が小数第2位。</p><div class="tablewrap">${zTable()}</div>`;
    else if (tab === "t") body = `<p class="muted small">t分布の上側確率 α となる点。両側5%なら α = 0.025 の列。</p><div class="tablewrap">${tTable()}</div>`;
    else if (tab === "chi") body = `<p class="muted small">χ²分布の上側確率 α となる点。</p><div class="tablewrap">${chiTable()}</div>`;
    else body = calcHTML();
    return `<div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? "on" : ""}" data-act="toolTab" data-tab="${k}">${l}</button>`).join("")}</div>${body}`;
  }
  function viewTools() {
    return `<header class="top simple"><div><h1>電卓・数表</h1></div></header><div class="card tools">${toolsHTML()}</div>`;
  }

  // ---------- 下から出るシート（出題中の電卓・要点） ----------
  function openSheet(kind, param) { ui.sheet = { kind, param }; renderSheet(); }
  function closeSheet() { ui.sheet = null; renderSheet(); }
  function renderSheet() {
    const el = document.getElementById("sheet");
    if (!ui.sheet) { el.hidden = true; el.innerHTML = ""; document.body.classList.remove("sheet-open"); return; }
    let title, body;
    if (ui.sheet.kind === "topic") {
      const t = TOPIC[ui.sheet.param];
      title = esc(t.title);
      body = summaryHTML(t);
    } else {
      title = "電卓・数表";
      body = toolsHTML();
    }
    // 開いたままの切り替え（電卓↔数表）は中身だけ差し替える（開くアニメーションを繰り返さない）
    const key = ui.sheet.kind + ":" + (ui.sheet.param || "");
    const panel = el.querySelector(".sheet-panel");
    if (!el.hidden && panel && panel.dataset.key === key) {
      panel.querySelector(".sheet-body").innerHTML = body;
      return;
    }
    el.innerHTML = `
      <div class="sheet-backdrop" data-act="closeSheet"></div>
      <div class="sheet-panel" data-key="${esc(key)}" role="dialog" aria-modal="true" aria-label="${title}">
        <div class="sheet-bar"><strong>${title}</strong><button class="iconbtn" data-act="closeSheet" aria-label="閉じる">閉じる</button></div>
        <div class="sheet-body">${body}</div>
      </div>`;
    el.hidden = false;
    document.body.classList.add("sheet-open");
  }

  // ---------- 設定 ----------
  function viewSettings() {
    const st = state.settings;
    return `
      <header class="top simple"><div><h1>設定</h1></div></header>
      <section class="card form">
        <label>試験日<input type="date" data-set="examDate" value="${st.examDate}"></label>
        <label>論点を読み終える目標日<input type="date" data-set="readEnd" value="${st.readEnd}"><small>この日から逆算して、新しい論点を出すペースを決めます。そのあとは週末に公式問題集を解く時期です。</small></label>
        <label>平日に使える時間<select data-set="dailyMinutes">${minuteOptions(st.dailyMinutes)}</select><small>この時間に収まるように毎日のメニューを組みます。週末のスマホはこの半分です。</small></label>
      </section>
      <section class="card">
        <h2>バックアップ</h2>
        <p class="muted small">学習記録はこの端末の中だけに保存されています（どこにも送信されません）。機種変更やデータ削除に備えて、ときどき書き出してください。${state.lastBackup ? `最終：${jpDate(state.lastBackup)}` : "まだ書き出していません。"}</p>
        <button class="btn" data-act="export">ファイルに書き出す</button>
        <button class="btn" data-act="copyExport">テキストとしてコピー</button>
        <label class="btn filebtn">ファイルから復元<input type="file" accept="application/json,.json" data-change="importFile"></label>
        <details><summary>テキストから復元</summary><textarea id="importText" rows="4" placeholder="コピーした記録を貼り付け"></textarea><button class="btn" data-act="importText">この内容で復元</button></details>
      </section>
      <section class="card">
        <h2>ホーム画面に追加</h2>
        <p class="small">iPhone：Safari の共有ボタン →「ホーム画面に追加」。<br>Android：Chrome のメニュー →「ホーム画面に追加」。<br>ホーム画面から開くと全画面になり、電波がなくても使えます。</p>
      </section>
      <section class="card">
        <button class="btn danger" data-act="reset">すべての学習記録を消す</button>
      </section>
      <p class="muted small center">統計2級 毎日30分 v${APP_VERSION}</p>`;
  }

  const minuteOptions = (cur) => [15, 20, 30, 45].map((n) => `<option value="${n}" ${cur === n ? "selected" : ""}>${n}分</option>`).join("");

  function viewSetup() {
    return `
      <div class="setup">
        <div class="eyebrow">統計検定2級</div>
        <h1 class="setup-title">毎日30分、電車で。</h1>
        <p>やることは毎日アプリが決めます。開いたら「始める」を押すだけ。間違えた問題は、忘れたころにまた出ます。</p>
        <div class="card form">
          <label>試験日（目安でOK・あとで変えられます）<input type="date" id="setupExam" value="${state.settings.examDate}"></label>
          <label>論点を読み終える目標日<input type="date" id="setupRead" value="${state.settings.readEnd}"><small>試験の6週間前がおすすめ。そのあとは週末に公式問題集を解きます。</small></label>
          <label>平日に使える時間<select id="setupMinutes">${minuteOptions(state.settings.dailyMinutes)}</select><small>この時間に収まるように、毎日のメニューの量を調整します。</small></label>
        </div>
        <button class="btn primary big" data-act="setupDone">はじめる</button>
        <details class="restore"><summary>以前の記録を復元する</summary>
          <label class="btn filebtn">ファイルから復元<input type="file" accept="application/json,.json" data-change="importFile"></label>
        </details>
      </div>`;
  }

  // ---------- 描画 ----------
  function render() {
    const [view, param] = route();
    if (!state.setupDone && view !== "setup") { go("setup"); return; }
    let html;
    switch (view) {
      case "setup": html = viewSetup(); break;
      case "run": html = viewRun("daily"); break;
      case "focus": html = viewRun("focus"); break;
      case "topics": html = viewTopics(); break;
      case "topic": html = viewTopic(param); break;
      case "desk": html = viewDesk(); break;
      case "tools": html = viewTools(); break;
      case "settings": html = viewSettings(); break;
      default: html = viewHome();
    }
    document.getElementById("app").innerHTML = html;
    document.body.dataset.view = view;
    const tab = view === "topic" ? "topics" : view;
    document.querySelectorAll(".tabbar a").forEach((a) => {
      const on = a.dataset.tab === tab;
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const key = view + "/" + (param || "");
    if (ui.lastView !== key) { window.scrollTo(0, 0); ui.lastView = key; }
  }

  // ---------- 操作 ----------
  function afterStep(ses) {
    if (ses === state.session && ses.idx >= ses.queue.length) dayRec().done = true;
    save();
    if (ui.quick) {
      ui.quick = false;
      toast("1つ完了。ゼロの日を回避しました");
      go("home");
      return;
    }
    window.scrollTo(0, 0);
    render();
  }

  const actions = {
    start() { ui.quick = false; getSession(); go("run"); },
    one() {
      const ses = getSession();
      if (ses.idx >= ses.queue.length) appendMore(1);
      ui.quick = true;
      go("run");
    },
    more() { appendMore(5); ui.quick = false; go("run"); },
    home() { go("home"); },
    exit() {
      ui.quick = false;
      const [view] = route();
      if (view === "focus" && state.focus) go("topic/" + state.focus.topic); else go("home");
    },
    choose(el) {
      const ses = activeSession();
      if (!ses || ses.pending || !ses.cur) return;
      const i = Number(el.dataset.i);
      const q = ses.cur.q;
      ses.pending = { choice: i, correct: i === q.answer, sec: Math.max(1, Math.round((Date.now() - ses.cur.t0) / 1000)) };
      save();
      render();
      const fb = document.getElementById("fb");
      if (fb) fb.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    rate(el) {
      const ses = activeSession();
      if (!ses || !ses.pending) return;
      const r = el.dataset.r;
      const step = ses.queue[ses.idx];
      if (!step.retry) recordItem(step.id, r);
      const rec = dayRec();
      rec.n++;
      if (r === "o") rec.ok++;
      rec.sec += Math.min(ses.pending.sec, 600);
      ses.res = ses.res || { o: 0, s: 0, x: 0 };
      ses.res[r]++;
      if (r === "x" && !step.retry) ses.queue.push({ t: "item", id: step.id, sec: "retry", retry: true });
      ses.idx++;
      ses.cur = null;
      ses.pending = null;
      afterStep(ses);
    },
    readDone() {
      const ses = activeSession();
      if (!ses) return;
      const step = ses.queue[ses.idx];
      if (!step || step.t !== "read") return;
      if (!state.read[step.topic]) state.read[step.topic] = today();
      dayRec().reads++;
      ses.idx++;
      afterStep(ses);
    },
    tools() { openSheet("tools"); },
    peek(el) { openSheet("topic", el.dataset.topic); },
    closeSheet() { closeSheet(); },
    toolTab(el) {
      ui.toolTab = el.dataset.tab;
      if (ui.sheet) renderSheet(); else render();
    },
    key(el) { calcKey(el.dataset.k); },
    focus(el) { startFocus(el.dataset.topic); go("focus"); },
    markRead(el) {
      const tid = el.dataset.topic;
      state.read[tid] = today();
      refreshUnstarted();
      save();
      toast("読んだ論点にしました。明日から演習に出ます");
      render();
    },
    deskRate(el) {
      const tid = el.dataset.topic, r = el.dataset.r;
      if (state.desk[tid] && state.desk[tid].r === r) delete state.desk[tid];
      else state.desk[tid] = { r, date: today() };
      dayRec().desk = true;
      refreshUnstarted();
      save();
      render();
    },
    setupDone() {
      const exam = document.getElementById("setupExam").value;
      let readEnd = document.getElementById("setupRead").value;
      const minutes = Number(document.getElementById("setupMinutes").value);
      if (!validDay(exam)) { toast("試験日を入れてください"); return; }
      if (!validDay(readEnd) || readEnd >= exam) readEnd = addDays(exam, -42);
      state.settings.examDate = exam;
      state.settings.readEnd = readEnd;
      state.settings.dailyMinutes = minutes;
      if (!state.startDate) state.startDate = today();
      state.setupDone = true;
      state.session = null;
      save();
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      go("home");
    },
    async export() {
      const data = exportData();
      const name = `stat2-backup-${today()}.json`;
      try {
        const file = new File([data], name, { type: "application/json" });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: name });
        } else {
          const url = URL.createObjectURL(file);
          const a = document.createElement("a");
          a.href = url; a.download = name;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        state.lastBackup = today(); save(); render();
        toast("書き出しました");
      } catch (e) {
        if (e && e.name === "AbortError") return;
        toast("書き出せませんでした。テキストとしてコピーを試してください");
      }
    },
    async copyExport() {
      try {
        await navigator.clipboard.writeText(exportData());
        state.lastBackup = today(); save(); render();
        toast("コピーしました。メモアプリなどに貼って保存してください");
      } catch (e) { toast("コピーできませんでした"); }
    },
    importText() {
      const text = document.getElementById("importText").value.trim();
      if (text) importData(text);
    },
    reset() {
      if (!confirm("すべての学習記録を消します。元に戻せません。よろしいですか？")) return;
      if (!confirm("本当に消しますか？（バックアップを書き出していなければ、先に書き出してください）")) return;
      state = defaults();
      save();
      go("setup");
    },
  };

  function exportData() {
    const s = Object.assign({}, state, { session: null, focus: null });
    return JSON.stringify({ app: "stat2", version: APP_VERSION, exportedAt: new Date().toISOString(), state: s });
  }
  function importData(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { toast("読み込めませんでした（形式が違います）"); return; }
    if (!obj || obj.app !== "stat2" || !obj.state || typeof obj.state.items !== "object") { toast("このアプリの記録ではないようです"); return; }
    if (!confirm("いまの記録を、読み込んだ記録で置き換えます。よろしいですか？")) return;
    state = normalize(obj.state);
    state.setupDone = true;
    state.session = null;
    save();
    toast("復元しました");
    go("home");
  }

  // ---------- イベント ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const fn = actions[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.dataset.set) {
      const k = el.dataset.set;
      if (k === "dailyMinutes") state.settings.dailyMinutes = Number(el.value);
      else if (validDay(el.value)) state.settings[k] = el.value;
      if (state.settings.readEnd >= state.settings.examDate) {
        state.settings.readEnd = addDays(state.settings.examDate, -14);
        toast("目標日は試験日より前にしました");
      }
      refreshUnstarted();
      save();
      render();
    } else if (el.dataset.change === "importFile" && el.files && el.files[0]) {
      el.files[0].text().then(importData);
    }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "setupExam" && validDay(e.target.value)) {
      const r = document.getElementById("setupRead");
      if (r) r.value = addDays(e.target.value, -42);
    }
  });
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.dataset.form !== "paper") return;
    e.preventDefault();
    const fd = new FormData(form);
    const label = String(fd.get("label") || "").trim();
    const score = Number(fd.get("score"));
    const total = fd.get("total") ? Number(fd.get("total")) : null;
    if (!label || !Number.isFinite(score) || score < 0 || (total !== null && (!(total > 0) || score > total))) { toast("入力を確認してください"); return; }
    const topics = fd.getAll("topics").filter((t) => TOPIC[t]);
    state.papers.push({ date: today(), label, score, total, topics });
    topics.forEach((t) => { state.desk[t] = { r: "x", date: today() }; });
    dayRec().desk = true;
    refreshUnstarted();
    save();
    toast(topics.length ? `記録しました。${topics.length}論点を多めに出します` : "記録しました");
    render();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && ui.sheet) closeSheet();
  });
  window.addEventListener("hashchange", render);
  // 日付が変わったら（深夜4時を過ぎたら）ホームを新しい日のメニューにする
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && route()[0] === "home") render();
  });

  render();

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  // テスト用（ブラウザのコンソールから確認する）
  window.__stat2 = { get state() { return state; }, buildQueue, today, calcEval };
})();
