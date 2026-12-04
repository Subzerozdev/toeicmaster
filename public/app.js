"use strict";
// ======================= Trạng thái & tiện ích =======================
const S = {
  user: null, cards: [], byId: new Map(), prog: new Map(),
  today: { new_count: 0, reviews: 0, correct: 0 }, newPerDay: 15,
  session: null, keyHandler: null, timer: null,
};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $("#app");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const DAY = 86400000;

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method, credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && S.user) { S.user = null; route(); }
  if (!res.ok) throw new Error(data.error || "Có lỗi xảy ra");
  return data;
}

function speak(text) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "en-US"; u.rate = 0.9;
  speechSynthesis.speak(u);
}

const status = (p) => (!p ? "new" : p.interval >= 21 ? "mastered" : "learning");
const isHard = (p) => p && (p.lapses >= 2 || p.wrong > p.correct);
const firstMeaning = (c) => c.m[0][1];
const allMeanings = (c) => c.m.map(([pos, vi]) => `<span class="pos">${esc(pos)}</span> ${esc(vi)}`).join("<br>");
const hasCloze = (c) => !!(c.e && /\[\[.+?\]\]/.test(c.e[0]));

function exHTML(en, blank) {
  const m = en.match(/^([\s\S]*?)\[\[(.+?)\]\]([\s\S]*)$/);
  if (!m) return esc(en);
  return esc(m[1]) + (blank ? '<span class="blank">&nbsp;</span>' : `<mark>${esc(m[2])}</mark>`) + esc(m[3]);
}
function exBlock(c, blank = false, showVi = true) {
  if (!c.e) return "";
  return `<div class="example">${exHTML(c.e[0], blank)}${showVi && c.e[1] ? `<div class="vi">${esc(c.e[1])}</div>` : ""}</div>`;
}
function phrasesBlock(c) {
  if (!c.p.length) return "";
  return `<ul class="phrases">${c.p.map(([en, vi]) => `<li><b>${esc(en)}</b> — ${esc(vi)}</li>`).join("")}</ul>`;
}

function setKeys(fn) { S.keyHandler = fn; }
document.addEventListener("keydown", (e) => {
  if (!S.keyHandler || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.tagName === "INPUT" && e.key !== "Escape") return;
  S.keyHandler(e);
});

// ======================= Dữ liệu người dùng =======================
async function loadProgress() {
  const d = await api("/api/progress");
  S.prog = new Map(d.progress.map((p) => [p.word_id, p]));
  S.today = d.today; S.newPerDay = d.new_per_day;
}
const dueCards = (now) => S.cards
  .filter((c) => { const p = S.prog.get(c.id); return p && p.due <= now; })
  .sort((a, b) => S.prog.get(a.id).due - S.prog.get(b.id).due);
const unseenCards = () => S.cards.filter((c) => !S.prog.has(c.id));

// ======================= Giao diện sáng / tối =======================
const THEMES = [["auto", "🌓", "Tự động theo thiết bị"], ["light", "☀️", "Sáng"], ["dark", "🌙", "Tối"]];
function applyTheme() {
  const t = localStorage.getItem("tm_theme") || "auto";
  const root = document.documentElement;
  if (t === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t);
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  const meta = $('meta[name="theme-color"]'); if (meta) meta.content = dark ? "#0f1420" : "#2563eb";
  const cur = THEMES.find((x) => x[0] === t);
  $$(".theme-btn").forEach((b) => { b.textContent = cur[1]; b.title = "Giao diện: " + cur[2] + " (bấm để đổi)"; });
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".theme-btn")) return;
  const t = localStorage.getItem("tm_theme") || "auto";
  localStorage.setItem("tm_theme", THEMES[(THEMES.findIndex((x) => x[0] === t) + 1) % THEMES.length][0]);
  applyTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
applyTheme();

// ======================= Router =======================
function route() {
  clearTimeout(S.timer); setKeys(null);
  const hash = location.hash || "#/";
  $("#topbar").hidden = !S.user;
  if (!S.user) return viewAuth();
  $$("[data-nav]").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === hash));
  if (hash === "#/browse") return viewBrowse();
  if (hash === "#/stats") return viewStats();
  if (hash === "#/practice") return viewPractice();
  if (hash === "#/study" && S.session) return nextItem();
  if (hash === "#/study") { location.hash = "#/"; return; }
  return viewHome();
}
window.addEventListener("hashchange", route);
$$("#topbar a").forEach((a) => a.addEventListener("click", () => { if (a.getAttribute("href") === location.hash) route(); }));
function go(h) { if (location.hash === h) route(); else location.hash = h; }

$("#logout").addEventListener("click", async () => {
  await api("/api/auth/logout", "POST", {}).catch(() => {});
  S.user = null; S.prog = new Map(); S.session = null; location.hash = "#/"; route();
});

// ======================= Đăng nhập / Đăng ký =======================
function viewAuth(mode = "login") {
  app.innerHTML = `
    <button class="theme-btn theme-fixed"></button>
    <h1 class="center">TOEIC<span style="color:var(--primary)">Master</span></h1>
    <p class="muted center">Học từ vựng TOEIC bằng lặp lại ngắt quãng — nhớ lâu, ôn đúng lúc.</p>
    <div class="card">
      <div class="tabs">
        <button data-m="login" class="${mode === "login" ? "on" : ""}">Đăng nhập</button>
        <button data-m="register" class="${mode === "register" ? "on" : ""}">Đăng ký</button>
      </div>
      <form id="f">
        <label for="u">Tên đăng nhập</label>
        <input id="u" autocomplete="username" required minlength="3" maxlength="30" autocapitalize="none" />
        <label for="p">Mật khẩu${mode === "register" ? " (từ 8 ký tự)" : ""}</label>
        <input id="p" type="password" autocomplete="${mode === "login" ? "current-password" : "new-password"}" required minlength="${mode === "register" ? 8 : 1}" />
        <div id="err" class="err" hidden></div>
        <button class="primary big" style="margin-top:1rem">${mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>
      </form>
    </div>`;
  $$(".tabs button").forEach((b) => b.addEventListener("click", () => viewAuth(b.dataset.m)));
  applyTheme();
  $("#f").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#f .primary"); btn.disabled = true;
    try {
      const d = await api(`/api/auth/${mode}`, "POST", { username: $("#u").value, password: $("#p").value });
      S.user = d.user; await loadProgress(); location.hash = "#/"; route();
    } catch (err) {
      const el = $("#err"); el.textContent = err.message; el.hidden = false; btn.disabled = false;
    }
  });
}

