import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { io } from "socket.io-client";

test(
  "accounts, room isolation, encrypted content, history and logout",
  { timeout: 30000 },
  async (t) => {
    const name = "huddle_test_" + randomBytes(8).toString("hex");
    const uri =
      (process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017") +
      "/" +
      name;
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 4000,
      promoteBuffers: true,
    });
    await client.connect();
    const db = client.db(),
      origin = "http://localhost:39185";
    const proc = spawn(process.execPath, ["server.js"], {
      env: {
        ...process.env,
        NODE_ENV: "test",
        MONGODB_URI: uri,
        HOST: "127.0.0.1",
        PORT: 39185,
        PUBLIC_ORIGIN: origin,
        DATA_KEY: randomBytes(32).toString("hex"),
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const sockets = [];
    t.after(async () => {
      for (const s of sockets) s.close();
      proc.kill();
      await db.dropDatabase();
      await client.close();
    });
    await once(proc.stdout, "data");
    const request = (path, cookie = "", data) =>
      fetch(origin + "/api/" + path, {
        method: data ? "POST" : "GET",
        headers: {
          origin,
          cookie,
          "content-type": Buffer.isBuffer(data)
            ? "application/octet-stream"
            : "application/json",
        },
        body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
      });
    const session = async (name) => {
      const r = await request("register", "", {
        name,
        email: name + "@example.com",
        password: "a-long-test-pass",
      });
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie").split(";")[0];
    };
    const a = await session("Host"),
      b = await session("Member");
    assert.equal((await request("me")).status, 401);
    assert.equal(
      (
        await request("login", "", {
          email: "Host@example.com",
          password: "incorrect-secret",
        })
      ).status,
      401,
    );
    const { code } = await (
      await request("rooms", a, { title: "Study group" })
    ).json();
    const connect = (cookie) => {
      const s = io(origin, {
        auth: { code },
        extraHeaders: { cookie, origin },
        transports: ["websocket"],
        reconnection: false,
        forceNew: true,
      });
      sockets.push(s);
      return s;
    };
    const blocked = connect(b);
    assert.match((await once(blocked, "connect_error"))[0].message, /denied/);
    const first = connect(a);
    await once(first, "roster");
    const path = "files/" + code;
    const file = once(first, "event");
    assert.equal(
      (
        await request(
          path + "?name=notes.txt",
          a,
          Buffer.from("private-file-content"),
        )
      ).status,
      200,
    );
    const url = path + "/" + (await file)[0].id;
    assert.equal((await request(url, b)).status, 403);
    await request("join", b, { code });
    assert.equal(await (await request(url, b)).text(), "private-file-content");
    const second = connect(b);
    await once(second, "roster");
    const chat = once(second, "event");
    first.emit("chat", "private chat text");
    assert.equal((await chat)[0].text, "private chat text");
    const board = once(first, "event");
    second.emit("stroke", {
      points: [
        [0, 0],
        [1, 1],
      ],
      color: "#263344",
    });
    assert.equal((await board)[0].kind, "stroke");
    const denied = once(second, "notice");
    second.emit("clear");
    assert.match((await denied)[0], /host/);
    const undo = once(first, "undo");
    second.emit("undo");
    await undo;
    const docs = await db.collection("events").find().toArray();
    assert.equal(docs.length, 2);
    assert.ok(
      docs.every(
        (e) =>
          !e.body.includes("private chat text") &&
          !e.bytes?.includes("private-file-content"),
      ),
    );
    second.close();
    const login = await request("login", "", {
      email: "Member@example.com",
      password: "a-long-test-pass",
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    const reconnect = connect(cookie);
    await new Promise((resolve) =>
      reconnect.on("history", (items) => {
        if (items.some((e) => e.text === "private chat text")) resolve();
      }),
    );
    const end = once(reconnect, "disconnect");
    await request("logout", cookie, {});
    await end;
    assert.equal((await request("me", cookie)).status, 401);
  },
);
