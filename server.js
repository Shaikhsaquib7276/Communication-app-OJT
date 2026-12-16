import express from "express";
import { createServer } from "node:http";
import { MongoClient } from "mongodb";
import { Server } from "socket.io";
import {
  randomBytes,
  createHash,
  scrypt,
  timingSafeEqual,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { promisify } from "node:util";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (existsSync(".env")) process.loadEnvFile();
const env = process.env,
  prod = env.NODE_ENV === "production";
const port = Number(env.PORT || 3000);
const origin = (env.PUBLIC_ORIGIN || "http://localhost:" + port).replace(
  /\/$/,
  "",
);
if (prod && (!origin.startsWith("https://") || !env.DATA_KEY))
  throw Error("Set HTTPS PUBLIC_ORIGIN and DATA_KEY");
const token = (n = 16) => randomBytes(n).toString("hex");
const hash = (s) => createHash("sha256").update(s).digest("hex");
if (!env.DATA_KEY && !existsSync(".huddle-key"))
  writeFileSync(".huddle-key", token(32), { mode: 0o600, flag: "wx" });
const keyHex = env.DATA_KEY || readFileSync(".huddle-key", "utf8").trim();
if (!/^[0-9a-f]{64}$/i.test(keyHex))
  throw Error("Expected 64 hex digits in DATA_KEY");
const key = Buffer.from(keyHex, "hex");
function seal(bytes, context) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(bytes), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function open(bytes, context) {
  const c = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  c.setAAD(Buffer.from(context));
  c.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([c.update(bytes.subarray(28)), c.final()]);
}
const client = new MongoClient(
  env.MONGODB_URI || "mongodb://127.0.0.1:27017/huddle",
  { promoteBuffers: true, serverSelectionTimeoutMS: 6000 },
);
try {
  await client.connect();
} catch {
  console.error(
    "MongoDB unavailable. Start MongoDB or check MONGODB_URI and network access.",
  );
  process.exit(1);
}
const db = client.db();
const [users, sessions, rooms, events] = [
  "users",
  "sessions",
  "rooms",
  "events",
].map((n) => db.collection(n));
await Promise.all([
  users.createIndex({ email: 1 }, { unique: true }),
  sessions.createIndex({ expires: 1 }, { expireAfterSeconds: 0 }),
  rooms.createIndex({ members: 1 }),
  events.createIndex({ room: 1, kind: 1, at: -1 }),
]);
const marker = await db
  .collection("settings")
  .findOneAndUpdate(
    { _id: "key" },
    { $setOnInsert: { digest: hash(key) } },
    { upsert: true, returnDocument: "after" },
  );
if (marker.digest !== hash(key))
  throw Error(
    "Wrong encryption key for this database. Restore your original key.",
  );
const app = express(),
  server = createServer(app);
const validOrigin = (req) =>
  req.headers.origin === origin ||
  (!prod && req.headers.origin === "http://127.0.0.1:" + port);
const io = new Server(server, {
  allowRequest: (req, done) => done(null, validOrigin(req)),
  transports: ["websocket"],
  maxHttpBufferSize: 96000,
});
const buckets = new Map();
function limited(k, max, ms = 60000) {
  let b = buckets.get(k);
  if (!b || b.until < Date.now()) {
    b = { until: Date.now() + ms, n: 0 };
    buckets.set(k, b);
  }
  return ++b.n > max;
}
setInterval(() => {
  for (const [k, b] of buckets) if (b.until < Date.now()) buckets.delete(k);
}, 60000).unref();
function check(ok, message = "Invalid request", status = 400) {
  if (!ok) throw Object.assign(Error(message), { publicStatus: status });
}
function str(v, max, min = 1) {
  check(typeof v === "string" && v.trim().length >= min && v.length <= max);
  return v.trim();
}
function sid(req) {
  return hash(
    req.headers.cookie?.match(/(?:^|; *)huddle=([a-f0-9]{64})(?:;|$)/)?.[1] ||
      "",
  );
}
const session = (req) =>
  sessions.findOne({ _id: sid(req), expires: { $gt: new Date() } });
const cookie = {
  httpOnly: true,
  sameSite: "lax",
  secure: prod || origin.startsWith("https:"),
  path: "/",
};
const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 67108864,
  });
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; connect-src 'self' " +
      origin.replace(/^http/, "ws") +
      "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  });
  if (req.method !== "GET" && req.method !== "HEAD")
    check(validOrigin(req), "Open the app at " + origin, 403);
  next();
});
app.use(express.static(fileURLToPath(new URL("./public/", import.meta.url))));
app.use("/api", express.json({ limit: "10kb" }), (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.post(["/api/register", "/api/login"], async (req, res) => {
  check(!limited(req.ip, 30), "Too many attempts. Wait a minute.", 429);
  const email = str(req.body?.email, 254).toLowerCase(),
    password = req.body?.password;
  check(
    /^\S+@\S+\.\S+$/.test(email) &&
      typeof password === "string" &&
      password.length >= 10 &&
      password.length <= 128,
    "Enter a valid email and a 10–128 character password.",
  );
  let user = await users.findOne({ email });
  const salt = user?.salt || token(),
    digest = await derive(password, salt);
  if (req.path === "/api/register") {
    check(!user, "Email already registered.", 409);
    user = { _id: token(), name: str(req.body.name, 40), email, salt, digest };
    await users.insertOne(user);
  } else
    check(
      user && timingSafeEqual(user.digest, digest),
      "Incorrect email or password.",
      401,
    );
  const raw = token(32),
    maxAge = 7 * 86400000;
  await sessions.insertOne({
    _id: hash(raw),
    user: { id: user._id, name: user.name },
    expires: new Date(Date.now() + maxAge),
  });
  res.cookie("huddle", raw, { ...cookie, maxAge }).json({ ok: true });
});
app.use("/api", async (req, res, next) => {
  req.session = await session(req);
  check(req.session, "Please sign in again.", 401);
  req.user = req.session.user;
  check(!limited("user" + req.user.id, 180), "Slow down and try again.", 429);
  next();
});
app.post("/api/logout", async (req, res) => {
  await sessions.deleteOne({ _id: req.session._id });
  io.in("session:" + req.session._id).disconnectSockets(true);
  res.clearCookie("huddle", cookie).json({ ok: true });
});
const summary = (r) => ({ code: r._id, title: r.title, host: r.host });
app.get("/api/me", async (req, res) => {
  const list = await rooms
    .find({ members: req.user.id })
    .sort({ updated: -1 })
    .limit(12)
    .toArray();
  res.json({ user: req.user, rooms: list.map(summary) });
});
app.post("/api/rooms", async (req, res) => {
  const r = {
    _id: token(12),
    host: req.user.id,
    title: str(req.body?.title, 60),
    members: [req.user.id],
    updated: new Date(),
  };
  await rooms.insertOne(r);
  res.json(summary(r));
});
app.post("/api/join", async (req, res) => {
  const code = str(req.body?.code, 24, 24);
  const r = await rooms.findOneAndUpdate(
    { _id: code },
    { $addToSet: { members: req.user.id }, $set: { updated: new Date() } },
    { returnDocument: "after" },
  );
  check(r, "Meeting code not found.", 404);
  res.json(summary(r));
});
async function member(code, id) {
  check(typeof code === "string" && /^[a-f0-9]{24}$/.test(code));
  const r = await rooms.findOne({ _id: code, members: id });
  check(r, "Room access denied.", 403);
  return r;
}
function record(room, user, kind, data) {
  const id = token(),
    at = Date.now();
  return {
    _id: id,
    room,
    author: user.id,
    kind,
    at,
    body: seal(JSON.stringify({ ...data, name: user.name }), room + id + kind),
  };
}
function unpack(e) {
  return {
    ...JSON.parse(open(e.body, e.room + e._id + e.kind)),
    id: e._id,
    author: e.author,
    at: e.at,
    kind: e.kind,
  };
}
async function publish(e) {
  await events.insertOne(e);
  io.to(e.room).emit("event", unpack(e));
}
app.post(
  "/api/files/:code",
  async (req, res, next) => {
    await member(req.params.code, req.user.id);
    check(
      !limited("file" + req.user.id, 10),
      "Upload limit reached. Wait a minute.",
      429,
    );
    next();
  },
  express.raw({ limit: "5mb", type: "application/octet-stream" }),
  async (req, res) => {
    const room = req.params.code;
    check(
      Buffer.isBuffer(req.body) && req.body.length,
      "Choose a non-empty file.",
    );
    const filename = str(req.query.name, 160).replace(/[\\/\x00-\x1f"]/g, "_");
    const e = record(room, req.user, "file", {
      filename,
      size: req.body.length,
    });
    e.bytes = seal(req.body, room + e._id + "bytes");
    await publish(e);
    res.json({ ok: true });
  },
);
app.get("/api/files/:code/:id", async (req, res) => {
  const room = req.params.code;
  await member(room, req.user.id);
  const e = await events.findOne({ _id: req.params.id, room, kind: "file" });
  check(e, "File missing.", 404);
  res
    .attachment(unpack(e).filename)
    .type("application/octet-stream")
    .send(open(e.bytes, room + e._id + "bytes"));
});
app.use((err, req, res, next) => {
  const status = err.publicStatus || err.status || 500;
  if (status === 500) console.error(err.name, err.code);
  res
    .status(status)
    .json({
      error: err.publicStatus
        ? err.message
        : status === 413
          ? "File or request too large."
          : "Request failed. Please try again.",
    });
});
const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];
if (env.TURN_URL)
  iceServers.push({
    urls: env.TURN_URL,
    username: env.TURN_USERNAME,
    credential: env.TURN_PASSWORD,
  });
const peers = (room) =>
  [...(io.sockets.adapter.rooms.get(room) || [])]
    .map((id) => io.sockets.sockets.get(id)?.data.peer)
    .filter(Boolean);
io.use(async (s, next) => {
  try {
    const login = await session(s.request);
    check(login, "Sign in to join.", 401);
    const room = await member(s.handshake.auth.code, login.user.id);
    s.data = {
      room: room._id,
      login,
      host: room.host,
      peer: {
        id: s.id,
        uid: login.user.id,
        name: login.user.name,
        mic: false,
        cam: false,
        hand: false,
        sharing: false,
      },
    };
    next();
  } catch (e) {
    next(Error(e.publicStatus ? e.message : "Could not join room."));
  }
});
io.on("connection", (s) => {
  const { room, login, peer, host } = s.data,
    user = login.user;
  const reject = (message) => {
    s.emit("denied", message);
    s.disconnect(true);
  };
  if (peers(room).length >= 4)
    return reject("Room is full. Maximum four participants.");
  if (peers(room).some((p) => p.uid === user.id))
    return reject("This account is already in the room.");
  s.join(room);
  s.join("session:" + login._id);
  const timer = setTimeout(
    () => s.disconnect(true),
    Math.max(1, login.expires - Date.now()),
  );
  const roster = () => io.to(room).emit("roster", peers(room));
  s.on("disconnect", () => {
    clearTimeout(timer);
    roster();
  });
  function listen(name, fn) {
    s.on(name, async (data) => {
      try {
        check(!limited(s.id, 150, 1000), "Too many events.");
        await fn(data);
      } catch (e) {
        s.emit(
          "notice",
          e.publicStatus ? e.message : "Could not complete action.",
        );
      }
    });
  }
  listen("signal", ({ to, description, candidate }) => {
    const target = io.sockets.sockets.get(to);
    check(
      target && target !== s && target.data.room === room,
      "Participant left.",
    );
    if (description) {
      check(
        ["offer", "answer"].includes(description.type) &&
          typeof description.sdp === "string",
      );
      target.emit("signal", { from: s.id, description });
    } else if (candidate && typeof candidate.candidate === "string")
      target.emit("signal", { from: s.id, candidate });
  });
  listen("state", (data) => {
    for (const k of ["mic", "cam", "hand", "sharing"])
      peer[k] = data[k] === true;
    roster();
  });
  listen("chat", (text) => {
    check(!limited("chat" + user.id, 60), "Too many messages.");
    return publish(record(room, user, "chat", { text: str(text, 1500) }));
  });
  listen("stroke", ({ points, color }) => {
    check(
      Array.isArray(points) &&
        points.length > 0 &&
        points.length <= 1500 &&
        points.every(
          (p) =>
            Array.isArray(p) &&
            p.length === 2 &&
            p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
        ),
    );
    check(["#263344", "#245de5", "#e23c55"].includes(color));
    check(!limited("stroke" + user.id, 240), "Drawing too quickly.");
    return publish(record(room, user, "stroke", { points, color }));
  });
  listen("undo", async () => {
    const e = await events.findOneAndDelete(
      { room, author: user.id, kind: "stroke" },
      { sort: { at: -1 } },
    );
    if (e) io.to(room).emit("undo", e._id);
  });
  listen("clear", async () => {
    check(user.id === host, "Only the host can clear the board.");
    const until = Date.now();
    await events.deleteMany({ room, kind: "stroke", at: { $lte: until } });
    io.to(room).emit("clear", until);
  });
  s.emit("config", { iceServers });
  roster();
  async function history(kind, limit) {
    const docs = await events
      .find({ room, kind }, { projection: { bytes: 0 } })
      .sort({ at: -1 })
      .limit(limit)
      .toArray();
    if (s.connected) s.emit("history", docs.reverse().map(unpack));
  }
  Promise.all([
    history("chat", 100),
    history("file", 100),
    history("stroke", 300),
  ]).catch(() => s.emit("notice", "Unable to restore room history."));
});
server.listen(port, env.HOST || (prod ? "0.0.0.0" : "127.0.0.1"), () =>
  console.log("Huddle ready at " + origin),
);
