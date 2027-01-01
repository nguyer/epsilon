function enableReload(contents) {
  contents.on("before-input-event", (event, input) => {
    if (
      input.type !== "keyDown" ||
      input.key !== "F5" ||
      input.alt ||
      input.meta ||
      input.control
    )
      return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (input.shift) contents.reloadIgnoringCache();
    else contents.reload();
  });
}

// Electron reports bounds in device-independent pixels, including negative
// coordinates for displays to the left of the primary screen.
function restoreBounds(saved, screen, output = false) {
  if (
    !saved ||
    ![saved.x, saved.y, saved.width, saved.height].every(
      Number.isSafeInteger,
    ) ||
    saved.width < (output ? 1 : 400) ||
    saved.height < (output ? 1 : 420)
  )
    return {};
  const display =
    output && screen.getAllDisplays().find((d) => d.id === saved.displayId);
  const area = (display || screen.getDisplayMatching(saved)).workArea;
  // Keep the offset on this monitor even if Windows rearranges the desktop.
  const x =
    display && Number.isSafeInteger(saved.offsetX)
      ? area.x + saved.offsetX
      : saved.x;
  const y =
    display && Number.isSafeInteger(saved.offsetY)
      ? area.y + saved.offsetY
      : saved.y;
  const width = Math.min(saved.width, area.width);
  const height = Math.min(saved.height, area.height);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width,
    height,
  };
}

// The service, theme and control token may change between presentations.
// Only the configured output identity belongs in the placement key.
function outputKey(url, account) {
  const { pathname, hash } = new URL(url);
  const kind =
    /^\/slides\/services\/[0-9a-f-]{36}\/(audience|confidence)$/.exec(
      pathname,
    )?.[1];
  if (!kind) return;
  const encoded = new URLSearchParams(hash.slice(1)).get("output");
  let id = kind;
  if (encoded) {
    try {
      const config = JSON.parse(encoded);
      if (
        config?.kind !== kind ||
        typeof config.id !== "string" ||
        !config.id ||
        config.id.length > 64
      )
        return;
      id = config.id;
    } catch {
      return;
    }
  }
  return JSON.stringify([account, kind, id]);
}

function outputPlacement(child, screen) {
  const bounds =
    child.isMaximized() || child.isMinimized() || child.isFullScreen()
      ? child.getNormalBounds()
      : child.getBounds();
  const display = screen.getDisplayMatching(
    child.isMinimized() ? bounds : child.getBounds(),
  );
  return {
    ...bounds,
    displayId: display.id,
    offsetX: bounds.x - display.workArea.x,
    offsetY: bounds.y - display.workArea.y,
    maximized: child.isMaximized(),
    fullScreen: child.isFullScreen(),
  };
}
// Restore the normal window first so Windows enters full screen on the
// correct monitor and has a windowed rectangle to return to on Escape.
function restoreOutput(child, screen, saved) {
  const bounds = restoreBounds(saved, screen, true);
  if (bounds.width) child.setBounds(bounds);
  if (saved?.maximized === true) child.maximize();
  const initial = outputPlacement(child, screen);
  let normal = initial;
  let htmlFullScreen = false;
  child.webContents.on("enter-html-full-screen", () => {
    htmlFullScreen = true;
  });
  child.webContents.on("leave-html-full-screen", () => {
    htmlFullScreen = false;
  });
  function rememberNormal() {
    if (!htmlFullScreen && !child.isFullScreen() && !child.isMinimized())
      normal = outputPlacement(child, screen);
  }
  for (const event of ["move", "resize", "maximize", "unmaximize"])
    child.on(event, rememberNormal);
  if (
    saved?.fullScreen === true &&
    bounds.width &&
    screen.getAllDisplays().some((d) => d.id === saved.displayId)
  ) {
    child.setFullScreen(true);
    // The native window fills the display before the output DOM mounts,
    // so the renderer's :fullscreen selector will not hide the button.
    let style;
    const contents = child.webContents;
    contents.on("dom-ready", () => {
      if (child.isFullScreen() && !htmlFullScreen)
        style = contents
          .insertCSS(".audience-fullscreen { display: none !important; }")
          .catch(() => undefined);
    });
    child.on("leave-full-screen", () => {
      void style
        ?.then(
          (key) =>
            key && !contents.isDestroyed() && contents.removeInsertedCSS(key),
        )
        .catch(() => {});
      style = undefined;
    });
    // Native fullscreen doesn't have the browser's Escape shortcut.
    child.webContents.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        input.key === "Escape" &&
        child.isFullScreen() &&
        !htmlFullScreen
      ) {
        event.preventDefault();
        child.setFullScreen(false);
      }
    });
  }
  return () => {
    const next =
      child.isFullScreen() || htmlFullScreen
        ? { ...normal, fullScreen: true }
        : outputPlacement(child, screen);
    // Retain exact geometry through DPI rounding and missing displays.
    if (
      saved &&
      Object.keys(initial).every(
        (k) => k === "fullScreen" || initial[k] === next[k],
      )
    ) {
      if (
        Boolean(saved.fullScreen) === next.fullScreen ||
        !screen.getAllDisplays().some((d) => d.id === saved.displayId)
      )
        return;
      return { ...saved, fullScreen: next.fullScreen };
    }
    return next;
  };
}
// Starting the bundled page from did-navigate can deliver the previous
// server navigation's ERR_ABORTED to the new loadURL promise. In that case
// the identity handshake and startup timeout still determine readiness.
async function loadOfflinePage(contents, target, loaded, failed) {
  try {
    await contents.loadURL(target);
  } catch (error) {
    if (error.errno === -3 && error.url && error.url !== target) return;
    return failed();
  }
  loaded();
}

module.exports = {
  loadOfflinePage,
  enableReload,
  restoreBounds,
  outputKey,
  outputPlacement,
  restoreOutput,
};
