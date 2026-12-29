const { Bonjour } = require("bonjour-service");
const { randomUUID } = require("node:crypto");
const net = require("node:net");
const os = require("node:os");
const type = "epsilon-slides";
function local(address, links) {
  if (!net.isIPv4(address)) return false;
  const number = (ip) =>
    ip.split(".").reduce((v, b) => (v << 8) + Number(b), 0);
  return links.some(
    (i) => ((number(address) ^ number(i.address)) & number(i.netmask)) === 0,
  );
}
class LocalSlides {
  constructor(
    notify,
    links = Object.values(os.networkInterfaces())
      .flat()
      .filter(
        (i) =>
          i.family === "IPv4" && !i.internal && i.netmask !== "255.255.255.255",
      ),
  ) {
    this.links = links;
    this.notify = notify;
    this.id = randomUUID();
    this.peers = new Map();
    this.connections = new Map();
    // Windows may otherwise send every announcement through a virtual adapter.
    this.networks = links.map((link) => {
      const mdns = new Bonjour(
        { interface: link.address, bind: "0.0.0.0" },
        () => this.fail(),
      );
      mdns.server.mdns.on("error", () => this.fail());
      return { link, mdns };
    });
  }
  emit(action, value, peer) {
    if (!this.closed) this.notify({ action, value, peer });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.refresh);
    for (const id of this.connections.keys()) this.drop(id);
    this.pending?.destroy();
    this.server?.close();
    for (const { mdns, browser } of this.networks) {
      browser?.stop();
      mdns.unpublishAll(() => mdns.destroy());
    }
  }
  fail() {
    this.emit("failed");
    this.close();
  }
  drop(id) {
    const client = this.connections.get(id);
    this.connections.delete(id);
    client?.socket.destroy();
  }
  attach(socket) {
    if (
      this.closed ||
      this.connections.size >= 8 ||
      !local(socket.remoteAddress, this.links)
    )
      return socket.destroy();
    const id = randomUUID();
    this.connections.set(id, { socket, sent: false });
    socket.setTimeout(0);
    socket.setKeepAlive(true, 5000);
    socket.setNoDelay(true);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (this.connections.delete(id)) this.emit("lost", undefined, id);
    });
    this.emit("connected", undefined, id);
    let buffer = "",
      received = false;
    socket.setEncoding("utf8");
    socket.on("data", (part) => {
      if (!this.connections.has(id)) return;
      buffer += part;
      if (received || buffer.length > 65536) return socket.destroy();
      if (!buffer.includes("\n")) return;
      try {
        const value = JSON.parse(buffer);
        if (typeof value !== "string" || !value.startsWith("v=0"))
          return socket.destroy();
        received = true;
        this.emit("signal", value, id);
      } catch {
        socket.destroy();
      }
    });
  }
  listHosts() {
    const details = {};
    for (const [id, peer] of this.peers)
      if (peer.labels) details[id] = peer.labels;
    if (!this.closed)
      this.notify({ action: "hosts", value: [...this.peers.keys()], details });
  }
  host(name, labels = {}) {
    const txt = {};
    for (const key of ["device", "username", "kind", "title"])
      if (typeof labels[key] === "string" && labels[key].length <= 201)
        txt[key] =
          Buffer.byteLength(labels[key]) <= 240
            ? labels[key]
            : labels[key].slice(0, 80);
    if (
      typeof name === "string" &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name)
    )
      this.id = name;
    if (!this.networks.length) return this.fail();
    this.server = net.createServer((socket) => this.attach(socket));
    this.server.on("error", () => this.fail());
    this.server.listen(0, "0.0.0.0", () => {
      if (this.closed) return;
      for (const { mdns } of this.networks) {
        const ad = mdns.publish({
          name: this.id,
          txt,
          type,
          port: this.server.address().port,
          host: "epsilon-" + this.id + ".local",
          probe: false,
          disableIPv6: true,
        });
        ad.on("error", () => this.fail());
      }
      this.emit("hosting", this.id);
    });
  }
  discover() {
    if (!this.networks.length) return this.fail();
    for (const network of this.networks) {
      network.browser = network.mdns.find({ type }, (service) => {
        if (
          this.closed ||
          !/^[-a-f0-9]{36}$/i.test(service.name) ||
          this.peers.size >= 32
        )
          return;
        const host = service.addresses?.find((ip) => local(ip, [network.link]));
        if (!host || service.port < 1024 || service.port > 65535) return;
        const { device, username, kind, title } = service.txt ?? {};
        const labels =
          typeof device === "string" && typeof username === "string"
            ? {
                device,
                username,
                kind,
                title: typeof title === "string" ? title : undefined,
              }
            : undefined;
        this.peers.set(service.name, { host, port: service.port, labels });
        this.listHosts();
      });
      network.browser.on("down", (service) => {
        this.peers.delete(service.name);
        this.listHosts();
      });
    }
    this.refresh = setInterval(() => {
      for (const { browser } of this.networks) {
        browser.expire();
        browser.update();
      }
    }, 5000);
  }
  action({ action, value, peer: id }) {
    if (this.closed) return;
    const key =
      id ??
      (this.connections.size === 1
        ? this.connections.keys().next().value
        : undefined);
    const client = this.connections.get(key);
    if (action === "drop") return this.drop(key);
    if (action === "join" && this.refresh && !this.pending) {
      const peer = this.peers.get(value);
      if (!peer) return this.fail();
      clearInterval(this.refresh);
      for (const { browser } of this.networks) browser.stop();
      const socket = (this.pending = net.connect(peer, () =>
        this.attach(socket),
      ));
      socket.on("error", () => {
        if (!this.connections.size) this.fail();
      });
      socket.setTimeout(8000, () => socket.destroy());
    }
    if (
      action === "signal" &&
      client &&
      !client.sent &&
      typeof value === "string" &&
      value.startsWith("v=0") &&
      value.length <= 32768
    ) {
      client.sent = true;
      client.socket.write(JSON.stringify(value) + "\n");
    }
  }
}
module.exports = { LocalSlides };
