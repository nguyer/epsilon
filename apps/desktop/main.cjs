const {
  app,
  BrowserWindow,
  screen,
  WebContentsView,
  session,
  ipcMain,
  Menu,
  dialog,
  shell,
  net,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { storage, serverAddress } = require("./storage.cjs");

const {
  enableReload,
  loadOfflinePage,
  restoreBounds,
  outputKey,
  restoreOutput,
} = require("./window.cjs");
const windows = process.platform === "win32";
if (windows)
  app.on("web-contents-created", (_event, contents) => enableReload(contents));

const asset = (name) => path.join(__dirname, "assets", name);
const profile = (id) => path.join(app.getPath("userData"), "offline-v1", id);
const accountsPath = () => path.join(app.getPath("userData"), "accounts.json");
const getSession = (id) => session.fromPartition("persist:epsilon-" + id);
const security = {
  sandbox: true,
  nodeIntegration: false,
  contextIsolation: true,
  webSecurity: true,
};
let win,
  active,
  loginAddress,
  state = { accounts: [] };

function save() {
  const file = accountsPath();
  fs.writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
function find(id) {
  return state.accounts.find((entry) => entry.id === id);
}
function remove(id) {
  state.accounts = state.accounts.filter((entry) => entry.id !== id);
  if (state.current === id) delete state.current;
  save();
}
function update(error) {
  const model = { ...state, error, loginAddress };
  win?.webContents.send("model", model);
}
function picker(address) {
  if (active) {
    stopLan(active);
    active.view.webContents.send("local-slides", { action: "denied" });
  }
  loginAddress = address;
  active?.view.setVisible(false);
  win.webContents.focus();
  void win.loadFile(asset("switcher.html"));
}
function reveal() {
  active.view.setVisible(true);
  active.view.webContents.focus();
}
function closePage() {
  if (!active) return;
  const page = active;
  stopLan(page);
  active = undefined;
  page.ready();
  for (const [child, savePlacement] of page.children) {
    savePlacement();
    child.destroy();
  }
  if (!win.isDestroyed()) win.contentView.removeChildView(page.view);
  page.view.webContents.close();
  if (!find(page.entry.id))
    void clearProfile(page.entry.id, page.files).catch(() =>
      console.warn("Profile cleanup failed"),
    );
}
async function clearProfile(id, files) {
  const ses = getSession(id);
  await Promise.all([
    ses.clearStorageData(),
    ses.clearCache(),
    files({ action: "remove", store: "prefs", key: "identity" }),
  ]);
  await fs.promises.rm(profile(id), { recursive: true, force: true });
}
async function logout(entry) {
  try {
    const response = await getSession(entry.id).fetch(
      entry.address + "/api/auth/logout",
      {
        method: "POST",
        credentials: "include",
        redirect: "error",
        signal: AbortSignal.timeout(6000),
      },
    );
    if (!response.ok) throw new Error();
  } catch {
    return update("logout");
  }
  remove(entry.id);
  if (active?.entry.id === entry.id) closePage();
  else await clearProfile(entry.id, storage(profile(entry.id)));
  return update();
}

function sameServer(url, entry) {
  try {
    const dest = new URL(url);
    return dest.protocol.startsWith("http") && dest.origin === entry.address;
  } catch {
    return false;
  }
}
const movie = require("./video.cjs");
ipcMain.handle("presentation-video", (event, message) => {
  if (!trusted(event) || process.platform !== "win32") return false;
  try {
    return movie.video(event.sender, profile(active.entry.id), message);
  } catch {
    return false;
  }
});
const placements = new Map();
const outputFile = () =>
  path.join(app.getPath("userData"), "output-windows.json");
function trackOutput(child, key) {
  if (!key) return () => {};
  const saved = placements.get(key);
  const currentPlacement = restoreOutput(child, screen, saved);
  const savePlacement = () => {
    const next = currentPlacement();
    if (!next) return;
    placements.set(key, next);
    try {
      const file = outputFile();
      fs.writeFileSync(
        file + ".tmp",
        JSON.stringify(Object.fromEntries(placements)),
      );
      fs.renameSync(file + ".tmp", file);
    } catch {
      console.warn("Could not save output window position");
    }
  };
  child.on("close", savePlacement);
  return savePlacement;
}
function protect(contents, page) {
  movie.bind(contents);
  const check = (event, url) => {
    if (!sameServer(url, page.entry)) event.preventDefault();
  };
  contents.on("will-navigate", check);
  contents.on("will-redirect", check);
  contents.setWindowOpenHandler(({ url }) => {
    if (sameServer(url, page.entry)) {
      const key = windows && outputKey(url, page.entry.id);
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          ...(key ? restoreBounds(placements.get(key), screen, true) : {}),
          webPreferences: page.options,
        },
      };
    }
    if (/^https:\/\/nguyer\.github\.io\/epsilon\//.test(url))
      void shell.openExternal(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child, { url }) => {
    const key = windows && outputKey(url, page.entry.id);
    page.children.set(child, trackOutput(child, key));
    child.on("closed", () => page.children.delete(child));
    protect(child.webContents, page);
  });
}

function openAccount(entry) {
  if (active?.entry.id === entry.id) {
    reveal();
    return;
  }
  closePage();
  const ses = getSession(entry.id);
  const permitted = (_contents, permission, origin) =>
    sameServer(origin, entry) &&
    ["fullscreen", "midi", "clipboard-sanitized-write"].includes(permission);
  ses.setPermissionCheckHandler(permitted);
  ses.setPermissionRequestHandler((wc, type, reply, details) =>
    reply(permitted(wc, type, details.requestingUrl)),
  );
  const options = {
    ...security,
    session: ses,
    preload: path.join(__dirname, "preload.cjs"),
  };
  const view = new WebContentsView({ webPreferences: options });
  const contents = view.webContents;
  const page = {
    entry,
    view,
    options,
    children: new Map(),
    files: storage(profile(entry.id)),
    ready,
  };
  active = page;
  win.contentView.addChildView(view);
  resize();
  reveal();
  protect(contents, page);
  contents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) stopLan(page);
  });
  contents.on("render-process-gone", () => stopLan(page));
  contents.on("before-input-event", (event, key) => {
    if (
      key.type === "keyDown" &&
      (key.control || key.meta) &&
      key.shift &&
      key.code === "KeyA"
    ) {
      event.preventDefault();
      ready();
      picker();
    }
  });

  const saved =
    !!find(entry.id) &&
    fs.existsSync(path.join(profile(entry.id), "prefs", "identity"));
  const scheme = new URL(entry.address).protocol.slice(0, -1);
  let timer,
    bundled = false,
    waiting = true,
    intercepting = false;
  function stopInterceptor() {
    if (intercepting) ses.protocol.unhandle(scheme);
    intercepting = false;
  }
  function ready() {
    waiting = false;
    clearTimeout(timer);
    stopInterceptor();
  }
  async function failed() {
    if (!waiting || active !== page) return;
    ready();
    contents.stop();
    const es = (state.language || app.getLocale()).startsWith("es");
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      message: es ? "No se pudo abrir Epsilon." : "Could not open Epsilon.",
      detail: entry.address,
      buttons: es
        ? ["Cambiar servidor", "Reintentar"]
        : ["Change server", "Retry"],
      cancelId: 0,
    });
    if (active !== page) return;
    closePage();
    if (response === 1) openAccount(entry);
    else picker(find(entry.id) ? undefined : entry.address);
  }
  function offline() {
    if (!waiting || bundled || active !== page) return;
    if (!saved) return void failed();
    bundled = true;
    clearTimeout(timer);
    contents.stop();
    // Serve only this navigation at the original origin. API traffic still
    // uses Chromium's normal network stack, cookies and TLS validation.
    const target = entry.address + "/?epsilon-offline=" + randomUUID();
    ses.protocol.handle(scheme, (request) => {
      if (request.url !== target)
        return ses.fetch(request, { bypassCustomProtocolHandlers: true });
      return new Response(fs.readFileSync(asset("offline.html")), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    });
    intercepting = true;
    timer = setTimeout(failed, 15000);
    void loadOfflinePage(contents, target, stopInterceptor, failed);
  }
  if (saved && !net.isOnline()) offline();
  else {
    timer = setTimeout(offline, saved ? 4500 : 15000);
    contents.on("did-navigate", (_event, _url, status) => {
      if (status >= 500 || status === 408) offline();
      else if (status >= 400) void failed();
    });
    void contents.loadURL(entry.address + "/").catch(offline);
  }
}