// ======================= Trang chủ =======================
function viewHome() {
  const now = Date.now();
  const due = dueCards(now).length;
  const unseen = unseenCards().length;
  const newAvail = Math.min(Math.max(0, S.newPerDay - S.today.new_count), unseen);
  const counts = { new: 0, learning: 0, mastered: 0 };
  S.cards.forEach((c) => counts[status(S.prog.get(c.id))]++);
  const total = S.cards.length;
  const pct = (n) => ((n / total) * 100).toFixed(1);
  const hardN = S.cards.filter((c) => isHard(S.prog.get(c.id))).length;
  const todo = due + newAvail;

  app.innerHTML = `
    <h1>Xin chào, ${esc(S.user.username)} 👋</h1>
    <div class="grid3">
      <div class="tile"><b>${due}</b><span>Cần ôn</span></div>
      <div class="tile"><b>${newAvail}</b><span>Từ mới hôm nay</span></div>
      <div class="tile"><b>${S.today.reviews}</b><span>Đã làm hôm nay</span></div>
    </div>
    ${todo > 0
      ? `<button class="primary big" id="start">Bắt đầu học · ${due} ôn + ${newAvail} mới</button>`
      : `<div class="card center"><b>🎉 Hôm nay bạn đã hoàn thành!</b><p class="muted small" style="margin:.3rem 0 0">Các từ đã học sẽ quay lại đúng lúc cần ôn.</p></div>`}
    <div class="row" style="margin-top:.7rem">
      ${unseen > 0 ? `<button id="more">+ Học thêm 10 từ mới</button>` : ""}
      ${hardN > 0 ? `<button id="hard">Luyện ${Math.min(hardN, 20)} từ khó</button>` : ""}
    </div>

    <h2>Tiến độ ${total} thẻ từ vựng</h2>
    <div class="card">
      <div class="bar">
        <i style="width:${pct(counts.mastered)}%;background:var(--ok)"></i>
        <i style="width:${pct(counts.learning)}%;background:var(--warn)"></i>
      </div>
      <div class="legend">
        <span><span class="dot" style="background:var(--ok)"></span>Đã thuộc ${counts.mastered}</span>
        <span><span class="dot" style="background:var(--warn)"></span>Đang học ${counts.learning}</span>
        <span><span class="dot" style="background:var(--line)"></span>Chưa học ${counts.new}</span>
      </div>
      <p class="muted small" style="margin:.7rem 0 0">“Đã thuộc” = lần ôn kế tiếp cách từ 21 ngày trở lên.</p>
    </div>

    <h2>Cài đặt</h2>
    <div class="card row">
      <label for="npd" style="margin:0;flex:1">Số từ mới mỗi ngày</label>
      <select id="npd" style="width:auto">${[5, 10, 15, 20, 30, 50].map((n) => `<option ${n === S.newPerDay ? "selected" : ""}>${n}</option>`).join("")}</select>
    </div>`;

  $("#start")?.addEventListener("click", () => startSession({}));
  $("#more")?.addEventListener("click", () => startSession({ extraNew: 10, onlyNew: true }));
  $("#hard")?.addEventListener("click", () => startSession({ hardOnly: true }));
  $("#npd").addEventListener("change", async (e) => {
    try { const d = await api("/api/settings", "PUT", { new_per_day: Number(e.target.value) }); S.newPerDay = d.new_per_day; viewHome(); }
    catch (err) { alert(err.message); }
  });
}

// ======================= Phiên học =======================
const mkItem = (card, isNew) => ({ card, isNew, first: true, retry: false, intro: isNew });

function startSession(opts) {
  const now = Date.now();
  let items;
  if (opts.hardOnly) {
    items = S.cards.filter((c) => isHard(S.prog.get(c.id)))
      .sort((a, b) => S.prog.get(b.id).lapses - S.prog.get(a.id).lapses).slice(0, 20).map((c) => mkItem(c, false));
  } else {
    const due = opts.onlyNew ? [] : dueCards(now).slice(0, 50);
    const newLeft = (opts.onlyNew ? 0 : Math.max(0, S.newPerDay - S.today.new_count)) + (opts.extraNew || 0);
    const fresh = unseenCards().slice(0, newLeft);
    items = [...due.map((c) => mkItem(c, false)), ...fresh.map((c) => mkItem(c, true))];
  }
  if (!items.length) return go("#/");
  S.session = { queue: items, total: items.length, done: 0, firstTotal: 0, firstCorrect: 0, missed: [], cur: null };
  go("#/study");
}

function nextItem() {
  clearTimeout(S.timer); setKeys(null);
  const s = S.session;
  if (!s) return go("#/");
  if (!s.queue.length) return viewSummary();
  const item = s.queue.shift();
  s.cur = item;
  item.t0 = Date.now();
  if (item.intro) return viewIntro(item);
  return viewExercise(item);
}

function topBar() {
  const s = S.session;
  return `<div class="progress-top"><button class="link" id="quit">✕</button>
    <div class="bar"><i style="width:${(s.done / s.total) * 100}%"></i></div>
    <span class="muted small">${s.done}/${s.total}</span></div>`;
}
function bindQuit() { $("#quit")?.addEventListener("click", () => { if (confirm("Thoát phiên học? Tiến độ đã làm vẫn được lưu.")) { S.session = null; go("#/"); } }); }

function viewIntro(item) {
  const c = item.card;
  app.innerHTML = `${topBar()}
    <div class="card study-card">
      <span class="tag new">TỪ MỚI</span>
      <div class="word">${esc(c.w)}<button class="speak" id="spk" title="Nghe phát âm">🔊</button></div>
      <div class="meaning">${allMeanings(c)}</div>
      ${exBlock(c)}${phrasesBlock(c)}
      <button class="primary big" id="go" style="margin-top:1rem">Đã hiểu — làm bài kiểm tra <kbd>Enter</kbd></button>
    </div>`;
  bindQuit();
  $("#spk").addEventListener("click", () => speak(c.w));
  const next = () => { item.intro = false; item.t0 = Date.now(); viewExercise(item); };
  $("#go").addEventListener("click", next);
  setKeys((e) => { if (e.key === "Enter") next(); });
  speak(c.w);
}

