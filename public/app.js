const paths = {
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 10v2a7 7 0 0 0 14 0v-2M12 19v3",
  cam: "M3 5h12v14H3z M15 10l6-4v12l-6-4",
  plus: "M15 21v-2a6 5 0 0 0-12 0v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M19 8v6m-3-3h6",
  share: "M8 18H3V4h18v14h-5M12 21V9m-4 4 4-4 4 4",
  pen: "M14 5l5 5M4 15 16 3q1-1 2 0l3 3q1 1 0 2L9 20l-6 1z",
  hand: "M7 12V5a1.6 1.6 0 0 1 3.2 0v6-8a1.6 1.6 0 0 1 3.2 0v8-6a1.6 1.6 0 0 1 3.2 0v7-4a1.6 1.6 0 0 1 3.2 0v7c0 8-10 10-14 3l-3-6q0-3 3-1l1.2 2",
  dots: "M5 12h.3M12 12h.3M19 12h.3",
  phone: "M2 14q10-10 20 0l-2 4-5-2v-3H9v3l-5 2z",
  chat: "M3 4h18v14H9l-6 4z M7 9h10M7 13h6",
  people:
    "M14 20a6 5 0 0 0-12 0M12 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4q7 4 0 8m1 3q5 1 5 5",
  files: "M4 2h10l6 6v14H4zM14 2v6h6M8 13h8M8 17h5",
  clip: "M20 11 11 20a6 6 0 0 1-8-8l9-9a4 4 0 0 1 6 6l-9 9a2.1 2.1 0 0 1-3-3l8-8",
  send: "M2 3l20 9-20 9 3-9zM5 12h16",
  shield: "M12 2 3 6q0 13 9 16 9-3 9-16zM8 12l3 3 5-6",
  wave: "M4 10v4m4-8v12m4-15v18m4-14v10m4-7v4",
  down: "M12 3v13m-5-5 5 5 5-5M4 20h16",
  close: "M6 6l12 12M18 6 6 18",
  undo: "M9 5 3 11l6 6M3 11h11q7 0 7 8",
};
const icon = (k, slash = false) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="' +
  (k === "dots" ? 3.6 : 1.8) +
  '"><path d="' +
  paths[k] +
  (slash ? " M2 2L22 22" : "") +
  '"/></svg>';
const $ = (s) => document.querySelector(s);
const el = (id) => document.getElementById(id);
const on = (id, fn) => {
  el(id).onclick = async (e) => {
    try {
      await fn(e);
    } catch (err) {
      note(err.message);
    }
  };
};
const esc = (v) =>
  String(v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const initials = (n) =>
  esc(
    n
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0])
      .join("")
      .toUpperCase(),
  );
const welcome = el("welcome"),
  grid = el("grid"),
  feed = el("feed"),
  dialog = $("dialog"),
  side = $("aside");
document
  .querySelectorAll("header button,footer button,aside button")
  .forEach(
    (b) => (b.innerHTML = b.innerHTML.replace(/@(\w+)/g, (_, k) => icon(k))),
  );
let me,
  room,
  socket,
  toastTimer,
  started,
  tab = 0,
  pin = "",
  roster = [],
  rtcConfig,
  hand = false,
  screen,
  active = false,
  unread = 0;
let inviteCode = location.hash.slice(1);
const tracks = { audio: null, video: null },
  connections = new Map(),
  events = new Map();
