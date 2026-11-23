import http from "node:http";
import { BlockList } from "node:net";
import { writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function createDevicePreview({
  upstream = "http://127.0.0.1:3002",
  allowedSubnet,
}) {
  const target = new URL(upstream);
  if (
    target.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
  )
    throw new Error("The device preview must proxy a loopback HTTP server");
  const clients = new BlockList();
  if (allowedSubnet) {
    const [network, bits] = allowedSubnet.split("/");
    clients.addSubnet(network, Number(bits), "ipv4");
  }
  const server = http.createServer(async (req, res) => {
    if (allowedSubnet && !clients.check(req.socket.remoteAddress, "ipv4")) {
      res.writeHead(403);
      res.end("This test is limited to the approved local subnet");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const address = server.address();
    const expected = `${address.address}:${address.port}`;
    if (req.headers.host !== expected) {
      res.writeHead(403);
      res.end("Use the preview IP address shown on the computer");
      return;
    }
    const pathname = new URL(req.url, "http://" + expected).pathname;
    const slidesPath =
      /^\/api\/slides\/(?:auth\/(?:register|login|logout|me)|themes(?:\/[0-9a-f-]{36})?|services\/[0-9a-f-]{36}(?:\/(?:live|items\/[0-9a-f-]{36}|plan-items(?:\/[0-9a-f-]{36})?|plan-order))?|output\/[0-9a-f-]{36})$/.test(
        pathname,
      );
    const mediaPath =
      /^\/api\/media(?:\/folders|\/assets(?:\/[0-9a-f-]{36}\/content)?)?$/.test(
        pathname,
      );
    const peoplePath =
      /^\/api\/(?:auth\/(?:status|register|login|logout|me)|people(?:\/(?:users(?:\/[0-9a-f-]{36}(?:\/memberships)?)?|groups(?:\/[0-9a-f-]{36}(?:\/roles)?)?|roles\/[0-9a-f-]{36}))?)$/.test(
        pathname,
      );
    const authenticatedPath = slidesPath || mediaPath || peoplePath;
    if (!["GET", "HEAD"].includes(req.method) && !authenticatedPath) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({ message: "This device connection is read-only" }),
      );
      return;
    }
    if (pathname === "/api/runtime") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        req.method === "HEAD" ? undefined : JSON.stringify({ readOnly: true }),
      );
      return;
    }
    // Restrict the proxy to library reads and built frontend assets, with a fixed upstream.
    if (!(
      pathname === "/" ||
      pathname === "/manifest.webmanifest" ||
      pathname === "/sw.js" ||
      pathname === "/index.html" ||
      /^\/api\/chart-preferences\/services\/[0-9a-f-]{36}$/.test(pathname) ||
      /^\/icons\/(?:icon-192|icon-512|maskable-512|apple-touch-icon)\.png$/.test(
        pathname,
      ) ||
      pathname === "/icons/epsilon.svg" ||
      pathname === "/api/service-types" ||
      /^\/(?:songs(?:\/[0-9a-f-]{36})?|(?:plans|planning)(?:\/services\/[0-9a-f-]{36})?|(?:charts|music-stand)(?:\/services\/[0-9a-f-]{36})?(?:\/settings)?|slides(?:\/services\/[0-9a-f-]{36})?(?:\/(?:settings|audience|confidence|themes(?:\/[0-9a-f-]{36})?))?|(?:people|admin|media|settings|account))\/?$/.test(
        pathname,
      ) ||
      slidesPath ||
      peoplePath ||
      /^\/api\/media(?:\/folders|\/assets(?:\/[0-9a-f-]{36}\/content)?)?$/.test(
        pathname,
      ) ||
      /^\/assets\/(?:pdfjs\/(?:cmaps|standard_fonts|wasm|iccs)\/)?[A-Za-z0-9_.-]+$/.test(
        pathname,
      ) ||
      /^\/api\/(health|services(?:\/[0-9a-f-]{36})?|songs(?:\/[0-9a-f-]{36})?|resources\/[0-9a-f-]{36})$/.test(
        pathname,
      )
    )) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const proxy = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: req.url,
        method: req.method,
        headers: {
          host: target.host,
          ...(req.headers.range ? { range: req.headers.range } : {}),
          ...(req.headers.cookie
            ?.split(";")
            .map((s) => s.trim())
            .find((s) => s.startsWith("church_session="))
            ? {
                cookie: req.headers.cookie
                  .split(";")
                  .map((s) => s.trim())
                  .find((s) => s.startsWith("church_session=")),
              }
            : {}),
          ...(req.headers.authorization
            ? { authorization: req.headers.authorization }
            : {}),
          ...(authenticatedPath && req.headers["content-type"]
            ? { "content-type": req.headers["content-type"] }
            : {}),
          ...(authenticatedPath && req.headers["content-length"]
            ? { "content-length": req.headers["content-length"] }
            : authenticatedPath && req.method === "DELETE"
              ? { "transfer-encoding": "chunked" }
              : {}),
        },
      },
      (response) => {
        if (
          /^\/api\/(?:slides\/)?auth\//.test(pathname) &&
          response.headers["set-cookie"]
        )
          res.setHeader("Set-Cookie", response.headers["set-cookie"]);
        for (const name of [
          "content-type",
          "content-length",
          "content-disposition",
          "content-security-policy",
          "content-range",
          "accept-ranges",
        ])
          if (response.headers[name])
            res.setHeader(name, response.headers[name]);
        if (
          mediaPath &&
          pathname.endsWith("/content") &&
          response.headers["cache-control"]
        )
          res.setHeader("Cache-Control", response.headers["cache-control"]);
        res.writeHead(response.statusCode ?? 502);
        response.pipe(res);
        response.on("error", () => res.destroy());
      },
    );
    proxy.setTimeout(30000, () => proxy.destroy());
    proxy.on("error", () => {
      if (!res.headersSent) {
        res.writeHead(502);
        res.end("The music-library preview is unavailable on the computer");
      } else res.destroy();
    });
    res.on("close", () => proxy.destroy());
    if (authenticatedPath && !["GET", "HEAD"].includes(req.method))
      req.pipe(proxy);
    else proxy.end();
  });
  const upgraded = new Set();
  server.on("upgrade", (req, socket, head) => {
    const expected = `${server.address().address}:${server.address().port}`;
    const origin = req.headers.origin;
    const allowedOrigin = !origin || origin === `http://${expected}`;
    if (
      (allowedSubnet && !clients.check(req.socket.remoteAddress, "ipv4")) ||
      req.headers.host !== expected ||
      !allowedOrigin
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    if (req.url !== "/api/slides/socket") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    // Fixed loopback upstream, one explicit WebSocket route. Tokens travel in
    // the initial WebSocket frame, never in URL query strings or access logs.
    const proxy = http.request({
      hostname: target.hostname,
      port: target.port || 80,
      path: "/api/slides/socket",
      method: "GET",
      headers: {
        host: req.headers.host,
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-key": req.headers["sec-websocket-key"],
        "sec-websocket-version": req.headers["sec-websocket-version"],
        ...(origin ? { origin } : {}),
      },
    });
    upgraded.add(socket);
    socket.on("error", () => proxy.destroy());
    socket.on("close", () => {
      upgraded.delete(socket);
      proxy.destroy();
    });
    proxy.setTimeout(10000, () => proxy.destroy());
    proxy.on("upgrade", (response, upstreamSocket, upstreamHead) => {
      proxy.setTimeout(0);
      upstreamSocket.setTimeout(0);
      socket.setTimeout(0);
      upstreamSocket.on("error", () => socket.destroy());
      upstreamSocket.on("close", () => socket.destroy());
      socket.on("close", () => upstreamSocket.destroy());
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\n" +
          response.rawHeaders.reduce(
            (headers, value, index) =>
              headers + value + (index % 2 ? "\r\n" : ": "),
            "",
          ) +
          "\r\n",
      );
      if (upstreamHead.length) socket.write(upstreamHead);
      if (head.length) upstreamSocket.write(head);
      socket.pipe(upstreamSocket);
      upstreamSocket.pipe(socket);
    });
    proxy.on("response", (response) => {
      response.resume();
      socket.end(
        `HTTP/1.1 ${response.statusCode} Upgrade rejected\r\nConnection: close\r\n\r\n`,
      );
    });
    proxy.on("error", () => socket.destroy());
    proxy.end();
  });
  server.on("close", () => {
    for (const socket of upgraded) socket.destroy();
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const host = process.env.DEVICE_HOST;
  if (!host || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))
    throw new Error(
      "Set DEVICE_HOST to this computer's private LAN IPv4 address",
    );
  const port = Number(process.env.DEVICE_PORT ?? 3003);
  const server = createDevicePreview({
    upstream: process.env.DEVICE_UPSTREAM,
    allowedSubnet:
      process.env.DEVICE_SUBNET ??
      (() => {
        throw new Error(
          "Set DEVICE_SUBNET to the approved IPv4 subnet, for example 192.168.0.0/24",
        );
      })(),
  });
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, async () => {
    const url = `http://${host}:${port}`;
    await mkdir("work", { recursive: true });
    await writeFile(
      "work/device-preview-access.json",
      JSON.stringify(
        {
          url,
          authentication:
            "none for library reads; operator sign-in for slides controls",
          readOnly: true,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log(
      `iPad test: ${url}\nLocal-network test. Library is read-only; slides controls require an operator sign-in. Stop this process to end access.`,
    );
  });
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => server.close());
}