function wpick(options) {
  const list = options.filter(([, w]) => w > 0);
  let r = Math.random() * list.reduce((a, [, w]) => a + w, 0);
  for (const [m, w] of list) { if ((r -= w) <= 0) return m; }
  return list[0][0];
}
function pickMode(item) {
  const c = item.card, p = S.prog.get(c.id), cl = hasCloze(c) ? 1 : 0;
  if (item.isNew && item.first) return "mcq_ev";
  if (item.retry) return wpick([["mcq_ev", 2], ["mcq_ve", 2], ["cloze", cl * 2]]);
  const iv = p ? p.interval : 0;
  if (iv < 2) return wpick([["mcq_ev", 3], ["mcq_ve", 2], ["cloze", cl * 2]]);
  if (iv < 10) return wpick([["mcq_ve", 2], ["cloze", cl * 3], ["type", 2], ["flash", 1]]);
  return wpick([["type", 3], ["cloze", cl * 2], ["flash", 2], ["mcq_ve", 1]]);
}

function distractors(card, n, get) {
  const pos = card.m[0][0], target = get(card).toLowerCase(), stem = card.w.toLowerCase().slice(0, 5);
  const pool = shuffle(S.cards.filter((c) => c.id !== card.id && c.w.toLowerCase().slice(0, 5) !== stem));
  const out = [], seen = new Set([target]);
  for (const c of [...pool.filter((c) => c.m[0][0] === pos), ...pool]) {
    const v = get(c), k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(v);
    if (out.length === n) break;
  }
  return out;
}

function viewExercise(item) {
  const c = item.card;
  const mode = pickMode(item);
  item.mode = mode;
  const tag = item.retry ? '<span class="tag retry">LÀM LẠI</span>' : item.isNew ? '<span class="tag new">TỪ MỚI</span>' : '<span class="tag">ÔN TẬP</span>';
  let body = "", onAnswer;

  if (mode === "mcq_ev" || mode === "mcq_ve" || mode === "cloze") {
    let prompt, right, opts;
    if (mode === "mcq_ev") {
      prompt = `<div class="word">${esc(c.w)}<button class="speak" id="spk">🔊</button></div><div class="pos">${esc(c.m[0][0])}</div><div class="prompt">Nghĩa của từ này là gì?</div>`;
      right = firstMeaning(c); opts = distractors(c, 3, firstMeaning);
    } else if (mode === "mcq_ve") {
      prompt = `<div class="meaning" style="font-size:1.4rem;font-weight:700">${esc(firstMeaning(c))}</div><div class="pos">${esc(c.m[0][0])}</div><div class="prompt">Chọn từ tiếng Anh đúng:</div>`;
      right = c.w; opts = distractors(c, 3, (x) => x.w);
    } else {
      prompt = `<div class="prompt" style="font-size:1.25rem">${exHTML(c.e[0], true)}</div><div class="muted small" style="text-align:left">Chọn từ điền vào chỗ trống (kiểu TOEIC Part 5/6):</div>`;
      right = c.w; opts = distractors(c, 3, (x) => x.w);
    }
    const options = shuffle([right, ...opts]);
    body = `${prompt}<div class="opts" id="opts">${options.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join("")}</div>`;
    onAnswer = () => {
      let done = false;
      const pickOpt = (i) => {
        if (done) return; done = true;
        const ok = options[i] === right;
        $$(".opt").forEach((b, j) => { if (options[j] === right) b.classList.add("right"); else if (j === i) b.classList.add("wrong"); });
        $("#opts").classList.add("locked");
        finish(item, ok, null, ok ? "" : `Đáp án đúng: <span class="ans">${esc(right)}</span>`);
      };
      $$(".opt").forEach((b) => b.addEventListener("click", () => pickOpt(Number(b.dataset.i))));
      setKeys((e) => { const n = Number(e.key); if (n >= 1 && n <= options.length) pickOpt(n - 1); });
    };
  } else if (mode === "type") {
    const hint = c.w.split("").map((ch, i) => (i === 0 || !/[a-z]/i.test(ch) ? ch : "_")).join(" ");
    body = `<div class="meaning" style="font-size:1.4rem;font-weight:700">${esc(firstMeaning(c))}</div><div class="pos">${esc(c.m[0][0])}</div>
      <div class="hint">${esc(hint)} (${c.w.length} ký tự)</div>
      <div class="prompt">Gõ từ tiếng Anh:</div>
      <form id="tf" class="typed"><input id="ti" autocomplete="off" autocapitalize="none" spellcheck="false" /><button class="primary">OK</button></form>`;
    onAnswer = () => {
      $("#ti").focus();
      $("#tf").addEventListener("submit", (e) => {
        e.preventDefault();
        const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, " ");
        const ok = norm($("#ti").value) === norm(c.w);
        $("#ti").disabled = true; $("#tf button").disabled = true;
        finish(item, ok, null, ok ? "" : `Đáp án đúng: <span class="ans">${esc(c.w)}</span>`);
      });
    };
  } else { // flash
    body = `<div class="word">${esc(c.w)}<button class="speak" id="spk">🔊</button></div><div class="pos">${esc(c.m[0][0])}</div>
      <div id="back" style="margin-top:1rem"><button class="primary big" id="reveal">Hiện nghĩa <kbd>Space</kbd></button></div>`;
    onAnswer = () => {
      const reveal = () => {
        $("#back").innerHTML = `<div class="meaning">${allMeanings(c)}</div>${exBlock(c)}${phrasesBlock(c)}
          <p class="muted small">Bạn nhớ từ này đến mức nào?</p>
          <div class="grades">
            <button data-g="1">Quên<small>1</small></button><button data-g="2">Khó<small>2</small></button>
            <button data-g="3">Tốt<small>3</small></button><button data-g="4">Dễ<small>4</small></button></div>`;
        let done = false;
        const grade = (g) => { if (done) return; done = true; finish(item, g > 1, g, "", true); };
        $$(".grades button").forEach((b) => b.addEventListener("click", () => grade(Number(b.dataset.g))));
        setKeys((e) => { const n = Number(e.key); if (n >= 1 && n <= 4) grade(n); });
      };
      $("#reveal").addEventListener("click", reveal);
      setKeys((e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); reveal(); } });
    };
  }

  app.innerHTML = `${topBar()}<div class="card study-card">${tag}${body}<div id="fb"></div></div>`;
  bindQuit();
  $("#spk")?.addEventListener("click", () => speak(c.w));
  if (mode === "mcq_ev" || mode === "flash") speak(c.w);
  onAnswer();
}