function note(text) {
  const t = el("toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4200);
}
function modal(title, text, html = "") {
  dialog.innerHTML =
    "<div class=row><h2 class=grow>" +
    esc(title) +
    "</h2><button id=close class=plain title=Close>" +
    icon("close") +
    "</button></div><p>" +
    esc(text) +
    "</p>" +
    html;
  on("close", () => dialog.close());
  if (!dialog.open) dialog.showModal();
}
async function api(path, body) {
  const options = body
    ? {
        method: "POST",
        headers: {
          "Content-Type":
            body instanceof Blob
              ? "application/octet-stream"
              : "application/json",
        },
        body: body instanceof Blob ? body : JSON.stringify(body),
      }
    : {};
  const r = await fetch("/api/" + path, options);
  const result = await r.json();
  if (!r.ok) throw Object.assign(Error(result.error), { status: r.status });
  return result;
}
function form(id, fn) {
  const f = el(id);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = f.querySelector("button");
    b.disabled = true;
    try {
      await fn(Object.fromEntries(new FormData(f)));
    } catch (err) {
      note(err.message);
    } finally {
      b.disabled = false;
    }
  };
}
function auth(register = false) {
  el("profile").innerHTML = "";
  welcome.innerHTML = `<div class=split><div><div class=eyebrow>Huddle / Team workspace</div><h3>One room.<br><em>Every idea.</em></h3><p class=copy>Meet face to face, share your screen and sketch together on a live whiteboard.</p></div><section class=card><h2>${register ? "Create account" : "Welcome back"}</h2><form id=auth>${register ? "<label>Full name<input name=name autocomplete=name required maxlength=40></label>" : ""}<label>Email<input name=email type=email autocomplete=email required maxlength=254></label><label>Password<input name=password type=password autocomplete="${register ? "new" : "current"}-password" minlength=10 maxlength=128 placeholder="At least 10 characters" required></label><button class=primary>${register ? "Create account" : "Sign in"}</button></form><button class=plain id=switch>${register ? "Already registered? Sign in" : "Create a free account"}</button></section></div>`;
  on("switch", () => auth(!register));
  form("auth", async (data) => {
    await api(register ? "register" : "login", data);
    await home();
  });
}
async function home() {
  active = false;
  el("meeting").hidden = true;
  el("home").hidden = false;
  try {
    const data = await api("me");
    me = data.user;
    el("profile").innerHTML =
      "<span>" + esc(me.name) + "</span><button id=logout>Sign out</button>";
    on("logout", async () => {
      await api("logout", {});
      location.replace("/");
    });
    welcome.innerHTML = `<div class=split><div><div class=eyebrow>Meeting hub</div><h3>Ready to<br><em>meet?</em></h3><p class=copy>Start a room for up to four people. Invite teammates with a private link or a meeting code.</p></div><div class=card><h2>New meeting</h2><form id=create><label>Meeting title<input name=title required maxlength=60 placeholder="Design sync"></label><button class=primary>${icon("plus")} Create room</button></form><form id=join><label>Have an invite?<input name=code required placeholder="Paste meeting link or code" value="${esc(inviteCode)}"></label><button>Join with code</button></form></div></div><section id=recent><h2>Recent rooms</h2><div class=recent>${data.rooms.map((r) => '<button data-code="' + r.code + '">' + icon("cam") + esc(r.title) + "<small>" + (r.host === me.id ? "Host" : "Member") + "</small></button>").join("") || "<p class=copy>Your meetings will appear here.</p>"}</div></section>`;
    form("create", async (data) => lobby(await api("rooms", data)));
    form("join", async (data) =>
      lobby(await api("join", { code: data.code.trim().split("#").pop() })),
    );
    document
      .querySelectorAll("[data-code]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            lobby(data.rooms.find((r) => r.code === b.dataset.code))),
      );
  } catch (e) {
    if (e.status === 401) auth();
    else {
      welcome.textContent = "Could not connect. Refresh to retry.";
      note(e.message);
    }
  }
}
function lobby(r) {
  room = r;
  inviteCode = "";
  history.replaceState(null, "", "/");
  el("profile").innerHTML = "<button id=back>Back to rooms</button>";
  welcome.innerHTML = `<div class=split><div><div class=eyebrow>Device check</div><h3 style="overflow-wrap:anywhere">${esc(room.title)}</h3><p class=copy>Joining as ${esc(me.name)}. Your camera and microphone start off. You can also join without them.</p><button id=copyInvite>${icon("plus")} Invite people</button></div><section class=card><div id=lobby><div class=initial>${initials(me.name)}</div><video muted autoplay playsinline hidden class=mirror></video></div><div id=devices class=row><button id=audio>Mic off</button><button id=video>Camera off</button></div><button class=primary id=enter style="width:100%">Join meeting</button></section></div>`;
  on("back", () => {
    stopMedia();
    home();
  });
  on("copyInvite", invite);
  for (const k of ["audio", "video"]) on(k, () => device(k));
  on("enter", start);
}
function invite() {
  modal(
    "Invite people",
    "Anyone signed in with this link can join and read room history. Only share it with teammates.",
    `<input readonly aria-label="Meeting link" value="${location.origin}/#${room.code}"><button class=primary id=copy>Copy invitation link</button><input readonly aria-label="Meeting code" value="${room.code}">`,
  );
  on("copy", async () => {
    const f = $("dialog input");
    f.select();
    try {
      await navigator.clipboard.writeText(f.value);
      el("copy").textContent = "Copied";
    } catch {
      el("copy").textContent = "Press Ctrl+C to copy";
    }
  });
}
function stopMedia() {
  for (const k of Object.keys(tracks)) {
    tracks[k]?.stop();
    tracks[k] = null;
  }
  screen?.stop();
  screen = null;
}
async function device(k) {
  const inCall = active;
  const b = el(active ? (k === "audio" ? "mic" : "cam") : k);
  b.disabled = true;
  try {
    if (tracks[k]) {
      tracks[k].stop();
      tracks[k] = null;
    } else {
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error("Use localhost or HTTPS for media.");
      const stream = await navigator.mediaDevices.getUserMedia({
        [k]:
          k === "video"
            ? { width: { ideal: 640 }, height: { ideal: 480 } }
            : true,
      });
      const track = stream.getTracks()[0];
      if (
        inCall !== active ||
        !b.isConnected ||
        (!active && el("home").hidden) ||
        (!active && !el("lobby"))
      ) {
        track.stop();
        return;
      }
      tracks[k] = track;
      track.onended = () => {
        if (tracks[k] === track) {
          tracks[k] = null;
          updateMedia();
        }
      };
    }
    updateMedia();
  } catch (e) {
    note(
      "Could not access " +
        (k === "audio" ? "microphone" : "camera") +
        ". Check device permissions and use localhost or HTTPS.",
    );
  } finally {
    b.disabled = false;
  }
}
function updateMedia() {
  if (!active) {
    if (!el("lobby")) return;
    const v = $("#lobby video");
    v.hidden = !tracks.video;
    v.srcObject = tracks.video ? new MediaStream([tracks.video]) : null;
    for (const k of ["audio", "video"]) {
      el(k).textContent =
        (k === "audio" ? "Mic" : "Camera") + (tracks[k] ? " on" : " off");
      el(k).className = tracks[k] ? "on" : "";
    }
    return;
  }
  for (const c of connections.values())
    for (const k of ["audio", "video"]) {
      const track = k === "video" ? screen || tracks.video : tracks.audio;
      if (c[k] && c[k].sender.track !== track)
        c[k].sender
          .replaceTrack(track)
          .catch(() => note("Media update failed. Rejoin the room."));
    }
  for (const [id, k] of [
    ["mic", "audio"],
    ["cam", "video"],
  ]) {
    el(id).className = tracks[k] ? "" : "off";
    el(id).innerHTML = icon(id, !tracks[k]);
  }
  el("hand").className = hand ? "on" : "";
  el("share").className = screen ? "on" : "";
  el("share").title = screen ? "Stop sharing" : "Share screen";
  if (socket.connected)
    socket.emit("state", {
      mic: !!tracks.audio,
      cam: !!tracks.video,
      sharing: !!screen,
      hand,
    });
}
on("mic", () => device("audio"));
on("cam", () => device("video"));
on("hand", () => {
  hand = !hand;
  updateMedia();
});
on("share", async () => {
  if (screen) {
    screen.stop();
    screen = null;
  } else {
    if (!navigator.mediaDevices?.getDisplayMedia)
      return note(
        "Screen sharing requires a supported browser and HTTPS or localhost.",
      );
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
    });
    if (!active) {
      display.getTracks().forEach((t) => t.stop());
      return;
    }
    screen = display.getVideoTracks()[0];
    screen.onended = () => {
      screen = null;
      updateMedia();
    };
  }
  updateMedia();
});
function closePeer(id) {
  const c = connections.get(id);
  if (c) {
    c.pc.close();
    c.sound.remove();
    connections.delete(id);
  }
}
function connectPeer(id) {
  const pc = new RTCPeerConnection(rtcConfig);
  const sound = document.createElement("audio");
  sound.autoplay = true;
  document.body.append(sound);
  const c = { pc, sound, pending: [], stream: new MediaStream() };
  connections.set(id, c);
  if (socket.id < id)
    for (const k of ["audio", "video"]) {
      c[k] = pc.addTransceiver(k, { direction: "sendrecv" });
      const track = k === "video" ? screen || tracks.video : tracks.audio;
      if (track)
        c[k].sender
          .replaceTrack(track)
          .catch(() => note("Device connection failed."));
    }
  pc.onicecandidate = (e) => {
    if (e.candidate && socket.connected)
      socket.emit("signal", { to: id, candidate: e.candidate });
  };
  pc.ontrack = ({ track }) => {
    if (track.kind === "audio") {
      sound.srcObject = new MediaStream([track]);
      sound.play().catch(() => {
        el("listen").hidden = false;
      });
    } else {
      c.stream = new MediaStream([track]);
      render();
    }
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed")
      note("Media connection failed. Check TURN settings or rejoin.");
  };
  // Exactly one side initiates. Fixed audio/video transceivers also work for listen-only joins.
  if (socket.id < id)
    offer(c, id).catch(() => note("Media negotiation failed. Please rejoin."));
  return c;
}
async function offer(c, id) {
  await c.pc.setLocalDescription(await c.pc.createOffer());
  socket.emit("signal", { to: id, description: c.pc.localDescription });
}
async function signal({ from, description, candidate }) {
  const c = connections.get(from);
  if (!c) return;
  const { pc, pending } = c;
  if (candidate) {
    if (!pc.remoteDescription) pending.push(candidate);
    else await pc.addIceCandidate(candidate);
    return;
  }
  await pc.setRemoteDescription(description);
  for (const item of pending.splice(0)) await pc.addIceCandidate(item);
  if (description.type === "offer") {
    // Bind the offered transceivers on the answering peer to preserve two-way media.
    for (const tr of pc.getTransceivers()) {
      const k = tr.receiver.track.kind;
      c[k] = tr;
      tr.direction = "sendrecv";
      await tr.sender.replaceTrack(
        k === "video" ? screen || tracks.video : tracks.audio,
      );
    }
    await pc.setLocalDescription(await pc.createAnswer());
    socket.emit("signal", { to: from, description: pc.localDescription });
  }
}
function render() {
  if (!active) return;
  if (
    pin === "gallery"
      ? !roster.some((p) => p.sharing)
      : !roster.some((p) => p.id === pin)
  )
    pin = "";
  const focus =
    pin === "gallery" ? null : pin || roster.find((p) => p.sharing)?.id;
  const shown =
    focus && el("work").hidden ? roster.filter((p) => p.id === focus) : roster;
  grid.className = ["", "single", "pair", "trio", ""][shown.length];
  grid.replaceChildren();
  for (const p of shown) {
    const self = p.id === socket.id;
    const tile = document.createElement("button");
    tile.className = "tile" + (p.sharing ? " present speaker" : "");
    tile.title = pin === p.id ? "Return to gallery" : "Focus " + p.name;
    tile.innerHTML = `<div class=initial>${initials(p.name)}</div><span class=label>${icon("mic", !p.mic)}${esc(p.name)}${self ? " (You)" : ""}${p.sharing ? " · Presenting" : ""}</span>${p.hand ? "<span class=raise>✋</span>" : ""}`;
    const stream = self
      ? screen || tracks.video
        ? new MediaStream([screen || tracks.video])
        : null
      : connections.get(p.id)?.stream;
    if ((p.cam || p.sharing) && stream?.getVideoTracks().length) {
      const v = document.createElement("video");
      v.muted = true;
      v.autoplay = true;
      v.playsInline = true;
      v.srcObject = stream;
      if (self) v.className = "mirror";
      tile.prepend(v);
      tile.querySelector(".initial").hidden = true;
    }
    tile.onclick = () => {
      if (!el("work").hidden) toggleBoard();
      pin = focus === p.id ? "gallery" : p.id;
      render();
    };
    grid.append(tile);
  }
  if (tab === 1) list();
}
function panel(show) {
  side.hidden = !show;
  el("panel").className = show ? "on" : "";
  if (show) list();
}
function list() {
  if (tab === 0 && !side.hidden) {
    unread = 0;
    el("panel").innerHTML = icon("chat");
  }
  $("nav").innerHTML =
    ["Chat", "People", "Files"]
      .map(
        (name, i) =>
          `<button id="tab${i}" class="${i === tab ? "selected" : ""}">${icon(name.toLowerCase())}${name}</button>`,
      )
      .join("") +
    '<button class=plain id=hide title="Close panel" style="flex:none">' +
    icon("close") +
    "</button>";
  for (let i = 0; i < 3; i++)
    on("tab" + i, () => {
      tab = i;
      list();
    });
  on("hide", () => panel(false));
  $("aside form").hidden = tab !== 0;
  if (tab === 1) {
    feed.innerHTML =
      roster
        .map(
          (p) =>
            `<div class=msg><div class=avatar>${initials(p.name)}</div><div class=grow>${esc(p.name)}${p.uid === me.id ? " (You)" : ""}${p.uid === room.host ? "<small>Host</small>" : ""}${p.hand ? " ✋" : ""}</div>${icon("mic", !p.mic)}</div>`,
        )
        .join("") + "<button id=add class=file>Invite people</button>";
    on("add", invite);
    return;
  }
  const items = [...events.values()]
    .filter((e) => e.kind === "file" || (!tab && e.kind === "chat"))
    .sort((a, b) => a.at - b.at);
  feed.innerHTML =
    items
      .map(
        (e) =>
          `<div class=msg><div class=avatar>${initials(e.name)}</div><div class=grow><b>${esc(e.name)}</b><small>${new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>${e.kind === "chat" ? "<p>" + esc(e.text) + "</p>" : `<a class=file download href="/api/files/${room.code}/${e.id}">${icon("files")}<span class=grow>${esc(e.filename)}<small>${Math.ceil(e.size / 1024)} KB</small></span>${icon("down")}</a>`}</div></div>`,
      )
      .join("") ||
    "<p class=copy>" +
      (tab
        ? "No shared files yet."
        : "Send the first message to everyone in this room.") +
      "</p>";
  if (tab) {
    feed.insertAdjacentHTML(
      "afterbegin",
      "<button class=file id=add>Upload file · 5 MB max</button>",
    );
    on("add", () => el("upload").click());
  } else feed.scrollTop = feed.scrollHeight;
}
on("attach", () => el("upload").click());
el("upload").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (!f.size || f.size > 5242880)
    return note("Choose a non-empty file up to 5 MB.");
  note("Uploading…");
  try {
    await api("files/" + room.code + "?name=" + encodeURIComponent(f.name), f);
    note("File shared with the room.");
  } catch (err) {
    note(err.message);
  }
};
$("aside form").onsubmit = (e) => {
  e.preventDefault();
  const m = el("message");
  if (!socket.connected) return note("Reconnecting. Try again shortly.");
  if (m.value.trim()) {
    socket.emit("chat", m.value.trim());
    m.value = "";
  }
};
const work = el("work"),
  canvas = document.createElement("canvas");