function trusted(event) {
  const { sender, senderFrame } = event;
  return (
    active &&
    senderFrame &&
    senderFrame === sender.mainFrame &&
    sameServer(senderFrame.url, active.entry) &&
    (sender === active.view.webContents ||
      [...active.children.keys()].some((child) => child.webContents === sender))
  );
}
function stopLan(page) {
  page.lan?.close();
  page.lan = null;
}
ipcMain.handle("local-slides", async (event, message) => {
  if (!trusted(event) || event.sender !== active.view.webContents) return;
  const page = active;
  const contents = event.sender;
  if (message.action === "deviceName") return require("node:os").hostname();
  if (message.action === "stop") {
    stopLan(page);
    return;
  }
  if (!/^\/slides(?:\/|$)/.test(new URL(contents.getURL()).pathname)) return;
  if (message.action !== "host" && message.action !== "search") {
    page.lan?.action(message);
    return;
  }
  // Slides handles controller approval and remembered devices during pairing.
  stopLan(page);
  const { LocalSlides } = require("./lan.cjs");
  const session = new LocalSlides((event) => {
    if (page === active && page.lan === session && !contents.isDestroyed())
      contents.send("local-slides", event);
  });
  page.lan = session;
  try {
    if (message.action === "host") await session.host(message.value, message);
    else session.discover();
  } catch {
    session.fail();
  }
});
ipcMain.handle("storage", async (event, message) => {
  if (!trusted(event)) throw new Error("Invalid frame");
  try {
    return await active.files(message);
  } catch {
    throw new Error("Storage unavailable");
  }
});
ipcMain.handle("accounts", (event, message) => {
  if (!trusted(event) || event.sender !== active.view.webContents) return;
  const { entry } = active;
  if (message.action === "open") {
    if (find(entry.id)) return picker();
    closePage();
    return picker(entry.address);
  }
  if (message.action !== "identity") return;
  active.ready();
  if (message.name === null) {
    stopLan(active);
    if (find(entry.id)) remove(entry.id);
    return;
  }
  if (typeof message.name !== "string" || !message.name.trim()) return;
  entry.name = message.name.slice(0, 256);
  entry.churchName =
    typeof message.churchName === "string"
      ? message.churchName.slice(0, 256)
      : undefined;
  if (message.photo === null) delete entry.photo;
  else if (
    typeof message.photo === "string" &&
    message.photo.length < 100000 &&
    message.photo.startsWith("data:image/jpeg;base64,")
  )
    entry.photo = message.photo;
  if (!find(entry.id)) state.accounts.push(entry);
  state.current = entry.id;
  state.appearance = message.appearance === "dark" ? "dark" : "light";
  state.language = message.language === "es" ? "es" : "en";
  save();
});
ipcMain.on("picker", (event, { action, value }) => {
  if (
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return;
  const account = find(value);
  switch (action) {
    case "ready":
      void update();
      break;
    case "connect": {
      const address = serverAddress(value);
      if (!address) void update("address");
      else openAccount({ id: randomUUID(), address });
      break;
    }
    case "select":
      if (account) openAccount(account);
      break;
    case "logout":
      if (account) void logout(account).catch(() => update("logout"));
      break;
    case "back":
      if (active) reveal();
      else if (find(state.current)) openAccount(find(state.current));
      break;
  }
});

function resize() {
  if (!active) return;
  const [width, height] = win.getContentSize();
  active.view.setBounds({ x: 0, y: 0, width, height });
}
function start() {
  if (fs.existsSync(accountsPath())) {
    try {
      const data = JSON.parse(fs.readFileSync(accountsPath(), "utf8"));
      data.accounts = data.accounts.filter(
        (item) =>
          typeof item?.id === "string" &&
          typeof item.address === "string" &&
          /^[\da-f-]{36}$/.test(item.id) &&
          serverAddress(item.address) === item.address,
      );
      state = data;
    } catch {
      console.warn("Could not load saved accounts");
    }
  }
  if (windows && fs.existsSync(outputFile())) {
    try {
      for (const [key, value] of Object.entries(
        JSON.parse(fs.readFileSync(outputFile(), "utf8")),
      ))
        placements.set(key, value);
    } catch {
      console.warn("Could not restore output window positions");
    }
  }
  const windowFile = path.join(app.getPath("userData"), "window.json");
  let placement;
  if (windows && fs.existsSync(windowFile)) {
    try {
      placement = JSON.parse(fs.readFileSync(windowFile, "utf8"));
    } catch {
      console.warn("Could not restore window position");
    }
  }
  win = new BrowserWindow({
    width: 1280,
    height: 850,
    ...(windows ? restoreBounds(placement, screen) : {}),
    minWidth: 400,
    minHeight: 420,
    icon: path.join(__dirname, "icon.png"),
    title: "Epsilon",
    webPreferences: {
      ...security,
      preload: path.join(__dirname, "picker.cjs"),
    },
  });
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (windows) {
    if (placement?.maximized === true) win.maximize();
    win.on("close", () => {
      const bounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
      try {
        fs.writeFileSync(windowFile, JSON.stringify(bounds));
      } catch {
        console.warn("Could not save window position");
      }
    });
  }
  win.on("resize", resize);
  win.on("closed", () => {
    closePage();
    win = null;
  });
  picker();
  const current = find(state.current);
  if (current) openAccount(current);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    win?.restore();
    win?.focus();
  });
  app.whenReady().then(() => {
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);
    start();
    app.on("activate", () => {
      if (!win) start();
    });
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