// Xử lý kết quả một lần trả lời
function finish(item, correct, gradeOverride, msgHtml, silent) {
  const s = S.session, c = item.card;
  const ms = Date.now() - item.t0;
  const grade = gradeOverride ?? (correct ? 3 : 1);

  if (item.first) {
    s.firstTotal++; if (correct) s.firstCorrect++; else s.missed.push(c);
    api("/api/review", "POST", { word_id: c.id, grade, mode: item.mode, ms })
      .then((d) => { S.prog.set(c.id, d.progress); S.today = d.today; })
      .catch(() => { const el = $("#fb"); if (el) el.insertAdjacentHTML("beforeend", '<p class="err small">Không lưu được tiến độ (mất mạng?).</p>'); });
  }

  if (correct) { s.done++; } else {
    item.first = false; item.retry = true; item.intro = false;
    s.queue.splice(Math.min(s.queue.length, 3), 0, item);
  }
  if (silent) return setTimeout(nextItem, 150);

  const fb = $("#fb");
  fb.innerHTML = `<div class="feedback ${correct ? "good" : "bad"}">
      <b>${correct ? "✅ Chính xác!" : "❌ Chưa đúng"}</b> ${msgHtml}
      <div style="color:var(--text);margin-top:.3rem"><b>${esc(c.w)}</b> — ${allMeanings(c)}</div>
      ${c.e ? `<div class="example" style="margin-bottom:0;color:var(--text)">${exHTML(c.e[0], false)}<div class="vi">${esc(c.e[1])}</div></div>` : ""}
    </div>
    <button class="primary big" id="next" style="margin-top:.8rem">Tiếp tục <kbd>Enter</kbd></button>`;
  $("#next").addEventListener("click", nextItem);
  setKeys((e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); nextItem(); } });
  if (correct) S.timer = setTimeout(nextItem, c.e ? 2600 : 1200);
}

function viewSummary() {
  const s = S.session; S.session = null; setKeys(null);
  const acc = s.firstTotal ? Math.round((s.firstCorrect / s.firstTotal) * 100) : 0;
  const unseen = unseenCards().length;
  app.innerHTML = `
    <div class="card study-card">
      <div style="font-size:3rem">🎉</div>
      <h1 style="margin:.2rem 0">Hoàn thành!</h1>
      <div class="grid3" style="margin-top:1rem">
        <div class="tile"><b>${s.total}</b><span>Thẻ</span></div>
        <div class="tile"><b>${acc}%</b><span>Đúng ngay lần đầu</span></div>
        <div class="tile"><b>${s.missed.length}</b><span>Cần chú ý</span></div>
      </div>
      ${s.missed.length ? `<h2 style="text-align:left">Những từ bạn nhầm</h2><ul class="summary-list">${s.missed.map((c) => `<li><b>${esc(c.w)}</b> — ${esc(firstMeaning(c))}</li>`).join("")}</ul>` : ""}
      <button class="primary big" id="home" style="margin-top:1.2rem">Về trang chủ</button>
      ${unseen ? `<button class="big" id="more" style="margin-top:.6rem">+ Học thêm 10 từ mới</button>` : ""}
    </div>`;
  $("#home").addEventListener("click", () => go("#/"));
  $("#more")?.addEventListener("click", () => startSession({ extraNew: 10, onlyNew: true }));
}

// ======================= Danh sách từ =======================
function viewBrowse() {
  let filter = "all", q = "";
  app.innerHTML = `
    <h1>Từ vựng</h1>
    <input id="q" placeholder="Tìm theo từ tiếng Anh hoặc nghĩa tiếng Việt…" />
    <div class="chips" id="chips">
      ${[["all", "Tất cả"], ["new", "Chưa học"], ["learning", "Đang học"], ["mastered", "Đã thuộc"], ["hard", "Từ khó"]]
        .map(([k, l]) => `<button data-f="${k}" class="${k === "all" ? "on" : ""}">${l}</button>`).join("")}
    </div>
    <div class="card" id="list" style="padding:.3rem 1rem"></div>`;
  const norm = (s) => s.toLowerCase();
  const draw = () => {
    const list = S.cards.filter((c) => {
      const p = S.prog.get(c.id);
      if (filter === "hard" ? !isHard(p) : filter !== "all" && status(p) !== filter) return false;
      if (!q) return true;
      return norm(c.w).includes(q) || c.m.some(([, vi]) => norm(vi).includes(q));
    });
    $("#list").innerHTML = list.length ? list.map((c) => {
      const p = S.prog.get(c.id), st = status(p);
      const label = isHard(p) ? ["hard", "Khó"] : { new: ["", "Mới"], learning: ["learning", "Đang học"], mastered: ["mastered", "Đã thuộc"] }[st];
      return `<div class="item" data-id="${c.id}"><div class="head"><span class="w">${esc(c.w)}</span>
        <span class="pos">${esc(c.m[0][0])}</span><span class="vi">${esc(firstMeaning(c))}</span>
        <span class="badge ${label[0]}">${label[1]}</span></div><div class="detail" hidden></div></div>`;
    }).join("") : '<p class="muted center">Không có từ phù hợp.</p>';
  };
  draw();
  $("#q").addEventListener("input", (e) => { q = norm(e.target.value.trim()); draw(); });
  $("#chips").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    filter = b.dataset.f; $$("#chips button").forEach((x) => x.classList.toggle("on", x === b)); draw();
  });
  $("#list").addEventListener("click", (e) => {
    const it = e.target.closest(".item"); if (!it) return;
    const c = S.byId.get(Number(it.dataset.id)), d = $(".detail", it);
    if (e.target.closest("[data-say]")) { speak(c.w); return; }
    if (d.hidden) {
      const p = S.prog.get(c.id);
      d.innerHTML = `${allMeanings(c)}${exBlock(c)}${phrasesBlock(c)}
        ${p ? `<p class="muted small">Ôn lại: ${p.due <= Date.now() ? "đến hạn" : "sau " + fmtDue(p.due - Date.now())} · đúng ${p.correct} / sai ${p.wrong}</p>` : ""}
        <button class="speak" data-say="${c.id}" title="Nghe">🔊</button>`;
      d.hidden = false;
    } else d.hidden = true;
  });
}
function fmtDue(ms) {
  const m = ms / 60000;
  if (m < 60) return Math.max(1, Math.round(m)) + " phút";
  if (m < 1440) return Math.round(m / 60) + " giờ";
  return Math.round(m / 1440) + " ngày";
}

