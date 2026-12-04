import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { hashPassword, verifyPassword, newToken, sha256hex } from "./auth.js";
import { schedule } from "./srs.js";

const app = new Hono();

const DAY = 86400000;
const TZ_OFFSET = 7 * 3600000; // ngày học tính theo giờ Việt Nam (UTC+7)
const SESSION_DAYS = 30;
const COOKIE = "tm_session";
const dayKey = (ts) => new Date(ts + TZ_OFFSET).toISOString().slice(0, 10);

// Chống CSRF: mọi request ghi dữ liệu phải là JSON (form cross-site không gửi được kiểu này)
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && !(c.req.header("content-type") || "").includes("application/json")) {
    return c.json({ error: "Content-Type phải là application/json" }, 415);
  }
  await next();
});

async function startSession(c, userId) {
  const token = newToken();
  const expires = Date.now() + SESSION_DAYS * DAY;
  await c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256hex(token), userId, expires)
    .run();
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

const publicUser = (u) => ({ id: u.id, username: u.username, new_per_day: u.new_per_day });

// ---------- Auth ----------
app.post("/api/auth/register", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username))
    return c.json({ error: "Tên đăng nhập 3-30 ký tự: chữ, số, _ . -" }, 400);
  if (password.length < 8 || password.length > 200)
    return c.json({ error: "Mật khẩu phải từ 8 ký tự trở lên" }, 400);

  const { hash, salt } = await hashPassword(password);
  try {
    const r = await c.env.DB.prepare(
      "INSERT INTO users (username, pass_hash, salt, created_at) VALUES (?, ?, ?, ?)"
    ).bind(username, hash, salt, Date.now()).run();
    const userId = r.meta.last_row_id;
    await startSession(c, userId);
    return c.json({ user: { id: userId, username, new_per_day: 15 } });
  } catch (e) {
    if (String(e).includes("UNIQUE")) return c.json({ error: "Tên đăng nhập đã tồn tại" }, 409);
    throw e;
  }
});

app.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const username = String(body.username || "").trim();
  const password = String(body.password || "");
  const u = await c.env.DB.prepare("SELECT * FROM users WHERE username = ?").bind(username).first();
  if (!u || !(await verifyPassword(password, u.pass_hash, u.salt)))
    return c.json({ error: "Sai tên đăng nhập hoặc mật khẩu" }, 401);
  await startSession(c, u.id);
  return c.json({ user: publicUser(u) });
});

