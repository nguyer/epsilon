const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { randomUUID } = require("node:crypto");
const { BrowserWindow, app } = require("electron");
const startup = require("./video-timing.cjs").startupTiming();
const players = new WeakMap();
function stop(contents) {
  const player = players.get(contents);
  if (player) {
    players.delete(contents);
    player.child.stdin.end("stop\n");
    const timer = setTimeout(() => player.child.kill(), 1200);
    player.child.once("exit", () => clearTimeout(timer));
  }
}
function bind(contents) {
  contents.on("did-start-navigation", (_event, _url, inPlace, main) => {
    if (
      typeof _url === "object"
        ? _url.isMainFrame && !_url.isSameDocument
        : main && !inPlace
    )
      stop(contents);
  });
  contents.once("destroyed", () => stop(contents));
  contents.on("render-process-gone", () => stop(contents));
}
function video(contents, root, m) {
  if (!m || typeof m.token !== "string" || !/^[0-9a-f-]{36}$/.test(m.token))
    return false;
  const { action, token } = m;
  if (action === "prepare") {
    const win = BrowserWindow.fromWebContents(contents);
    if (
      !win ||
      typeof m.key !== "string" ||
      !/^[0-9a-f]{32}$/.test(m.key) ||
      !["mp4", "mov", "m4v"].includes(m.ext)
    )
      return false;
    stop(contents);
    const exe = path.join(
      app.isPackaged ? process.resourcesPath : __dirname,
      "EpsilonVideo.exe",
    );
    if (!fs.existsSync(exe)) return false;
    const file = path.join(root, randomUUID() + "." + m.ext);
    fs.linkSync(path.join(root, "assets", m.key), file);
    const hwnd = win.getNativeWindowHandle();
    const child = spawn(
      exe,
      [
        String(
          hwnd.length === 8 ? hwnd.readBigUInt64LE() : hwnd.readUInt32LE(),
        ),
        file,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    const player = { child, token };
    players.set(contents, player);
    function emit(event) {
      if (players.get(contents) !== player || contents.isDestroyed()) return;
      if (event.startsWith("position ")) {
        const [position, elapsed, lead] = event.slice(9).split(" ").map(Number);
        if (![position, elapsed, lead].every(Number.isFinite)) return;
        player.timing?.observe(position, elapsed, lead);
        return;
      }
      contents.send("presentation-video", { token, event });
    }
    child.stdin.on("error", () => emit("error"));
    child.on("error", () => emit("error"));
    child.on("close", () => {
      fs.unlink(file, () => {});
      if (players.get(contents) === player) {
        emit("error");
        players.delete(contents);
      }
    });
    createInterface({ input: child.stdout }).on("line", emit);
    return true;
  }
  const player = players.get(contents);
  if (!player || player.token !== token) return false;
  const send = (s) => {
    player.child.stdin.write(s + "\n");
    return true;
  };
  switch (action) {
    case "stop":
      stop(contents);
      return true;
    case "layout":
      return (
        Array.isArray(m.rect) &&
        m.rect.length === 5 &&
        m.rect.every((v) => Number.isFinite(v) && Math.abs(v) <= 4) &&
        send("rect " + m.rect.join(" "))
      );
    case "mute":
      return send("mute " + (m.muted === false ? 0 : 1));
    case "transport":
      return (
        !!player.timing &&
        Number.isFinite(m.seconds) &&
        m.seconds >= 0 &&
        m.seconds <= 864000 &&
        Number.isFinite(m.at) &&
        Math.abs(m.at - Date.now()) < 5000 &&
        typeof m.playing === "boolean" &&
        send(
          [
            "transport",
            Math.round(m.at),
            Math.round(m.seconds * 10000000),
            Number(m.playing),
            player.timing.lead,
            Number.isSafeInteger(m.prepare) ? m.prepare : 0,
            Number(m.resume === true && m.playing),
          ].join(" "),
        )
      );
    case "start": {
      if (
        !Number.isFinite(m.at) ||
        Math.abs(m.at - Date.now()) >= 5000 ||
        player.timing
      )
        return false;
      const muted = m.muted !== false;
      player.timing = startup(muted, m.shared === true);
      return send(
        "start " +
          Math.round(m.at) +
          " " +
          Number(muted) +
          " " +
          player.timing.lead,
      );
    }
    default:
      return false;
  }
}
module.exports = { bind, video };