// ======================= Thống kê =======================
async function viewStats() {
  app.innerHTML = '<p class="muted center">Đang tải thống kê…</p>';
  let d;
  try { d = await api("/api/stats"); } catch (e) { app.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
  const byDay = new Map(d.daily.map((x) => [x.day, x]));
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const key = new Date(Date.now() + 7 * 3600000 - i * DAY).toISOString().slice(0, 10);
    days.push({ key, ...(byDay.get(key) || { reviews: 0 }) });
  }
  const max = Math.max(1, ...days.map((x) => x.reviews));
  const acc = d.totals.reviews ? Math.round((d.totals.correct / d.totals.reviews) * 100) : 0;
  const mastered = S.cards.filter((c) => status(S.prog.get(c.id)) === "mastered").length;
  const started = S.prog.size;

  app.innerHTML = `
    <h1>Thống kê</h1>
    <div class="grid3">
      <div class="tile"><b>🔥 ${d.streak}</b><span>Ngày liên tiếp</span></div>
      <div class="tile"><b>${d.totals.reviews}</b><span>Lượt trả lời</span></div>
      <div class="tile"><b>${acc}%</b><span>Tỷ lệ đúng</span></div>
    </div>
    <div class="grid3">
      <div class="tile"><b>${started}</b><span>Từ đã học</span></div>
      <div class="tile"><b>${mastered}</b><span>Đã thuộc</span></div>
      <div class="tile"><b>${d.totals.days}</b><span>Ngày đã học</span></div>
    </div>
    <h2>30 ngày gần đây (lượt trả lời mỗi ngày)</h2>
    <div class="card">
      <div class="chart">${days.map((x) => `<div class="${x.reviews ? "" : "zero"}" style="height:${(x.reviews / max) * 100}%" title="${x.key}: ${x.reviews}"></div>`).join("")}</div>
      <div class="chart-x"><span>${days[0].key.slice(5)}</span><span>Hôm nay</span></div>
    </div>
    <h2>Lịch sử luyện đề</h2>
    <div class="card" style="padding:.3rem 1rem">
      ${d.practice.length ? d.practice.map((x) => `<div class="item" style="cursor:default"><div class="head"><span class="w">Part ${x.part}</span>
        <span class="vi">${new Date(x.ts + 7 * 3600000).toISOString().slice(5, 16).replace("T", " ")}${x.secs ? " · " + fmtSecs(x.secs) : ""}</span>
        <span class="badge ${x.correct / x.total >= 0.8 ? "mastered" : x.correct / x.total >= 0.5 ? "learning" : "hard"}">${x.correct}/${x.total} · ${Math.round((x.correct / x.total) * 100)}%</span></div></div>`).join("")
        : '<p class="muted center">Chưa làm đề nào — thử Part 5 ở mục “Luyện đề”.</p>'}
    </div>
    <h2>Những từ hay quên nhất</h2>
    <div class="card" style="padding:.3rem 1rem">
      ${d.hardest.length ? d.hardest.map((h) => {
        const c = S.byId.get(h.word_id); if (!c) return "";
        return `<div class="item" style="cursor:default"><div class="head"><span class="w">${esc(c.w)}</span><span class="vi">${esc(firstMeaning(c))}</span>
          <span class="badge hard">quên ${h.lapses} · sai ${h.wrong}</span></div></div>`;
      }).join("") : '<p class="muted center">Chưa có dữ liệu — hãy học vài phiên nhé!</p>'}
    </div>`;
}

// ======================= Luyện đề (Part 5 / Part 6) =======================
const LETTERS = ["A", "B", "C", "D"];
const wordMap = () => (S._wm ||= new Map(S.cards.map((c) => [c.w.toLowerCase(), c])));
const fmtSecs = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

// Hai từ cùng họ (vd: accept / acceptable / acceptance): trùng tiền tố, chỉ khác hậu tố
function related(a, b) {
  let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n >= 5 && n >= Math.min(a.length, b.length) - 1;
}
function familyOf(card) {
  const w = card.w.toLowerCase();
  if (!/^[a-z]+$/.test(w)) return [];
  const myPos = new Set(card.m.map((m) => m[0]));
  return S.cards.filter((c) => c.id !== card.id && /^[a-z]+$/.test(c.w) && !c.m.some((m) => myPos.has(m[0])) && related(w, c.w.toLowerCase()));
}

function buildPart5(n, source) {
  const rank = (c) => {
    const p = S.prog.get(c.id);
    if (source === "all") return Math.random();
    if (!p) return 2 + Math.random();
    if (isHard(p)) return Math.random() * 0.5;
    if (status(p) === "learning") return 0.5 + Math.random();
    return 1.5 + Math.random();
  };
  const picked = S.cards.filter(hasCloze).map((c) => [rank(c), c]).sort((a, b) => a[0] - b[0]).slice(0, n).map((x) => x[1]);
  return shuffle(picked).map((card) => {
    const fam = shuffle(familyOf(card));
    let kind = "vocab", opts;
    if (fam.length >= 2) {
      kind = "form";
      opts = [card.w, ...fam.slice(0, 3).map((c) => c.w)];
      if (opts.length < 4) opts.push(...distractors(card, 6, (x) => x.w).filter((w) => !opts.includes(w)).slice(0, 4 - opts.length));
    } else opts = [card.w, ...distractors(card, 3, (x) => x.w)];
    const options = shuffle(opts);
    return { card, kind, options, ans: options.indexOf(card.w), chosen: null };
  });
}

function viewPractice() {
  const seen = S.prog.size;
  app.innerHTML = `
    <h1>Luyện đề kiểu TOEIC</h1>
    <p class="muted">Làm bài như đề thật: chọn đáp án, nộp bài rồi mới xem đáp án và giải thích. Từ bạn đã học mà làm sai sẽ được ôn lại sớm hơn.</p>

    <div class="card">
      <span class="tag">PART 5</span><h2 style="margin:.2rem 0">Incomplete Sentences — điền từ vào câu</h2>
      <p class="muted small">Đề thật: 30 câu, mỗi câu 4 lựa chọn, gồm câu <b>từ vựng</b> và câu <b>từ loại</b> (chọn đúng dạng của từ: accept / acceptable / acceptance…).</p>
      <label for="p5n">Số câu</label>
      <select id="p5n"><option>10</option><option selected>20</option><option>30</option></select>
      <label for="p5s">Chọn từ để ra đề</label>
      <select id="p5s">
        <option value="seen" ${seen ? "selected" : ""}>Ưu tiên từ tôi đang học / hay sai</option>
        <option value="all" ${seen ? "" : "selected"}>Ngẫu nhiên trong toàn bộ từ vựng</option>
      </select>
      <button class="primary big" id="p5go" style="margin-top:1rem">Làm Part 5</button>
    </div>

    <div class="card">
      <span class="tag">PART 6</span><h2 style="margin:.2rem 0">Text Completion — điền vào đoạn văn</h2>
      <p class="muted small">Đề thật: 16 câu = 4 đoạn (email, thông báo, memo, bài báo) × 4 chỗ trống, có cả câu <b>điền nguyên một câu</b> và nối ý bằng liên từ.</p>
      <label for="p6n">Số đoạn văn</label>
      <select id="p6n"><option value="1">1 đoạn (4 câu)</option><option value="2">2 đoạn (8 câu)</option><option value="4" selected>4 đoạn (16 câu)</option></select>
      <button class="primary big" id="p6go" style="margin-top:1rem">Làm Part 6</button>
    </div>

    <div class="card">
      <span class="tag">PART 7</span><h2 style="margin:.2rem 0">Reading Comprehension — đọc hiểu</h2>
      <p class="muted small">Đề thật: 54 câu với email, thông báo, quảng cáo, bài báo, tin nhắn… Mỗi bài ở đây có câu hỏi chi tiết, suy luận, câu <b>NOT</b> và câu <b>từ vựng trong ngữ cảnh</b> (“từ X gần nghĩa nhất với…”).</p>
      <label for="p7t">Dạng bài</label>
      <select id="p7t">
        <option value="single">Đoạn đơn (1 văn bản / bài)</option>
        <option value="double">Đoạn kép (2 văn bản liên quan, có câu hỏi đối chiếu)</option>
        <option value="mix">Trộn cả hai</option>
      </select>
      <label for="p7n">Số bài / bộ đề</label>
      <select id="p7n"><option value="1">1</option><option value="3" selected>3</option><option value="5">5</option></select>
      <button class="primary big" id="p7go" style="margin-top:1rem">Làm Part 7</button>
    </div>`;
  $("#p5go").addEventListener("click", () => startPart5(Number($("#p5n").value), $("#p5s").value));
  $("#p6go").addEventListener("click", () => startPart6(Number($("#p6n").value)));
  $("#p7go").addEventListener("click", () => startPart7(Number($("#p7n").value), $("#p7t").value));
}