let draft,
  color = "#263344";
function paint() {
  if (work.hidden) return;
  canvas.width = canvas.clientWidth * 2;
  canvas.height = canvas.clientHeight * 2;
  const x = canvas.getContext("2d");
  x.lineWidth = 6;
  x.lineJoin = x.lineCap = "round";
  for (const s of [...events.values(), draft]) {
    if (!s?.points) continue;
    x.beginPath();
    x.strokeStyle = s.color;
    for (const [a, b] of s.points)
      x.lineTo(a * canvas.width, b * canvas.height);
    x.stroke();
  }
}
new ResizeObserver(paint).observe(canvas);
function point(e) {
  return [e.offsetX / canvas.clientWidth, e.offsetY / canvas.clientHeight].map(
    (n) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000,
  );
}
canvas.onpointerdown = (e) => {
  if (!socket.connected || draft) return;
  canvas.setPointerCapture(e.pointerId);
  draft = { points: [point(e)], color };
  paint();
};
canvas.onpointermove = (e) => {
  if (!draft) return;
  draft.points.push(point(e));
  if (draft.points.length >= 1500) {
    socket.emit("stroke", draft);
    draft = { points: [point(e)], color };
  }
  paint();
};
canvas.onpointerup = canvas.onpointercancel = () => {
  if (draft && socket.connected) {
    if (draft.points.length === 1) draft.points.push(draft.points[0]);
    socket.emit("stroke", draft);
  }
  draft = null;
};
function toggleBoard() {
  work.hidden = !work.hidden;
  el("board").className = work.hidden ? "" : "on";
  if (!work.hidden) {
    if (innerWidth <= 1000) panel(false);
    work.innerHTML =
      "<div class=tools>" +
      ["#263344", "#245de5", "#e23c55"]
        .map(
          (c) =>
            `<button title="Pen ${c}" style="background:${c}" data-color="${c}">${icon("pen")}</button>`,
        )
        .join("") +
      '<button title="Undo my stroke" id=undo>' +
      icon("undo") +
      "</button><button id=save>Save</button>" +
      (room.host === me.id ? "<button id=clear>Clear</button>" : "") +
      '<button id=endBoard title="Close board">' +
      icon("close") +
      "</button></div>";
    work.prepend(canvas);
    work
      .querySelectorAll("[data-color]")
      .forEach((b) => (b.onclick = () => (color = b.dataset.color)));
    on("endBoard", toggleBoard);
    on("undo", () => socket.emit("undo"));
    if (el("clear"))
      on("clear", () => {
        if (confirm("Clear the shared board for everyone?"))
          socket.emit("clear");
      });
    on("save", () => {
      const x = canvas.getContext("2d");
      x.globalCompositeOperation = "destination-over";
      x.fillStyle = "white";
      x.fillRect(0, 0, canvas.width, canvas.height);
      const a = document.createElement("a");
      a.href = canvas.toDataURL();
      a.download = "Huddle-board.png";
      a.click();
      paint();
    });
    paint();
  }
  render();
}
function info() {
  modal(
    room.title,
    "Up to four people. WebRTC encrypts calls in transit. The server can read chat, files and drawings. These are encrypted in MongoDB. " +
      (location.protocol === "http:"
        ? "Local HTTP session. Use HTTPS for remote meetings."
        : "Connected over HTTPS."),
    "<button id=inviteAgain>Invite people</button>",
  );
  on("inviteAgain", invite);
}
on("invite", invite);
on("info", info);
on("account", info);
on("more", () => {
  modal(
    "Meeting options",
    "Choose how you want to view this meeting.",
    "<button id=gallery>Show gallery</button><button id=people>View participants</button><button id=privacy>Room privacy</button>",
  );
  on("gallery", () => {
    dialog.close();
    pin = "gallery";
    if (!work.hidden) toggleBoard();
    render();
  });
  on("people", () => {
    dialog.close();
    tab = 1;
    panel(true);
  });
  on("privacy", info);
});
on("panel", () => panel(side.hidden));
on("board", toggleBoard);
on("listen", async () => {
  for (const c of connections.values()) await c.sound.play();
  el("listen").hidden = true;
});
function leave(reason) {
  if (!active) return;
  active = false;
  socket.disconnect();
  stopMedia();
  for (const id of connections.keys()) closePeer(id);
  dialog.close();
  events.clear();
  grid.replaceChildren();
  feed.replaceChildren();
  roster = [];
  hand = false;
  pin = "";
  work.hidden = true;
  el("board").className = "";
  tab = 0;
  draft = null;
  el("message").value = "";
  home();
  if (reason) note(reason);
}
on("leave", () => leave("You left the meeting."));
window.addEventListener("pagehide", () => {
  socket?.disconnect();
  stopMedia();
});
setInterval(() => {
  if (active) {
    const t = Math.floor((Date.now() - started) / 1000);
    el("time").textContent = [Math.floor(t / 60), t % 60]
      .map((x) => String(x).padStart(2, "0"))
      .join(":");
  }
}, 1000);
function start() {
  active = true;
  started = Date.now();
  el("time").textContent = "00:00";
  el("home").hidden = true;
  welcome.innerHTML = "";
  el("meeting").hidden = false;
  el("listen").hidden = true;
  el("panel").innerHTML = icon("chat");
  unread = 0;
  el("account").innerHTML = initials(me.name);
  $("h1").textContent = room.title;
  panel(innerWidth > 1000);
  list();
  socket = window.io({
    transports: ["websocket"],
    auth: { code: room.code },
    forceNew: true,
  });
  const status = $("header small");
  socket.on("connect", () => {
    status.textContent = "Connected";
    events.clear();
    list();
    paint();
    updateMedia();
  });
  socket.on("config", (c) => (rtcConfig = c));
  socket.on("roster", (people) => {
    roster = people;
    for (const id of connections.keys())
      if (!people.some((p) => p.id === id)) closePeer(id);
    for (const p of people)
      if (p.id !== socket.id && !connections.has(p.id)) connectPeer(p.id);
    render();
  });
  socket.on("signal", (data) =>
    signal(data).catch(() => note("Media negotiation failed. Please rejoin.")),
  );
  socket.on("history", (items) => {
    for (const e of items) events.set(e.id, e);
    list();
    paint();
  });
  socket.on("event", (e) => {
    events.set(e.id, e);
    if (e.kind === "stroke") {
      if (work.hidden) el("board").className = "on";
      paint();
    } else {
      if ((side.hidden || tab !== 0) && e.author !== me.id)
        el("panel").innerHTML = icon("chat") + ++unread;
      list();
    }
  });
  socket.on("undo", (id) => {
    events.delete(id);
    paint();
  });
  socket.on("clear", (at) => {
    for (const [id, e] of events)
      if (e.kind === "stroke" && e.at <= at) events.delete(id);
    paint();
  });
  socket.on("notice", note);
  socket.on("denied", leave);
  socket.on("connect_error", (err) => {
    if (!socket.active) leave(err.message);
    else status.textContent = "Reconnecting…";
  });
  socket.on("disconnect", (why) => {
    for (const id of connections.keys()) closePeer(id);
    if (why === "io server disconnect")
      leave("Session closed. Please sign in again.");
    else status.textContent = "Reconnecting…";
  });
}
home();
