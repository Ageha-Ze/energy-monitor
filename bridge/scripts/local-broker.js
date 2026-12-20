// Local MQTT broker (aedes) for offline development: TCP and WebSocket.
// Usage: node scripts/local-broker.js   (env: BROKER_TCP_PORT=1883, BROKER_WS_PORT=8080, BROKER_WS_PATH=/mqtt)
import net from 'node:net';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { Aedes } from 'aedes';
import { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';

// Adaptor WebSocket ke stream. mqtt.js mengirim satu paket sebagai banyak pesan WS kecil (satu per potongan);
// createWebSocketStream dari ws membuat aedes macet pada kasus itu, jadi pesan yang tiba bersamaan digabung.
function wsToStream(ws) {
  let pending = [];
  const stream = new Duplex({
    read() {},
    write(chunk, _enc, cb) { ws.send(chunk, cb); },
    final(cb) { ws.close(); cb(); },
    destroy(err, cb) { ws.terminate(); cb(err); },
  });
  ws.on('message', (data) => {
    pending.push(Buffer.isBuffer(data) ? data : Buffer.concat([].concat(data)));
    if (pending.length === 1) {
      setImmediate(() => {
        stream.push(Buffer.concat(pending));
        pending = [];
      });
    }
  });
  ws.on('close', () => stream.push(null));
  ws.on('error', (e) => stream.destroy(e));
  return stream;
}

function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
}

/**
 * Starts aedes with a TCP listener and (optionally) a WebSocket listener.
 * Port 0 picks a free port. Returns { tcpPort, wsPort, aedes, close() }.
 */
export async function startLocalBroker({ tcpPort = 1883, wsPort = 8080, wsPath = '/mqtt', host = '0.0.0.0', log = () => {} } = {}) {
  const aedes = await Aedes.createBroker();
  const tcpServer = net.createServer(aedes.handle);
  const sockets = new Set();
  tcpServer.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  const actualTcp = await listen(tcpServer, tcpPort, host);

  let httpServer = null;
  let wss = null;
  let actualWs = null;
  if (wsPort !== null && wsPort !== false) {
    httpServer = http.createServer((req, res) => {
      res.writeHead(426, { 'content-type': 'text/plain' });
      res.end(`MQTT over WebSocket at ${wsPath}\n`);
    });
    wss = new WebSocketServer({ server: httpServer, path: wsPath });
    wss.on('connection', (ws, req) => aedes.handle(wsToStream(ws), req));
    actualWs = await listen(httpServer, wsPort, host);
  }

  // Workaround for aedes 1.2: a retained publish is emitted after an async store, so a later
  // publish can be delivered first with a higher brokerCounter, and the per-client dedupe then
  // drops the retained one (e.g. QoS 0 retained status online followed by the boot event).
  // Dedupe only matters for multi-broker clusters, so disable it on this single local broker.
  aedes.on('client', (c) => {
    c.duplicates = new Proxy({}, { get: () => 0, set: () => true });
    log(`client connected ${c.id}`);
  });
  aedes.on('clientDisconnect', (c) => log(`client disconnected ${c.id}`));

  return {
    aedes,
    tcpPort: actualTcp,
    wsPort: actualWs,
    async close() {
      for (const s of sockets) s.destroy();
      if (wss) {
        for (const c of wss.clients) c.terminate();
        await new Promise((r) => wss.close(() => r()));
      }
      if (httpServer) await new Promise((r) => httpServer.close(() => r()));
      await new Promise((r) => tcpServer.close(() => r()));
      await new Promise((r) => aedes.close(() => r()));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const tcpPort = Number(process.env.BROKER_TCP_PORT ?? 1883);
  const wsPort = Number(process.env.BROKER_WS_PORT ?? 8080);
  const wsPath = process.env.BROKER_WS_PATH ?? '/mqtt';
  const verbose = /^(1|true)$/i.test(process.env.BROKER_VERBOSE ?? '');
  const broker = await startLocalBroker({
    tcpPort,
    wsPort,
    wsPath,
    log: verbose ? (m) => console.log(`${new Date().toISOString()} [broker] ${m}`) : () => {},
  });
  console.log(`[broker] aedes MQTT TCP  mqtt://localhost:${broker.tcpPort}`);
  console.log(`[broker] aedes MQTT WS   ws://localhost:${broker.wsPort}${wsPath}`);
  const stop = async () => {
    await broker.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