// ---------- Part 5 ----------
function startPart5(n, source) {
  const qs = buildPart5(n, source);
  if (qs.length < 1) return;
  viewQ5({ qs, i: 0, t0: Date.now() });
}

function viewQ5(P) {
  clearTimeout(S.timer);
  const q = P.qs[P.i], last = P.i === P.qs.length - 1;
  app.innerHTML = `
    <div class="progress-top"><button class="link" id="quit">✕</button>
      <div class="bar"><i style="width:${((P.i + 1) / P.qs.length) * 100}%"></i></div>
      <span class="muted small">Câu ${P.i + 1}/${P.qs.length}</span></div>
    <div class="card">
      <span class="tag">PART 5 · ${q.kind === "form" ? "TỪ LOẠI" : "TỪ VỰNG"}</span>
      <div class="exam-q">${P.i + 1}. ${exHTML(q.card.e[0], true)}</div>
      <div class="opts" id="opts">${q.options.map((o, i) => `<button class="opt ${q.chosen === i ? "sel" : ""}" data-i="${i}"><kbd>${LETTERS[i]}</kbd><span>${esc(o)}</span></button>`).join("")}</div>
      <div class="row" style="margin-top:1rem;justify-content:space-between">
        <button id="prev" ${P.i === 0 ? "disabled" : ""}>← Trước</button>
        <button class="primary" id="nx">${last ? "Nộp bài" : "Tiếp →"}</button>
      </div>
    </div>`;
  $("#quit").addEventListener("click", () => { if (confirm("Thoát bài làm? Kết quả sẽ không được lưu.")) { setKeys(null); go("#/practice"); } });
  const choose = (i) => { q.chosen = i; $$(".opt").forEach((b, j) => b.classList.toggle("sel", j === i)); };
  $$(".opt").forEach((b) => b.addEventListener("click", () => choose(Number(b.dataset.i))));
  const prev = () => { if (P.i > 0) { P.i--; viewQ5(P); } };
  const next = () => {
    if (!last) { P.i++; return viewQ5(P); }
    const blank = P.qs.filter((x) => x.chosen === null).length;
    if (blank && !confirm(`Còn ${blank} câu chưa trả lời. Vẫn nộp bài?`)) return;
    finishPart5(P);
  };
  $("#prev").addEventListener("click", prev);
  $("#nx").addEventListener("click", next);
  setKeys((e) => {
    const k = e.key.toLowerCase(), idx = "1234".includes(k) && k ? Number(k) - 1 : "abcd".indexOf(k);
    if (k.length === 1 && idx >= 0 && idx < 4) choose(idx);
    else if (e.key === "Enter" || e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") prev();
  });
}

function optInfo(w) {
  const c = wordMap().get(w.toLowerCase());
  return c ? `<span class="pos">${esc(c.m[0][0])}</span> ${esc(firstMeaning(c))}` : "";
}

function finishPart5(P) {
  setKeys(null);
  const secs = Math.round((Date.now() - P.t0) / 1000);
  const correct = P.qs.filter((q) => q.chosen === q.ans).length;
  syncPractice(P.qs.map((q) => ({ card: q.card, correct: q.chosen === q.ans })), 5, secs);
  const pct = Math.round((correct / P.qs.length) * 100);
  app.innerHTML = `
    <div class="card center">
      <div style="font-size:2.6rem">${pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪"}</div>
      <h1 style="margin:.2rem 0">${correct}/${P.qs.length} câu đúng (${pct}%)</h1>
      <p class="muted">Thời gian: ${fmtSecs(secs)} · trung bình ${Math.round(secs / P.qs.length)} giây/câu (đề thật khoảng 20–25 giây/câu)</p>
      <div class="row" style="justify-content:center"><button class="primary" id="again">Làm đề khác</button><button id="home">Về trang chủ</button></div>
    </div>
    <h2>Xem lại đáp án</h2>
    ${P.qs.map((q, i) => {
      const ok = q.chosen === q.ans;
      return `<div class="card rv ${ok ? "ok" : "no"}">
        <div class="exam-q" style="font-size:1.02rem;margin-top:0">${ok ? "✅" : "❌"} ${i + 1}. ${exHTML(q.card.e[0], false)}</div>
        <div class="muted small">${esc(q.card.e[1])}</div>
        <ul class="rv-opts">${q.options.map((o, j) => `<li class="${j === q.ans ? "right" : j === q.chosen ? "wrong" : ""}"><b>${LETTERS[j]}. ${esc(o)}</b> ${optInfo(o)}${j === q.chosen && !ok ? " ← bạn chọn" : ""}</li>`).join("")}</ul>
        ${q.chosen === null ? '<div class="muted small">Bạn chưa trả lời câu này.</div>' : ""}
        ${q.kind === "form" ? '<div class="muted small">💡 Câu từ loại: xác định chỗ trống cần danh từ / động từ / tính từ / trạng từ rồi chọn đúng dạng.</div>' : ""}
      </div>`;
    }).join("")}`;
  $("#again").addEventListener("click", () => go("#/practice"));
  $("#home").addEventListener("click", () => go("#/"));
  window.scrollTo(0, 0);
}

// ---------- Part 6 ----------
async function startPart6(n) {
  app.innerHTML = '<p class="muted center">Đang tải đề…</p>';
  let data;
  try { data = S._p6 ||= await fetch("/part6.json").then((r) => r.json()); }
  catch (e) { app.innerHTML = `<div class="err">Không tải được đề: ${esc(e.message)}</div>`; return; }
  const items = shuffle(data.passages).slice(0, n).map((ps) => ({
    ...ps,
    q: ps.q.map((q) => { const idx = shuffle(q.o.map((_, i) => i)); return { options: idx.map((i) => q.o[i]), ans: idx.indexOf(q.a), why: q.why, chosen: null }; }),
  }));
  viewPart6({ items, t0: Date.now(), done: false });
}

function passageHTML(ps, pi, P) {
  return esc(ps.text).replace(/\{(\d)\}/g, (_, n) => {
    const q = ps.q[n - 1];
    let inner = `(${n}) ______`, cls = "";
    if (q.chosen !== null) inner = `(${n}) ${esc(q.options[q.chosen].length > 28 ? "…" : q.options[q.chosen])}`;
    if (P.done) { inner = `(${n}) ${esc(q.options[q.ans].length > 28 ? "…" : q.options[q.ans])}`; cls = q.chosen === q.ans ? "ok" : "no"; }
    return `<span class="pblank ${cls}" id="b${pi}_${n}">${inner}</span>`;
  }).replace(/\n/g, "<br>");
}

function viewPart6(P) {
  const total = P.items.reduce((a, ps) => a + ps.q.length, 0);
  app.innerHTML = `
    <div class="progress-top"><button class="link" id="quit">✕</button><h1 style="margin:0;font-size:1.2rem;flex:1">Part 6 — Text Completion</h1>
      <span class="muted small" id="cnt"></span></div>
    <div id="res"></div>
    ${P.items.map((ps, pi) => `
      <div class="card passage"><span class="tag">${esc(ps.kind)}</span>
        <div class="phead">${esc(ps.head).replace(/\n/g, "<br>")}</div>
        <div class="ptext" id="pt${pi}">${passageHTML(ps, pi, P)}</div>
        ${ps.q.map((q, qi) => `<div class="pq" data-p="${pi}" data-q="${qi}"><div class="pqn">Câu ${qi + 1}</div>
          <div class="opts">${q.options.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${LETTERS[i]}</kbd><span>${esc(o)}</span></button>`).join("")}</div>
          <div class="why" hidden></div></div>`).join("")}
      </div>`).join("")}
    <button class="primary big" id="submit">Nộp bài</button>`;
  const upd = () => { const a = P.items.reduce((s, ps) => s + ps.q.filter((q) => q.chosen !== null).length, 0); $("#cnt").textContent = `${a}/${total} đã chọn`; };
  upd();
  $("#quit").addEventListener("click", () => { if (confirm("Thoát bài làm? Kết quả sẽ không được lưu.")) go("#/practice"); });
  $$(".pq").forEach((blk) => {
    const pi = Number(blk.dataset.p), qi = Number(blk.dataset.q), q = P.items[pi].q[qi];
    $$(".opt", blk).forEach((b) => b.addEventListener("click", () => {
      if (P.done) return;
      q.chosen = Number(b.dataset.i);
      $$(".opt", blk).forEach((x) => x.classList.toggle("sel", x === b));
      $("#pt" + pi).innerHTML = passageHTML(P.items[pi], pi, P);
      upd();
    }));
  });
  $("#submit").addEventListener("click", () => {
    const blank = total - P.items.reduce((s, ps) => s + ps.q.filter((q) => q.chosen !== null).length, 0);
    if (blank && !confirm(`Còn ${blank} câu chưa trả lời. Vẫn nộp bài?`)) return;
    finishPart6(P, total);
  });
}

function finishPart6(P, total) {
  P.done = true;
  const secs = Math.round((Date.now() - P.t0) / 1000);
  let correct = 0; const sync = [];
  P.items.forEach((ps, pi) => {
    ps.q.forEach((q, qi) => {
      const ok = q.chosen === q.ans; if (ok) correct++;
      const blk = $(`.pq[data-p="${pi}"][data-q="${qi}"]`);
      $$(".opt", blk).forEach((b, i) => { b.classList.remove("sel"); if (i === q.ans) b.classList.add("right"); else if (i === q.chosen) b.classList.add("wrong"); });
      $(".opts", blk).classList.add("locked");
      const w = q.options[q.ans], info = wordMap().has(w.toLowerCase()) ? ` <span class="muted">(${optInfo(w)})</span>` : "";
      const why = $(".why", blk);
      why.innerHTML = `${ok ? "✅" : "❌"} Đáp án: <b>${LETTERS[q.ans]}. ${esc(w)}</b>${info}<br>${esc(q.why)}`;
      why.hidden = false;
    });
    $("#pt" + pi).innerHTML = passageHTML(ps, pi, P);
    (ps.w || []).forEach((w) => {
      const idxs = ps.q.map((q, i) => (q.options[q.ans].toLowerCase() === w.toLowerCase() ? i : -1)).filter((i) => i >= 0);
      const c = wordMap().get(w.toLowerCase());
      if (c && idxs.length) sync.push({ card: c, correct: idxs.every((i) => ps.q[i].chosen === ps.q[i].ans) });
    });
  });
  syncPractice(sync, 6, secs, { total, correct });
  const pct = Math.round((correct / total) * 100);
  $("#res").innerHTML = `<div class="card center"><div style="font-size:2.6rem">${pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪"}</div>
    <h1 style="margin:.2rem 0">${correct}/${total} câu đúng (${pct}%)</h1>
    <p class="muted">Thời gian: ${fmtSecs(secs)}. Kéo xuống xem đáp án và giải thích từng câu.</p>
    <div class="row" style="justify-content:center"><button class="primary" id="again">Làm đề khác</button><button id="home">Về trang chủ</button></div></div>`;
  $("#again").addEventListener("click", () => go("#/practice"));
  $("#home").addEventListener("click", () => go("#/"));
  $("#submit").remove();
  window.scrollTo(0, 0);
}

// ---------- Part 7 ----------
async function startPart7(n, type = "mix") {
  app.innerHTML = '<p class="muted center">Đang tải đề…</p>';
  let data;
  try { data = S._p7 ||= await fetch("/part7.json").then((r) => r.json()); }
  catch (e) { app.innerHTML = `<div class="err">Không tải được đề: ${esc(e.message)}</div>`; return; }
  const pool = data.passages.filter((ps) => (type === "mix" ? true : type === "double" ? !!ps.docs : !ps.docs));
  const items = shuffle(pool).slice(0, n).map((ps) => ({
    ...ps,
    q: ps.q.map((q) => { const idx = shuffle(q.o.map((_, i) => i)); return { t: q.t, w: q.w, options: idx.map((i) => q.o[i]), ans: idx.indexOf(q.a), why: q.why, chosen: null }; }),
  }));
  viewPart7({ items, t0: Date.now() });
}

function viewPart7(P) {
  const total = P.items.reduce((a, ps) => a + ps.q.length, 0);
  app.innerHTML = `
    <div class="progress-top"><button class="link" id="quit">✕</button><h1 style="margin:0;font-size:1.2rem;flex:1">Part 7 — Reading</h1>
      <span class="muted small" id="cnt"></span></div>
    <div id="res"></div>
    ${P.items.map((ps, pi) => `
      <div class="card passage"><span class="tag">${ps.docs ? "ĐOẠN KÉP · " + ps.docs.length + " văn bản" : esc(ps.kind)}</span>
        ${(ps.docs || [ps]).map((d, di) => `<div class="doc">${ps.docs ? `<div class="doc-n">Văn bản ${di + 1} — ${esc(d.kind)}</div>` : ""}
          <div class="phead">${esc(d.head).replace(/\n/g, "<br>")}</div>
          <div class="ptext" style="margin-bottom:.4rem">${esc(d.text).replace(/\n/g, "<br>")}</div></div>`).join("")}
        ${ps.q.map((q, qi) => `<div class="pq" data-p="${pi}" data-q="${qi}"><div class="pqn">Câu ${qi + 1}</div>
          <div style="font-weight:600;margin:.2rem 0 .4rem">${esc(q.t)}</div>
          <div class="opts">${q.options.map((o, i) => `<button class="opt" data-i="${i}"><kbd>${LETTERS[i]}</kbd><span>${esc(o)}</span></button>`).join("")}</div>
          <div class="why" hidden></div></div>`).join("")}
        <div class="why" id="sum${pi}" hidden></div>
      </div>`).join("")}
    <button class="primary big" id="submit">Nộp bài</button>`;
  const answered = () => P.items.reduce((s, ps) => s + ps.q.filter((q) => q.chosen !== null).length, 0);
  const upd = () => { $("#cnt").textContent = `${answered()}/${total} đã chọn`; };
  upd();
  $("#quit").addEventListener("click", () => { if (confirm("Thoát bài làm? Kết quả sẽ không được lưu.")) go("#/practice"); });
  $$(".pq").forEach((blk) => {
    const q = P.items[Number(blk.dataset.p)].q[Number(blk.dataset.q)];
    $$(".opt", blk).forEach((b) => b.addEventListener("click", () => {
      if (P.done) return;
      q.chosen = Number(b.dataset.i);
      $$(".opt", blk).forEach((x) => x.classList.toggle("sel", x === b));
      upd();
    }));
  });
  $("#submit").addEventListener("click", () => {
    const blank = total - answered();
    if (blank && !confirm(`Còn ${blank} câu chưa trả lời. Vẫn nộp bài?`)) return;
    finishPart7(P, total);
  });
}

function finishPart7(P, total) {
  P.done = true;
  const secs = Math.round((Date.now() - P.t0) / 1000);
  let correct = 0; const sync = [];
  P.items.forEach((ps, pi) => {
    ps.q.forEach((q, qi) => {
      const ok = q.chosen === q.ans; if (ok) correct++;
      const blk = $(`.pq[data-p="${pi}"][data-q="${qi}"]`);
      $$(".opt", blk).forEach((b, i) => { b.classList.remove("sel"); if (i === q.ans) b.classList.add("right"); else if (i === q.chosen) b.classList.add("wrong"); });
      $(".opts", blk).classList.add("locked");
      const why = $(".why", blk);
      why.innerHTML = `${ok ? "✅" : "❌"} Đáp án: <b>${LETTERS[q.ans]}. ${esc(q.options[q.ans])}</b><br>${esc(q.why)}`;
      why.hidden = false;
      const c = q.w && wordMap().get(q.w.toLowerCase());
      if (c) sync.push({ card: c, correct: ok });
    });
    const sum = $("#sum" + pi); sum.innerHTML = `📝 <b>Tóm tắt:</b> ${esc(ps.sum || "")}`; sum.hidden = !ps.sum;
  });
  syncPractice(sync, 7, secs, { total, correct });
  const pct = Math.round((correct / total) * 100);
  $("#res").innerHTML = `<div class="card center"><div style="font-size:2.6rem">${pct >= 80 ? "🏆" : pct >= 50 ? "👍" : "💪"}</div>
    <h1 style="margin:.2rem 0">${correct}/${total} câu đúng (${pct}%)</h1>
    <p class="muted">Thời gian: ${fmtSecs(secs)}. Kéo xuống xem đáp án, giải thích và tóm tắt từng bài.</p>
    <div class="row" style="justify-content:center"><button class="primary" id="again">Làm đề khác</button><button id="home">Về trang chủ</button></div></div>`;
  $("#again").addEventListener("click", () => go("#/practice"));
  $("#home").addEventListener("click", () => go("#/"));
  $("#submit").remove();
  window.scrollTo(0, 0);
}

// Gửi kết quả: từ đã học mà sai -> quên (ôn sớm), đúng -> tính là nhớ; từ chưa học thì không tạo tiến độ
function syncPractice(items, part, secs, summary) {
  const total = summary ? summary.total : items.length;
  const correct = summary ? summary.correct : items.filter((x) => x.correct).length;
  items.forEach((it) => {
    if (!it.card || !S.prog.has(it.card.id)) return;
    api("/api/review", "POST", { word_id: it.card.id, grade: it.correct ? 3 : 1, mode: "part" + part, ms: null })
      .then((d) => { S.prog.set(it.card.id, d.progress); S.today = d.today; }).catch(() => {});
  });
  api("/api/practice", "POST", { part, total, correct, secs }).catch(() => {});
}

// ======================= Khởi động =======================
(async function boot() {
  try {
    const [v, me] = await Promise.all([
      fetch("/vocab.json").then((r) => r.json()),
      api("/api/me").catch(() => null),
    ]);
    S.cards = v.cards; S.byId = new Map(v.cards.map((c) => [c.id, c]));
    if (me) { S.user = me.user; await loadProgress(); }
  } catch (e) {
    app.innerHTML = `<div class="err">Không tải được dữ liệu: ${esc(e.message)}</div>`; return;
  }
  route();
})();