app.post("/api/auth/logout", async (c) => {
  const token = getCookie(c, COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256hex(token)).run();
  }
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// ---------- Các route cần đăng nhập ----------
const requireUser = async (c, next) => {
  const token = getCookie(c, COOKIE);
  if (!token) return c.json({ error: "Chưa đăng nhập" }, 401);
  const u = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.new_per_day FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(await sha256hex(token), Date.now()).first();
  if (!u) return c.json({ error: "Phiên đăng nhập đã hết hạn" }, 401);
  c.set("user", u);
  await next();
};

app.get("/api/me", requireUser, (c) => c.json({ user: c.get("user") }));

async function todayStats(db, userId, now) {
  const row = await db.prepare("SELECT reviews, correct, new_count FROM daily WHERE user_id = ? AND day = ?")
    .bind(userId, dayKey(now)).first();
  return { day: dayKey(now), reviews: row?.reviews || 0, correct: row?.correct || 0, new_count: row?.new_count || 0 };
}

app.get("/api/progress", requireUser, async (c) => {
  const u = c.get("user");
  const now = Date.now();
  const { results } = await c.env.DB.prepare(
    "SELECT word_id, ease, interval, reps, lapses, due, last_review, correct, wrong FROM progress WHERE user_id = ?"
  ).bind(u.id).all();
  return c.json({ progress: results, today: await todayStats(c.env.DB, u.id, now), new_per_day: u.new_per_day, now });
});

app.post("/api/review", requireUser, async (c) => {
  const u = c.get("user");
  const b = await c.req.json().catch(() => ({}));
  const wordId = Number(b.word_id);
  const grade = Number(b.grade);
  if (!Number.isInteger(wordId) || wordId < 1 || wordId > 100000) return c.json({ error: "word_id không hợp lệ" }, 400);
  if (![1, 2, 3, 4].includes(grade)) return c.json({ error: "grade không hợp lệ" }, 400);
  const correct = grade > 1 ? 1 : 0;
  const mode = String(b.mode || "").slice(0, 12);
  const ms = Number.isFinite(Number(b.ms)) ? Math.max(0, Math.min(600000, Math.round(Number(b.ms)))) : null;

  const now = Date.now();
  const prev = await c.env.DB.prepare("SELECT * FROM progress WHERE user_id = ? AND word_id = ?").bind(u.id, wordId).first();
  const next = schedule(prev, grade, now);
  const day = dayKey(now);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO progress (user_id, word_id, ease, interval, reps, lapses, due, last_review, correct, wrong, first_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, word_id) DO UPDATE SET
         ease = excluded.ease, interval = excluded.interval, reps = excluded.reps, lapses = excluded.lapses,
         due = excluded.due, last_review = excluded.last_review,
         correct = progress.correct + excluded.correct, wrong = progress.wrong + excluded.wrong`
    ).bind(u.id, wordId, next.ease, next.interval, next.reps, next.lapses, next.due, now, correct, 1 - correct, now),
    c.env.DB.prepare("INSERT INTO review_log (user_id, word_id, ts, grade, correct, mode, ms) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(u.id, wordId, now, grade, correct, mode, ms),
    c.env.DB.prepare(
      `INSERT INTO daily (user_id, day, reviews, correct, new_count) VALUES (?, ?, 1, ?, ?)
       ON CONFLICT(user_id, day) DO UPDATE SET
         reviews = reviews + 1, correct = correct + excluded.correct, new_count = new_count + excluded.new_count`
    ).bind(u.id, day, correct, prev ? 0 : 1),
  ]);

  const row = await c.env.DB.prepare(
    "SELECT word_id, ease, interval, reps, lapses, due, last_review, correct, wrong FROM progress WHERE user_id = ? AND word_id = ?"
  ).bind(u.id, wordId).first();
  return c.json({ progress: row, today: await todayStats(c.env.DB, u.id, now) });
});

app.get("/api/stats", requireUser, async (c) => {
  const u = c.get("user");
  const now = Date.now();
  const since = dayKey(now - 59 * DAY);
  const [daily, hard, totals, practice] = await Promise.all([
    c.env.DB.prepare("SELECT day, reviews, correct, new_count FROM daily WHERE user_id = ? AND day >= ? ORDER BY day")
      .bind(u.id, since).all(),
    c.env.DB.prepare(
      `SELECT word_id, wrong, correct, lapses FROM progress
       WHERE user_id = ? AND wrong > 0 ORDER BY lapses DESC, wrong DESC, correct ASC LIMIT 20`
    ).bind(u.id).all(),
    c.env.DB.prepare(
      "SELECT COALESCE(SUM(reviews),0) AS reviews, COALESCE(SUM(correct),0) AS correct, COUNT(*) AS days FROM daily WHERE user_id = ?"
    ).bind(u.id).first(),
    c.env.DB.prepare("SELECT ts, part, total, correct, secs FROM practice_sets WHERE user_id = ? ORDER BY ts DESC LIMIT 10")
      .bind(u.id).all(),
  ]);

  // Chuỗi ngày học liên tiếp (tính cả khi hôm nay chưa học thì vẫn giữ chuỗi từ hôm qua)
  const active = new Set(daily.results.filter((d) => d.reviews > 0).map((d) => d.day));
  let streak = 0;
  let t = now;
  if (!active.has(dayKey(t))) t -= DAY;
  while (active.has(dayKey(t))) { streak++; t -= DAY; }

  return c.json({ daily: daily.results, hardest: hard.results, totals, streak, practice: practice.results });
});

app.post("/api/practice", requireUser, async (c) => {
  const u = c.get("user");
  const b = await c.req.json().catch(() => ({}));
  const part = Number(b.part), total = Number(b.total), correct = Number(b.correct);
  const secs = Number.isFinite(Number(b.secs)) ? Math.max(0, Math.min(86400, Math.round(Number(b.secs)))) : null;
  if (![5, 6, 7].includes(part) || !Number.isInteger(total) || total < 1 || total > 100 || !Number.isInteger(correct) || correct < 0 || correct > total)
    return c.json({ error: "Dữ liệu không hợp lệ" }, 400);
  await c.env.DB.prepare("INSERT INTO practice_sets (user_id, ts, part, total, correct, secs) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(u.id, Date.now(), part, total, correct, secs).run();
  return c.json({ ok: true });
});

app.put("/api/settings", requireUser, async (c) => {
  const u = c.get("user");
  const b = await c.req.json().catch(() => ({}));
  const n = Number(b.new_per_day);
  if (!Number.isInteger(n) || n < 1 || n > 100) return c.json({ error: "Số từ mới mỗi ngày: 1-100" }, 400);
  await c.env.DB.prepare("UPDATE users SET new_per_day = ? WHERE id = ?").bind(n, u.id).run();
  return c.json({ new_per_day: n });
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Lỗi máy chủ" }, 500);
});

// Mọi đường dẫn không phải /api/* do static assets trong ./public phục vụ.
export default app;
