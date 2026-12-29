const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { LocalSlides } = require("./lan.cjs");

test("a LAN signaling socket exchanges one description each way and rejects further messages", async (t) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const events = [];
  const host = new LocalSlides(
    (event) => events.push(event),
    [{ address: "127.0.0.1", netmask: "255.0.0.0" }],
  );
  t.after(() => {
    host.close();
    host.close();
  });
  server.on("connection", (s) => host.attach(s));
  const remote = net.connect(server.address().port, "127.0.0.1");
  t.after(() => remote.destroy());
  await once(server, "connection");
  assert.equal(events[0].action, "connected");
  const offer = "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n";
  host.action({ action: "signal", value: offer });
  const [data] = await once(remote, "data");
  assert.equal(JSON.parse(data.toString()), offer);
  const socket = host.connections.get(events[0].peer).socket;
  const signal = once(socket, "data");
  remote.write(JSON.stringify(offer) + "\n");
  await signal;
  assert.equal(events[1].value, offer);
  const closed = once(socket, "close");
  remote.write('"next"\n');
  await closed;
  assert.deepEqual(
    events.map((e) => e.action),
    ["connected", "signal", "lost"],
  );
});
test("discovery never connects to an address supplied by the web view", () => {
  const events = [];
  const client = new LocalSlides((e) => events.push(e));
  client.discover();
  client.action({ action: "join", value: "127.0.0.1" });
  assert.equal(client.closed, true);
  assert.equal(events.at(-1).action, "failed");
});

test("signaling and disconnects are isolated per controller", async (t) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const events = [];
  const host = new LocalSlides(
    (e) => events.push(e),
    [{ address: "127.0.0.1", netmask: "255.0.0.0" }],
  );
  server.on("connection", (socket) => host.attach(socket));
  t.after(() => {
    host.close();
    server.close();
  });
  async function connect() {
    const client = net.connect(server.address().port, "127.0.0.1");
    t.after(() => client.destroy());
    await once(server, "connection");
    return client;
  }
  const one = await connect(),
    two = await connect();
  const [a, b] = events.map((e) => e.peer);
  assert.notEqual(a, b);
  host.action({ action: "signal", peer: b, value: "v=0 second" });
  assert.equal(
    JSON.parse((await once(two, "data"))[0].toString()),
    "v=0 second",
  );
  host.action({ action: "drop", peer: b });
  await once(two, "close");
  host.action({ action: "signal", peer: a, value: "v=0 first" });
  assert.equal(
    JSON.parse((await once(one, "data"))[0].toString()),
    "v=0 first",
  );
});
