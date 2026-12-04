import { getStore } from "@netlify/blobs";

const FIN = 25;
const clean = (s, n) => String(s || "").replace(/[\/\\]/g, "").trim().slice(0, n);
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

async function listPlayers(store, room) {
  const { blobs } = await store.list({ prefix: room + "/" });
  const all = await Promise.all(blobs.map((b) => store.get(b.key, { type: "json" })));
  const cutoff = Date.now() - 90000;
  return all
    .filter((p) => p && p.seen > cutoff)
    .map(({ name, emoji, pos, fin }) => ({ name, emoji, pos, fin }));
}

export default async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let b;
  try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }

  const room = clean(b.room, 20).toLowerCase();
  const name = clean(b.name, 16);
  if (!room) return json({ error: "room" }, 400);

  const store = getStore("races");

  if (b.action === "reset") {
    const { blobs } = await store.list({ prefix: room + "/" });
    await Promise.all(blobs.map((x) => store.delete(x.key)));
    return json({ players: [] });
  }

  if (!name) return json({ error: "name" }, 400);
  const key = `${room}/${name}`;
  const emoji = [...String(b.emoji || "🐢")].slice(0, 2).join("");
  const now = Date.now();

  let p = (await store.get(key, { type: "json" })) || { name, emoji, pos: 0, fin: 0 };
  p.emoji = emoji;
  p.seen = now;

  if (b.action === "move" && [1, 2, 5].includes(b.gain)) {
    const players = await listPlayers(store, room);
    const raceOver = players.some((x) => x.fin);
    if (!raceOver && p.pos < FIN) {
      p.pos = Math.min(FIN, p.pos + b.gain);
      if (p.pos >= FIN) p.fin = now;
    }
  }

  await store.setJSON(key, p);
  return json({ players: await listPlayers(store, room) });
};

export const config = { path: "/api/race" };
