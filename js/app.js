// 統計検定2級 毎日30分 — 画面と学習ロジック
// 学習記録はこの端末の localStorage にだけ保存する（サーバーなし・API なし）。

(() => {
  "use strict";

  const KEY = "stat2-study-v1";
  const APP_VERSION = "1.1.1";
  const DAY_START_HOUR = 4; // 深夜4時までは前日扱い（夜遅くの勉強を前日に数える）
  const INTERVAL = [1, 3, 7, 14, 30]; // ○が続いたときの次の復習までの日数
  const MARK = ["①", "②", "③", "④", "⑤"];
  const SEC_LABEL = { review: "復習", new: "新しい論点", mix: "演習", retry: "もう一度", focus: "論点練習", past: "過去問" };

  // 写真の保存（photos.js）。電波が弱いときの更新直後などに読み込めなかった場合も、
  // 写真以外の機能は動くようにしておく
  const PH = typeof Photos !== "undefined" ? Photos : {
    supported: false,
    url: async () => null,
    importFile: async () => { throw new Error("写真の機能を読み込めませんでした"); },
    remove: async () => {},
    allKeys: async () => [],
    exportKeys: async () => ({}),
    importAll: async () => 0,
    estimate: async () => null,
  };

  // ---------- データの索引 ----------
  const TOPIC = Object.fromEntries(TOPICS.map((t, i) => [t.id, Object.assign({ order: i }, t)]));
  const CONCEPT = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));
  const STATIC_ITEMS = [
    ...CONCEPTS.map((c) => ({ id: c.id, topic: c.topic, kind: "concept", name: c.q })),
    ...Drills.templates.map((d) => ({ id: d.id, topic: d.topic, kind: "drill", name: d.name })),
  ];
  const STATIC = Object.fromEntries(STATIC_ITEMS.map((i) => [i.id, i]));
  const GROUPS = [...new Set(TOPICS.map((t) => t.group))];

  // 写真で取り込んだ過去問は記録の中にあるので、問題の一覧はそのつど組み立てる。
  // 正解と写真がそろった問題だけを出題する。
  const pastReady = (q) => !!(q && q.answer >= 1 && Array.isArray(q.images) && q.images.length);
  const setOf = (id) => state.past.sets.find((s) => s.id === id) || null;
  function pastItem(q) {
    const set = setOf(q.setId);
    return { id: q.id, topic: q.topic || null, kind: "past", name: `${set ? set.label : "過去問"} ${q.no}` };
  }
  function allItems() {
    return STATIC_ITEMS.concat(Object.values(state.past.questions).filter(pastReady).map(pastItem));
  }
  function getItem(id) {
    if (STATIC[id]) return STATIC[id];
    const q = state.past.questions[id];
    return pastReady(q) ? pastItem(q) : null;
  }
  const itemsOf = (tid) => allItems().filter((i) => i.topic === tid);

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
      // 写真で取り込んだ過去問。写真そのものは Photos（端末内のデータベース）にある
      // sets: [{ id, label, qids, created }]
      // questions: 問題ID → { id, setId, no, answer(1〜5), choices, topic, note, images: [写真のキー] }
      past: { sets: [], questions: {} },
      session: null, // 今日のメニュー
      focus: null,   // 論点ごと・過去問の回ごとの練習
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
    if (!out.past || typeof out.past !== "object") out.past = { sets: [], questions: {} };
    if (!Array.isArray(out.past.sets)) out.past.sets = [];
    if (!out.past.questions || typeof out.past.questions !== "object") out.past.questions = {};
    for (const set of out.past.sets) set.qids = (Array.isArray(set.qids) ? set.qids : []).filter((id) => out.past.questions[id]);
    // 削除された問題・論点を参照していたら取り除く
    const known = (id) => !!STATIC[id] || !!out.past.questions[id];
    for (const id of Object.keys(out.items)) if (!known(id)) delete out.items[id];
    for (const id of Object.keys(out.read)) if (!TOPIC[id]) delete out.read[id];
    for (const q of Object.values(out.past.questions)) if (q.topic && !TOPIC[q.topic]) q.topic = null;
    for (const ses of [out.session, out.focus]) {
      if (ses && Array.isArray(ses.queue)) {
        ses.queue = ses.queue.filter((st) => (st.t === "read" ? TOPIC[st.topic] : STATIC[st.id] || pastReady(out.past.questions[st.id])));
      }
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
  const ui = { lastView: null, quick: false, toolTab: "calc", sheet: null, zoom: 150, prepared: null, calc: { expr: "", result: null, ans: 0, error: false } };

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
    if (it.topic && isWeak(it.topic, overall)) w += 2;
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
  const COST = { read: 180, concept: 60, past: 150 };
  const costOf = (it) => (it.kind === "drill" ? Drills.byId[it.id].sec : it.kind === "past" ? COST.past : COST.concept);

  // メニューは「1日に使える時間」に収まるように組む。
  // ×の問題を最後にもう一度出す分として2割残す。週末は机が主役なのでスマホは半分。
  const REVIEW_SHARE = { input: 0.6, practice: 0.75, final: 0.85, after: 0.75 };
  // 演習のうち、まだ解いていない過去問に使う時間の上限（全論点を読んだあとは過去問が中心）
  const PAST_SHARE = { input: 0.3, practice: 0.6, final: 0.6, after: 0.5 };
  // 演習に出してよい問題：論点を読んだもの。論点をつけていない過去問は、全論点を読んだあと
  const mixable = (it, avail, ph) => (it.topic ? avail.has(it.topic) : it.kind === "past" && ph !== "input");
  function buildQueue(d) {
    const ph = phase(d);
    const read = readSet();
    const all = allItems();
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
    //    過去問は一度解いたものなので、論点を読んでいなくても復習に出す
    const due = all.filter((it) => (it.kind === "past" || read.has(it.topic)) && state.items[it.id] && state.items[it.id].due <= d)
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

    // 3. 演習：残りの時間を埋める。概念問題と過去問はまだ解いていないものだけ（解いたものは復習で出る）。
    //    計算ドリルは毎回数値が変わるので何度でも出す（同じ日に同じ種類は2回まで）。
    const avail = new Set([...read, ...fresh.map((t) => t.id)]);
    const pool = all.filter((it) => mixable(it, avail, ph) && !used.has(it.id) && (it.kind === "drill" || !state.items[it.id]));
    // まだ解いていない過去問は、演習の時間のうち PAST_SHARE の分を先に確保する
    const pastCap = Math.max(0, budget - spent) * PAST_SHARE[ph];
    let pastSpent = 0;
    const overall = overallRate();
    const ordered = sampleWeighted(pool, pool.length, (x) => weight(x, d, overall) * (x.kind === "drill" ? 1.3 : 1));
    const pastSteps = [];
    for (const it of ordered.filter((x) => x.kind === "past")) {
      const c = costOf(it);
      if (spent + c > budget || pastSpent + c > pastCap) continue;
      pastSpent += c;
      pastSteps.push(take(it, "mix"));
    }
    const otherSteps = [];
    for (const it of ordered.filter((x) => x.kind !== "past")) {
      if (spent + costOf(it) <= budget) otherSteps.push(take(it, "mix"));
    }
    // 過去問とほかの問題を交互に並べる
    const mixSteps = [];
    for (let i = 0; i < Math.max(pastSteps.length, otherSteps.length); i++) {
      if (otherSteps[i]) mixSteps.push(otherSteps[i]);
      if (pastSteps[i]) mixSteps.push(pastSteps[i]);
    }
    const drills = all.filter((it) => avail.has(it.topic) && it.kind === "drill");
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
    const ph = phase(d);
    const recent = new Set(ses.queue.slice(-4).map((s) => s.id));
    const pool = allItems().filter((it) => mixable(it, read, ph) && !recent.has(it.id) && (it.kind === "drill" || !state.items[it.id] || state.items[it.id].due <= addDays(d, 2)));
    sampleWeighted(pool, n, (it) => weight(it, d)).forEach((it) => ses.queue.push({ t: "item", id: it.id, sec: "mix" }));
    save();
  }
  function startFocus(tid) {
    const its = itemsOf(tid);
    const concepts = Drills.shuffle(its.filter((i) => i.kind === "concept"));
    const drills = its.filter((i) => i.kind === "drill");
    // この論点の過去問は、まだ解いていないものと○でなかったものを2問まで
    const past = Drills.shuffle(its.filter((i) => i.kind === "past" && (!state.items[i.id] || state.items[i.id].lastR !== "o"))).slice(0, 2);
    const list = concepts.concat(past);
    for (let k = 0; list.length < 6 + past.length && drills.length; k++) list.push(drills[k % drills.length]);
    const q = [];
    if (!state.read[tid]) q.push({ t: "read", topic: tid, sec: "focus" });
    Drills.shuffle(list).forEach((it) => q.push({ t: "item", id: it.id, sec: "focus" }));
    state.focus = { kind: "topic", topic: tid, queue: spread(q), idx: 0, cur: null, pending: null, res: { o: 0, s: 0, x: 0 } };
    save();
  }
  // 過去問の回を解く。mode: "all"（順番に全部）/ "wrong"（間違えた問題だけ）/ "one"（1問だけ）
  function startSetRun(setId, mode, qid) {
    const set = setOf(setId);
    if (!set) return 0;
    let ids = set.qids.filter((id) => pastReady(state.past.questions[id]));
    if (mode === "wrong") ids = ids.filter((id) => state.items[id] && state.items[id].lastR !== "o");
    if (mode === "one") ids = ids.filter((id) => id === qid);
    if (!ids.length) return 0;
    state.focus = {
      kind: "set", setId, mode, qid: qid || null,
      queue: ids.map((id) => ({ t: "item", id, sec: "past" })),
      idx: 0, cur: null, pending: null, res: { o: 0, s: 0, x: 0 }, score: { n: 0, ok: 0 }, recorded: false,
    };
    save();
    return ids.length;
  }
  // 中断・完了したときに戻る画面
  function focusBack() {
    const f = state.focus;
    if (!f) return "home";
    if (f.kind === "set") return f.mode === "one" && f.qid ? "pq/" + f.qid : "set/" + f.setId;
    return "topic/" + f.topic;
  }
  const activeSession = () => (route()[0] === "focus" ? state.focus : state.session);

  // 出題する問題の実体（数値はここで決まる。途中で閉じても同じ問題を出せるよう保存する）
  function instance(ses) {
    const step = ses.queue[ses.idx];
    if (ses.cur && ses.cur.idx === ses.idx && ses.cur.id === step.id) {
      if (!ses.pending && Date.now() - ses.cur.t0 > 30 * 60e3) ses.cur.t0 = Date.now();
      return ses.cur.q;
    }
    const it = getItem(step.id);
    let q;
    if (it.kind === "concept") {
      const c = CONCEPT[it.id];
      const order = Drills.shuffle(c.choices.map((_, i) => i));
      q = { q: c.q, choices: order.map((i) => c.choices[i]), answer: order.indexOf(c.a), why: order.map(() => null), exp: c.exp };
    } else if (it.kind === "past") {
      // 過去問は写真を見て①〜⑤で答える（選択肢の順番は本と同じ）
      const pq = state.past.questions[it.id];
      const n = pq.choices === 4 ? 4 : 5;
      q = { past: true, choices: MARK.slice(0, n), answer: pq.answer - 1, why: MARK.slice(0, n).map(() => null), exp: "" };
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
      // 来週出る予定の論点（予習用）
      const readN = TOPICS.length - unreadTopics().length;
      const nextN = Math.max(1, Math.min(4, plannedRead(addDays(d, 7)) - readN));
      const upcoming = unreadTopics().slice(0, nextN);
      body = recent.length
        ? `<p>BellCurve で、今週読んだ論点の例題を解きましょう。</p><ul class="bullets">${recent.map((t) => `<li>${esc(t.title)}</li>`).join("")}</ul>
           ${upcoming.length ? `<p class="small muted">余裕があれば、来週の論点もざっと眺めておくと平日が楽になります：${upcoming.map((t) => esc(t.title)).join("、")}</p>` : ""}`
        : `<p>BellCurve の、次に読む論点（<b>${esc((unreadTopics()[0] || TOPICS[0]).title)}</b>）のあたりを読んで例題を解きましょう。</p>`;
    } else if (ph === "final") {
      body = `<p>残しておいた公式問題集の1回分を、本番と同じ90分で解きましょう。終わったら点数と間違えた論点を記録します。</p>`;
    } else {
      body = `<p>公式問題集を半分（前半か後半）解きましょう。終わったら点数と、間違えた問題の論点を記録します。間違えた論点はスマホの演習で多めに出ます。</p>
        <p class="small muted">問題を写真で取り込めば、平日の電車でも解けます（机 →「過去問を写真で取り込む」）。</p>`;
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
    // 取り込んだ過去問を消したり正解を外したりした問題は、飛ばす
    while (ses.idx < ses.queue.length && ses.queue[ses.idx].t === "item" && !getItem(ses.queue[ses.idx].id)) {
      ses.queue.splice(ses.idx, 1);
      ses.cur = null;
      ses.pending = null;
    }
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

  const rateButtons = (p) => `
        <div class="actions">
          ${p.correct
            ? `<button class="btn primary big" data-act="rate" data-r="o">自信あり ○</button><button class="btn" data-act="rate" data-r="s">まぐれ・あやしい △</button>`
            : `<button class="btn primary big" data-act="rate" data-r="x">次へ（あとでもう一度出ます）</button>`}
        </div>`;

  // 過去問：写真を見て①〜⑤で答える
  function viewPastQuestion(ses, step, it, q) {
    const pq = state.past.questions[it.id];
    const set = setOf(pq.setId);
    const p = ses.pending;
    const imgs = pq.images.map((k) => `<img class="pimg" data-img="${esc(k)}" data-act="zoom" alt="${esc(it.name)} の写真（押すと拡大）">`).join("");
    const btns = q.choices.map((c, i) => {
      let cls = "";
      if (p) cls = i === q.answer ? "correct" : i === p.choice ? "wrong" : "dim";
      return `<button class="pchoice ${cls}" data-act="choose" data-i="${i}" ${p ? "disabled" : ""} aria-label="${i + 1}番">${c}</button>`;
    }).join("");
    let fb = "";
    if (p) {
      fb = `
        <div class="feedback ${p.correct ? "ok" : "ng"}" id="fb">
          <div class="fb-title"><strong>${p.correct ? "正解" : `不正解　正解は ${MARK[q.answer]}`}</strong><span class="muted small">${mmss(p.sec)}（本番は1問2分半が目安）</span></div>
          <p class="muted small">解説は公式問題集の解説ページで確かめましょう。気づいたことはメモしておくと、次に出たときに見られます。</p>
          <label class="notelabel">自分用メモ<textarea data-change="pastNote" data-q="${esc(pq.id)}" rows="3" placeholder="例：分散ではなく標準偏差で割る">${esc(pq.note || "")}</textarea></label>
          ${it.topic ? `<button class="linkbtn" data-act="peek" data-topic="${it.topic}">「${esc(TOPIC[it.topic].title)}」の要点を見る</button>` : ""}
        </div>
        ${rateButtons(p)}`;
    }
    return `
      <div class="qwrap">
        <div class="chips"><span class="chip accent">${SEC_LABEL[step.sec] || "過去問"}</span><span class="chip">${esc(set ? set.label : "過去問")} ${esc(pq.no)}</span>${it.topic ? `<span class="chip">${esc(TOPIC[it.topic].title)}</span>` : ""}</div>
        <div class="pimgs">${imgs}</div>
        <p class="muted small">写真を押すと拡大します。</p>
        <div class="pchoices">${btns}</div>
        ${fb}
      </div>`;
  }

  function viewQuestion(ses, step) {
    const it = getItem(step.id);
    const q = instance(ses);
    if (it.kind === "past") return viewPastQuestion(ses, step, it, q);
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
        ${rateButtons(p)}`;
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
    const tomorrow = allItems().filter((it) => (it.kind === "past" || read.has(it.topic)) && state.items[it.id] && state.items[it.id].due <= addDays(d, 1)).length;
    if (kind === "focus" && ses.kind === "set") {
      const set = setOf(ses.setId);
      const sc = ses.score || { n: 0, ok: 0 };
      const wrong = set ? set.qids.filter((id) => pastReady(state.past.questions[id]) && state.items[id] && state.items[id].lastR !== "o").length : 0;
      return `
        <div class="done">
          <div class="done-mark" aria-hidden="true">✓</div>
          <h2>${set ? `「${esc(set.label)}」` : "過去問"}${ses.mode === "one" ? "の問題" : ""}が終わりました</h2>
          <p class="big-stat">${sc.n}問中 ${sc.ok}問正解${sc.n ? `（${pct(sc.ok / sc.n)}）` : ""}</p>
          ${ses.recorded ? `<p class="muted small">点数を「机 → 公式問題集の記録」に残しました。</p>` : ""}
          ${wrong && ses.mode !== "one" ? `<button class="btn primary big" data-act="setRun" data-setid="${esc(ses.setId)}" data-mode="wrong">間違えた問題だけもう一度（${wrong}問）</button>` : ""}
          <a class="btn ${wrong && ses.mode !== "one" ? "" : "primary"}" href="#/${focusBack()}">戻る</a>
        </div>`;
    }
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
      const name = it.kind === "concept" ? it.name : it.kind === "past" ? `過去問：${it.name}` : `計算：${it.name}`;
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
      ${ph === "input" ? bellCard + pastCardHTML() + paperForm : pastCardHTML() + paperForm + bellCard}`;
  }

  // ---------- 過去問（写真で取り込み） ----------
  const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  function setStats(set) {
    let ready = 0, missing = 0, tried = 0, wrong = 0, n = 0, ok = 0;
    for (const id of set.qids) {
      const q = state.past.questions[id];
      if (!q) continue;
      const isReady = pastReady(q);
      if (isReady) ready++;
      if (!(q.answer >= 1)) missing++;
      const s = state.items[id];
      if (s) {
        tried++; n += s.n; ok += s.ok;
        if (isReady && s.lastR !== "o") wrong++;
      }
    }
    return { total: set.qids.length, ready, missing, tried, wrong, rate: n ? ok / n : null };
  }
  function topicOptions(cur) {
    return `<option value="">論点：未設定</option>` + GROUPS.map((g) => `<optgroup label="${esc(g)}">${TOPICS.filter((t) => t.group === g)
      .map((t) => `<option value="${t.id}" ${cur === t.id ? "selected" : ""}>${esc(t.title)}</option>`).join("")}</optgroup>`).join("");
  }
  const answerSeg = (q) => `<span class="seg aseg" role="group" aria-label="${esc(q.no)}の正解">${MARK.slice(0, q.choices === 4 ? 4 : 5)
    .map((m, i) => `<button class="${q.answer === i + 1 ? "on o" : ""}" data-act="setAnswer" data-q="${esc(q.id)}" data-k="${i + 1}" aria-pressed="${q.answer === i + 1}" aria-label="正解は${i + 1}番">${m}</button>`).join("")}</span>`;

  function pastCardHTML() {
    const rows = state.past.sets.map((set) => {
      const st = setStats(set);
      const meta = [`${st.total}問`];
      if (st.missing) meta.push(`正解未入力${st.missing}`);
      if (st.rate !== null) meta.push(`○${pct(st.rate)}`);
      return `<li><a class="trow" href="#/set/${set.id}"><span class="tt">${esc(set.label)}</span><span class="tacc">${meta.join("・")}</span><span aria-hidden="true">›</span></a></li>`;
    }).join("");
    return `
      <section class="card" id="past">
        <h2>過去問を写真で取り込む</h2>
        <p class="muted small">公式問題集の問題を1問ずつ写真に撮って取り込むと、電車でスマホで解けます。間違えた問題は自動で復習に回ります。写真はこの端末の中だけに保存され、どこにも送信されません。</p>
        ${PH.supported ? "" : `<div class="notice ng">この画面では写真を保存できません。ホーム画面のアプリから開いてください。</div>`}
        ${rows ? `<ul class="tlist">${rows}</ul>` : ""}
        <form data-form="newSet" class="form">
          <label>新しい回の名前<input name="label" required maxlength="40" placeholder="例：2019年6月" autocomplete="off"></label>
          <button class="btn primary" type="submit">回を作る</button>
        </form>
      </section>`;
  }

  function viewSet(setId) {
    const set = setOf(setId);
    if (!set) { setTimeout(() => go("desk")); return ""; }
    const st = setStats(set);
    const rows = set.qids.map((id) => {
      const q = state.past.questions[id];
      const s = state.items[id];
      const meta = [q.answer >= 1 ? `正解 ${MARK[q.answer - 1]}` : `<span class="warn">正解未入力</span>`];
      if (q.topic && TOPIC[q.topic]) meta.push(esc(TOPIC[q.topic].title));
      if (q.note) meta.push("メモあり");
      return `<li><a class="qrow" href="#/pq/${q.id}">
        ${q.images[0] ? `<img class="thumb" data-thumb="${esc(q.images[0])}" alt="">` : `<span class="thumb nothumb">写真なし</span>`}
        <span class="qinfo"><span class="qno">${esc(q.no)}</span><span class="qmeta">${meta.join("・")}</span></span>
        <span class="qres">${s ? rateMark(s.lastR) : ""}</span><span aria-hidden="true">›</span></a></li>`;
    }).join("");
    const id = esc(set.id);
    return `
      <div class="backrow"><a href="#/desk">‹ 机での勉強</a></div>
      <h1 class="ttitle">${esc(set.label)}</h1>
      <div class="sub">${st.total}問・解ける状態 ${st.ready}問${st.missing ? `・正解未入力 ${st.missing}問` : ""}${st.rate !== null ? `・○${pct(st.rate)}` : ""}</div>
      <label class="btn primary big filebtn">写真を追加する（まとめて選べます）<input type="file" accept="image/*" multiple data-change="addPhotos" data-setid="${id}"></label>
      <p class="muted small">コツ：1枚に1問、問題文と選択肢がすべて入るように撮ります。選んだ順番が問題の順番になります。表やグラフが別のページにあるときは、あとで問題ごとに写真を足せます。</p>
      ${st.total ? `<a class="btn" href="#/answers/${id}">${st.missing ? `正解をまとめて入力（未入力 ${st.missing}問）` : "正解と論点をまとめて直す"}</a>` : ""}
      ${st.ready ? `<button class="btn" data-act="setRun" data-setid="${id}" data-mode="all">この回を順番に解く（${st.ready}問）</button>` : ""}
      ${st.wrong ? `<button class="btn" data-act="setRun" data-setid="${id}" data-mode="wrong">間違えた問題だけ解く（${st.wrong}問）</button>` : ""}
      ${rows ? `<h3 class="group">問題</h3><ul class="card qlist">${rows}</ul>` : ""}
      <details class="card">
        <summary>この回の名前を変える・削除する</summary>
        <div class="form">
          <label>回の名前<input value="${esc(set.label)}" maxlength="40" data-change="setLabel" data-setid="${id}"></label>
          <button class="btn danger" data-act="deleteSet" data-setid="${id}">この回と写真をすべて削除</button>
        </div>
      </details>`;
  }

  function viewAnswers(setId) {
    const set = setOf(setId);
    if (!set) { setTimeout(() => go("desk")); return ""; }
    const rows = set.qids.map((qid) => {
      const q = state.past.questions[qid];
      return `
        <li class="arow">
          <div class="arow-head">
            ${q.images[0] ? `<img class="thumb" data-thumb="${esc(q.images[0])}" data-act="zoom" data-zoom="${esc(q.images[0])}" alt="${esc(q.no)}の写真（押すと拡大）">` : `<span class="thumb nothumb">写真なし</span>`}
            <a class="qno" href="#/pq/${q.id}">${esc(q.no)} ›</a>
          </div>
          ${answerSeg(q)}
          <select data-change="pastTopic" data-q="${esc(q.id)}" aria-label="${esc(q.no)}の論点">${topicOptions(q.topic)}</select>
        </li>`;
    }).join("");
    return `
      <div class="backrow"><a href="#/set/${esc(set.id)}">‹ ${esc(set.label)}</a></div>
      <h1 class="ttitle">正解と論点の入力</h1>
      <p class="muted small">公式問題集の解答ページを見ながら、正解の番号を押していきます。論点は分かるものだけで大丈夫です。論点をつけた問題はその論点を読んだ日から、つけていない問題は全論点を読み終えてから、毎日のメニューにも出ます。写真を押すと拡大します。</p>
      <ul class="alist">${rows || `<li class="muted">まだ問題がありません。</li>`}</ul>
      <a class="btn primary big" href="#/set/${esc(set.id)}">入力をおわる</a>`;
  }

  function viewPQ(qid) {
    const q = state.past.questions[qid];
    if (!q) { setTimeout(() => go("desk")); return ""; }
    const set = setOf(q.setId);
    const i = set ? set.qids.indexOf(qid) : -1;
    const prev = i > 0 ? state.past.questions[set.qids[i - 1]] : null;
    const next = set && i >= 0 && i < set.qids.length - 1 ? state.past.questions[set.qids[i + 1]] : null;
    const s = state.items[qid];
    const id = esc(q.id);
    const imgs = q.images.map((k, j) => `
      <figure class="pfig">
        <img class="pimg" data-img="${esc(k)}" data-act="zoom" data-zoom="${esc(k)}" alt="${esc(q.no)}の写真${j + 1}（押すと拡大）">
        <button class="linkbtn" data-act="removeImage" data-q="${id}" data-i="${j}">この写真を外す</button>
      </figure>`).join("");
    const canUsePrev = prev && prev.images.length && prev.images.some((k) => !q.images.includes(k));
    return `
      <div class="backrow"><a href="#/set/${esc(q.setId)}">‹ ${esc(set ? set.label : "過去問")}</a></div>
      <div class="pqnav">
        ${prev ? `<a class="btn" href="#/pq/${prev.id}">‹ 前の問題</a>` : `<span></span>`}
        ${next ? `<a class="btn" href="#/pq/${next.id}">次の問題 ›</a>` : `<span></span>`}
      </div>
      <h1 class="ttitle">${esc(q.no)}</h1>
      <div class="sub">${s ? `${s.n}回解いた・最後は ${rateMark(s.lastR)}・次の復習 ${jpDate(s.due)}` : "まだ解いていません"}</div>
      <div class="pimgs">${imgs || `<p class="muted">写真がありません。</p>`}</div>
      <label class="btn filebtn">この問題に写真を足す<input type="file" accept="image/*" data-change="addPhotoToQ" data-q="${id}"></label>
      ${canUsePrev ? `<button class="btn" data-act="usePrevPhoto" data-q="${id}">前の問題（${esc(prev.no)}）の写真も付ける</button>` : ""}
      <section class="card form">
        <label>番号<input value="${esc(q.no)}" maxlength="20" data-change="pastNo" data-q="${id}"></label>
        <div class="fieldlabel">正解</div>
        ${answerSeg(q)}
        <label>選択肢の数<select data-change="pastChoices" data-q="${id}"><option value="5" ${q.choices !== 4 ? "selected" : ""}>5つ（①〜⑤）</option><option value="4" ${q.choices === 4 ? "selected" : ""}>4つ（①〜④）</option></select></label>
        <label>論点<select data-change="pastTopic" data-q="${id}">${topicOptions(q.topic)}</select></label>
        <label>自分用メモ<textarea rows="3" data-change="pastNote" data-q="${id}" placeholder="解説を読んで気づいたこと">${esc(q.note || "")}</textarea></label>
      </section>
      ${pastReady(q) ? `<button class="btn primary big" data-act="setRun" data-setid="${esc(q.setId)}" data-mode="one" data-q="${id}">この問題を解く</button>` : `<p class="muted small">正解と写真がそろうと、出題されるようになります。</p>`}
      <button class="btn danger" data-act="deletePQ" data-q="${id}">この問題を削除</button>`;
  }

  // 取り込み・削除
  function nextNumber(set) {
    let max = 0;
    for (const id of set.qids) {
      const m = /(\d+)/.exec((state.past.questions[id] || {}).no || "");
      if (m) max = Math.max(max, Number(m[1]));
    }
    return max + 1;
  }
  const isQuota = (e) => !!e && (e.name === "QuotaExceededError" || /quota/i.test(String(e.message || "")));
  async function addPhotosToSet(setId, files) {
    const set = setOf(setId);
    if (!set) return 0;
    if (!PH.supported) { toast("この画面では写真を保存できません"); return 0; }
    let num = nextNumber(set);
    let added = 0, failed = 0, quota = false;
    for (let i = 0; i < files.length; i++) {
      toast(`写真を取り込み中… ${i + 1}/${files.length}`);
      try {
        const key = await PH.importFile(files[i]);
        const id = newId("p");
        state.past.questions[id] = { id, setId, no: `問${num}`, answer: null, choices: 5, topic: null, note: "", images: [key], created: Date.now() };
        set.qids.push(id);
        num++;
        added++;
        save();
      } catch (e) {
        failed++;
        if (isQuota(e)) { quota = true; break; }
      }
    }
    if (quota) toast("端末の空き容量が足りません。不要な写真を消すか、空きを作ってください");
    else if (failed) toast(`${added}枚取り込みました（${failed}枚は読み込めませんでした）`);
    else toast(`${added}枚取り込みました。続けて正解を入力します`);
    if (added) go("answers/" + setId); else render();
    return added;
  }
  async function addPhotoToQuestion(qid, file) {
    const q = state.past.questions[qid];
    if (!q) return;
    toast("写真を取り込み中…");
    try {
      const key = await PH.importFile(file);
      q.images.push(key);
      save();
      toast("写真を足しました");
      render();
    } catch (e) {
      toast(isQuota(e) ? "端末の空き容量が足りません" : "写真を読み込めませんでした");
    }
  }
  const usedImageKeys = () => new Set(Object.values(state.past.questions).flatMap((q) => q.images || []));
  async function dropUnusedImages(keys) {
    const used = usedImageKeys();
    for (const k of keys) if (!used.has(k)) await PH.remove(k).catch(() => {});
  }
  function purgeFromSessions(ids) {
    const gone = new Set(ids);
    for (const ses of [state.session, state.focus]) {
      if (!ses || !Array.isArray(ses.queue)) continue;
      let before = 0;
      ses.queue = ses.queue.filter((st, i) => {
        const drop = st.t === "item" && gone.has(st.id);
        if (drop && i < ses.idx) before++;
        return !drop;
      });
      ses.idx = Math.max(0, ses.idx - before);
      if (ses.cur && gone.has(ses.cur.id)) { ses.cur = null; ses.pending = null; }
    }
  }
  // 問題を消し、使っていた写真のキーを返す（写真は、ほかの問題で使っていなければあとで消す）
  function removeQuestions(ids) {
    const keys = [];
    for (const id of ids) {
      const q = state.past.questions[id];
      if (!q) continue;
      keys.push(...(q.images || []));
      const set = setOf(q.setId);
      if (set) set.qids = set.qids.filter((x) => x !== id);
      delete state.past.questions[id];
      delete state.items[id];
    }
    purgeFromSessions(ids);
    return keys;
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
    } else if (ui.sheet.kind === "image") {
      title = "写真";
      body = `
        <div class="zoombar">
          <button class="btn" data-act="zoomStep" data-d="-1" ${ui.zoom <= ZOOMS[0] ? "disabled" : ""}>小さく</button>
          <span class="muted small">${ui.zoom}%</span>
          <button class="btn" data-act="zoomStep" data-d="1" ${ui.zoom >= ZOOMS[ZOOMS.length - 1] ? "disabled" : ""}>大きく</button>
        </div>
        <div class="zoomwrap"><img class="zoomimg" data-img="${esc(ui.sheet.param)}" style="width:${ui.zoom}%" alt="拡大した写真"></div>`;
    } else {
      title = "電卓・数表";
      body = toolsHTML();
    }
    // 開いたままの切り替え（電卓↔数表）は中身だけ差し替える（開くアニメーションを繰り返さない）
    const key = ui.sheet.kind + ":" + (ui.sheet.param || "");
    const panel = el.querySelector(".sheet-panel");
    if (!el.hidden && panel && panel.dataset.key === key) {
      panel.querySelector(".sheet-body").innerHTML = body;
      hydrateImages(el);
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
    hydrateImages(el);
  }

  // 写真は端末内のデータベースから読み込んで、描画のあとで差し込む
  const ZOOMS = [100, 150, 200, 300];
  function hydrateImages(root) {
    root.querySelectorAll("img[data-img]:not([src]), img[data-thumb]:not([src])").forEach((img) => {
      const thumb = img.dataset.thumb;
      const key = thumb ? "thumb_" + thumb : img.dataset.img;
      PH.url(key)
        .then((u) => u || (thumb ? PH.url(thumb) : null))
        .then((u) => { if (u) img.src = u; else showMissing(img); })
        .catch(() => showMissing(img));
    });
  }
  function showMissing(img) {
    if (!img.isConnected) return;
    const small = img.classList.contains("thumb");
    const d = document.createElement("div");
    d.className = small ? "thumb nothumb" : "pmissing";
    d.textContent = small ? "写真なし" : "この端末に写真がありません（写真つきのバックアップから戻せます）";
    img.replaceWith(d);
  }

  // ---------- 設定 ----------
  async function fillStorageInfo() {
    const el = document.getElementById("storageInfo");
    if (!el) return;
    const n = usedImageKeys().size;
    const est = await PH.estimate();
    const mb = est && est.usage ? `・このアプリが端末で使っている容量 約${(est.usage / 1048576).toFixed(1)}MB` : "";
    if (el.isConnected) el.textContent = `取り込んだ写真 ${n}枚${mb}`;
  }
  function viewSettings() {
    const st = state.settings;
    const photoN = usedImageKeys().size;
    const prepared = ui.prepared;
    const photoBackup = !photoN ? "" : prepared
      ? `<button class="btn primary" data-act="savePrepared">写真つきバックアップを保存する（約${(prepared.size / 1048576).toFixed(1)}MB）</button>`
      : `<button class="btn" data-act="exportPhotos">写真つきのバックアップを作る（${photoN}枚）</button>`;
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
        <button class="btn" data-act="export">ファイルに書き出す${photoN ? "（写真なし）" : ""}</button>
        <button class="btn" data-act="copyExport">テキストとしてコピー${photoN ? "（写真なし）" : ""}</button>
        ${photoBackup}
        ${photoN ? `<p class="muted small">過去問の写真は個人で使うためのものです。写真つきのバックアップは自分の端末やクラウドにだけ保存し、人に渡さないでください。</p>` : ""}
        <label class="btn filebtn">ファイルから復元<input type="file" accept="application/json,.json" data-change="importFile"></label>
        <details><summary>テキストから復元</summary><textarea id="importText" rows="4" placeholder="コピーした記録を貼り付け"></textarea><button class="btn" data-act="importText">この内容で復元</button></details>
      </section>
      <section class="card">
        <h2>ホーム画面に追加</h2>
        <p class="small">iPhone：Safari の共有ボタン →「ホーム画面に追加」。<br>Android：Chrome のメニュー →「ホーム画面に追加」。<br>ホーム画面から開くと全画面になり、電波がなくても使えます。</p>
      </section>
      <section class="card">
        <p class="muted small" id="storageInfo">&nbsp;</p>
        <button class="btn danger" data-act="reset">すべての学習記録と写真を消す</button>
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
      case "set": html = viewSet(param); break;
      case "answers": html = viewAnswers(param); break;
      case "pq": html = viewPQ(param); break;
      case "tools": html = viewTools(); break;
      case "settings": html = viewSettings(); break;
      default: html = viewHome();
    }
    const app = document.getElementById("app");
    app.innerHTML = html;
    hydrateImages(app);
    if (view === "settings") fillStorageInfo();
    document.body.dataset.view = view;
    const tab = view === "topic" ? "topics" : ["set", "answers", "pq"].includes(view) ? "desk" : view;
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
    // 過去問の回を最後まで解いたら、点数を公式問題集の記録に残す
    if (ses === state.focus && ses.kind === "set" && ses.mode === "all" && !ses.recorded && ses.idx >= ses.queue.length && ses.score && ses.score.n) {
      const set = setOf(ses.setId);
      state.papers.push({ date: today(), label: `${set ? set.label : "過去問"}（スマホ）`, score: ses.score.ok, total: ses.score.n, topics: [] });
      ses.recorded = true;
    }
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
      go(view === "focus" ? focusBack() : "home");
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
      if (!step.retry) {
        recordItem(step.id, r);
        if (ses.score) { ses.score.n++; if (r !== "x") ses.score.ok++; }
      }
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
      await saveFile(new File([exportJSON()], `stat2-backup-${today()}.json`, { type: "application/json" }));
    },
    async copyExport() {
      try {
        await navigator.clipboard.writeText(exportJSON());
        state.lastBackup = today(); save(); render();
        toast("コピーしました。メモアプリなどに貼って保存してください");
      } catch (e) { toast("コピーできませんでした"); }
    },
    // 写真つきは作るのに時間がかかるので、作る→保存の2段階（iPhoneの共有は押した直後でないと開けないため）
    async exportPhotos() {
      toast("写真つきのバックアップを作っています…");
      try {
        const data = await exportWithPhotos();
        ui.prepared = new File([data], `stat2-backup-photos-${today()}.json`, { type: "application/json" });
        toast("できました。「保存する」を押してください");
      } catch (e) {
        toast("作れませんでした（空き容量を確認してください）");
      }
      render();
    },
    async savePrepared() {
      if (!ui.prepared) return;
      const ok = await saveFile(ui.prepared);
      if (ok) { ui.prepared = null; render(); }
    },
    importText() {
      const text = document.getElementById("importText").value.trim();
      if (text) importData(text);
    },
    async reset() {
      if (!confirm("すべての学習記録と、取り込んだ過去問の写真を消します。元に戻せません。よろしいですか？")) return;
      if (!confirm("本当に消しますか？（バックアップを書き出していなければ、先に書き出してください）")) return;
      state = defaults();
      save();
      ui.prepared = null;
      try { for (const k of await PH.allKeys()) await PH.remove(String(k).replace(/^thumb_/, "")); } catch (e) { /* 写真がなければ何もしない */ }
      go("setup");
    },
    // ----- 過去問（写真） -----
    setRun(el) {
      const n = startSetRun(el.dataset.setid, el.dataset.mode, el.dataset.q);
      if (!n) { toast(el.dataset.mode === "wrong" ? "間違えた問題はありません" : "解ける問題がありません（正解と写真を確かめてください）"); return; }
      ui.quick = false;
      go("focus");
    },
    setAnswer(el) {
      const q = state.past.questions[el.dataset.q];
      if (!q) return;
      q.answer = Number(el.dataset.k);
      refreshUnstarted();
      save();
      render();
    },
    zoom(el) { openSheet("image", el.dataset.zoom || el.dataset.img); },
    zoomStep(el) {
      const i = Math.max(0, ZOOMS.indexOf(ui.zoom));
      ui.zoom = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + Number(el.dataset.d)))];
      renderSheet();
    },
    usePrevPhoto(el) {
      const q = state.past.questions[el.dataset.q];
      const set = q && setOf(q.setId);
      if (!set) return;
      const prev = state.past.questions[set.qids[set.qids.indexOf(q.id) - 1]];
      if (!prev) return;
      // 共通の問題文や表は前に置く
      q.images = prev.images.filter((k) => !q.images.includes(k)).concat(q.images);
      save();
      toast(`${prev.no} の写真を付けました`);
      render();
    },
    async removeImage(el) {
      const q = state.past.questions[el.dataset.q];
      if (!q) return;
      const key = q.images[Number(el.dataset.i)];
      if (!key || !confirm("この写真をこの問題から外しますか？")) return;
      q.images = q.images.filter((k) => k !== key);
      refreshUnstarted();
      save();
      render();
      await dropUnusedImages([key]);
    },
    async deletePQ(el) {
      const q = state.past.questions[el.dataset.q];
      if (!q || !confirm(`${q.no} を削除します。よろしいですか？`)) return;
      const setId = q.setId;
      const keys = removeQuestions([q.id]);
      refreshUnstarted();
      save();
      go("set/" + setId);
      await dropUnusedImages(keys);
    },
    async deleteSet(el) {
      const set = setOf(el.dataset.setid);
      if (!set || !confirm(`「${set.label}」の${set.qids.length}問と写真をすべて削除します。元に戻せません。よろしいですか？`)) return;
      const keys = removeQuestions(set.qids.slice());
      state.past.sets = state.past.sets.filter((s) => s.id !== set.id);
      refreshUnstarted();
      save();
      go("desk");
      await dropUnusedImages(keys);
    },
  };

  // ファイルを保存する（iPhone は共有シートから「ファイルに保存」など）
  async function saveFile(file) {
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: file.name });
      } else {
        const url = URL.createObjectURL(file);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
      }
      state.lastBackup = today();
      save();
      render();
      toast("書き出しました");
      return true;
    } catch (e) {
      if (e && e.name === "AbortError") return false;
      toast("書き出せませんでした。もう一度押すか、テキストとしてコピーを試してください");
      return false;
    }
  }
  function exportObject() {
    const s = Object.assign({}, state, { session: null, focus: null });
    return { app: "stat2", version: APP_VERSION, exportedAt: new Date().toISOString(), state: s };
  }
  const exportJSON = () => JSON.stringify(exportObject());
  async function exportWithPhotos() {
    const obj = exportObject();
    obj.photos = await PH.exportKeys([...usedImageKeys()]);
    return JSON.stringify(obj);
  }
  async function importData(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { toast("読み込めませんでした（形式が違います）"); return; }
    if (!obj || obj.app !== "stat2" || !obj.state || typeof obj.state.items !== "object") { toast("このアプリの記録ではないようです"); return; }
    const photoN = obj.photos ? Object.keys(obj.photos).filter((k) => !k.startsWith("thumb_")).length : 0;
    if (!confirm(`いまの記録を、読み込んだ記録で置き換えます${photoN ? `（写真${photoN}枚も戻します）` : ""}。よろしいですか？`)) return;
    if (photoN) {
      toast("写真を戻しています…");
      try { await PH.importAll(obj.photos); } catch (e) { toast("写真の一部を戻せませんでした"); }
    }
    state = normalize(obj.state);
    state.setupDone = true;
    state.session = null;
    save();
    toast(photoN ? `復元しました（写真${photoN}枚）` : "復元しました");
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
    } else if (el.dataset.change) {
      pastChange(el);
    }
  });
  // 過去問の取り込み・編集の入力
  function pastChange(el) {
    const ch = el.dataset.change;
    if (ch === "addPhotos") {
      const files = el.files ? [...el.files] : [];
      el.value = "";
      if (files.length) addPhotosToSet(el.dataset.setid, files);
      return;
    }
    if (ch === "addPhotoToQ") {
      const file = el.files && el.files[0];
      el.value = "";
      if (file) addPhotoToQuestion(el.dataset.q, file);
      return;
    }
    if (ch === "setLabel") {
      const set = setOf(el.dataset.setid);
      const v = el.value.trim().slice(0, 40);
      if (set && v) { set.label = v; save(); render(); }
      return;
    }
    const q = state.past.questions[el.dataset.q];
    if (!q) return;
    if (ch === "pastNote") {
      // 入力中の欄を作り直さないよう、描き直さずに保存だけする
      q.note = el.value.slice(0, 1000);
      save();
      toast("メモを保存しました");
    } else if (ch === "pastTopic") {
      q.topic = TOPIC[el.value] ? el.value : null;
      refreshUnstarted();
      save();
    } else if (ch === "pastNo") {
      const v = el.value.trim().slice(0, 20);
      if (v) q.no = v;
      save();
      render();
    } else if (ch === "pastChoices") {
      q.choices = el.value === "4" ? 4 : 5;
      if (q.answer > q.choices) q.answer = null;
      save();
      render();
    }
  }
  document.addEventListener("input", (e) => {
    if (e.target.id === "setupExam" && validDay(e.target.value)) {
      const r = document.getElementById("setupRead");
      if (r) r.value = addDays(e.target.value, -42);
    }
  });
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.dataset.form === "newSet") {
      e.preventDefault();
      const label = String(new FormData(form).get("label") || "").trim().slice(0, 40);
      if (!label) return;
      const id = newId("s");
      state.past.sets.push({ id, label, qids: [], created: Date.now() });
      save();
      go("set/" + id);
      return;
    }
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
  window.__stat2 = { get state() { return state; }, buildQueue, today, calcEval, addPhotosToSet, exportWithPhotos, importData };
})();
