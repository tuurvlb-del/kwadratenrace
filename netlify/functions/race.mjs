import { getStore } from "@netlify/blobs";

const DEF = { fin: 25, pts: [1, 2, 5], penalty: 3, duration: 10, startAt: 0, endAt: 0, kicked: [] };
const clean = (s, n) => String(s || "").replace(/[\/\\]/g, "").trim().slice(0, n);
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const num = (v, lo, hi, d) => {
  v = Math.round(Number(v));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
};

async function listPlayers(store, pres, room) {
  const { blobs } = await store.list({ prefix: room + "/" });
  const all = await Promise.all(
    blobs.map(async (b) => {
      const [p, a] = await Promise.all([store.get(b.key, { type: "json" }), pres.get(b.key, { type: "json" })]);
      return p && { ...p, seen: a?.s || 0 };
    })
  );
  const cutoff = Date.now() - 90000;
  return all
    .filter((p) => p && p.seen > cutoff)
    .map(({ name, emoji, pos, fin, t }) => ({ name, emoji, pos, fin, t: t || 0 }));
}

const phase = (c, players, now) =>
  !c.startAt ? "lobby"
  : now < c.startAt ? "countdown"
  : players.some((p) => p.fin) || now >= c.endAt ? "ended"
  : "running";

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const room = clean(b.room, 20).toLowerCase();
  if (!room) return json({ error: "room" }, 400);

  const store = getStore({ name: "races", consistency: "strong" });
  const pres = getStore({ name: "presence", consistency: "strong" });
  const cs = getStore({ name: "cfg", consistency: "strong" });
  const now = Date.now();
  const c = { ...DEF, ...((await cs.get(room, { type: "json" })) || {}) };
  const save = () => cs.setJSON(room, c);
  const out = async () => {
    const players = await listPlayers(store, pres, room);
    const { kicked, ...cfg } = c;
    return json({ players, cfg, now, phase: phase(c, players, now) });
  };

  // ---- acties van de leerkracht (beveiligd met TEACHER_CODE) ----
  if (["auth", "cfg", "start", "stop", "reset", "kick"].includes(b.action)) {
    const code = process.env.TEACHER_CODE;
    if (!code) return json({ error: "nocode" }, 403);
    if (b.code !== code) return json({ error: "badcode" }, 403);

    if (b.action === "cfg") {
      if (c.startAt) return json({ error: "notlobby" }, 409);
      c.fin = num(b.fin, 5, 100, 25);
      c.pts = [0, 1, 2].map((i) => num(b.pts?.[i], 1, 50, DEF.pts[i]));
      c.penalty = num(b.penalty, 0, 30, 3);
      c.duration = num(b.duration, 0, 120, 10);
      await save();
    } else if (b.action === "start") {
      if (!c.startAt) {
        c.startAt = now + 4000; // 3-2-1-GO
        c.endAt = c.duration ? c.startAt + c.duration * 60000 : 8e15;
        await save();
      }
    } else if (b.action === "stop") {
      if (c.startAt) { c.endAt = Math.min(c.endAt, now); await save(); }
    } else if (b.action === "reset") {
      const { blobs } = await store.list({ prefix: room + "/" });
      await Promise.all(blobs.flatMap((x) => [store.delete(x.key), pres.delete(x.key)]));
      c.startAt = 0; c.endAt = 0; c.kicked = [];
      await save();
    } else if (b.action === "kick") {
      const t = clean(b.target, 16);
      await store.delete(`${room}/${t}`);
      await pres.delete(`${room}/${t}`);
      c.kicked = [...c.kicked, t];
      await save();
    }
    return out();
  }

  if (b.action === "state") return out();

  // ---- acties van de leerlingen ----
  const name = clean(b.name, 16);
  if (!name) return json({ error: "name" }, 400);
  if (c.kicked.includes(name)) return json({ error: "kicked" }, 403);

  const key = `${room}/${name}`;
  const emoji = [...String(b.emoji || "🐢")].slice(0, 2).join("");
  let p = await store.get(key, { type: "json" });
  let dirty = false;
  if (!p) { p = { name, emoji, pos: 0, fin: 0, t: 0 }; dirty = true; }
  if (p.emoji !== emoji) { p.emoji = emoji; dirty = true; }

  if (b.action === "move" && [1, 2, 3].includes(b.level) && p.pos < c.fin) {
    const players = await listPlayers(store, pres, room);
    if (phase(c, players, now) === "running") {
      p.pos = Math.min(c.fin, p.pos + c.pts[b.level - 1]);
      p.t = now;
      if (p.pos >= c.fin) p.fin = now;
      dirty = true;
    }
  }

  if (dirty) await store.setJSON(key, p);
  await pres.setJSON(key, { s: now });
  return out();
};

export const config = { path: "/api/race" };
