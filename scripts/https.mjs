// A second, HTTPS door to the phantasma server. The plain-http address (http://localhost:5170) stays as it is — MCP
// clients and scripts keep using it, with no certificate to distrust — and this one forwards everything (pages, API,
// event streams, vite's HMR websocket) to it, with the same Host and Origin headers.
// Why: browsers only give WebCodecs (video decode, export) to secure pages. localhost is one; http://<lan-ip> is not.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import selfsigned from 'selfsigned';
import { ROOT } from './lib.mjs';

const lanAddresses = () =>
  Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4').map((a) => a.address);

/** a self-signed certificate for localhost and this machine's addresses, kept between runs so the browser's
 *  "proceed anyway" is needed once, not at every start; made again when the addresses change or it nears expiry */
async function certificate(hosts) {
  const file = path.join(ROOT, 'node_modules', '.cache', 'phantasma', 'https.json');
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (c.hosts.join() === hosts.join() && Date.now() < c.expires) return c;
  } catch { /* none yet */ }
  const days = 365;
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'phantasma' }], {
    days, keySize: 2048, algorithm: 'sha256',
    extensions: [{
      name: 'subjectAltName',
      altNames: hosts.map((h) => (net.isIP(h) ? { type: 7, ip: h } : { type: 2, value: h })),
    }],
  });
  const c = { hosts, key: pems.private, cert: pems.cert, expires: Date.now() + (days - 30) * 864e5 };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(c));
  return c;
}

/** listens on `port` (https) and forwards to localhost:`target` (http); `lan`: on every network, else this computer only.
 *  Resolves with the addresses it answers on. */
export async function startHttps(port, target, lan = true) {
  const hosts = ['localhost', '127.0.0.1', os.hostname(), ...lanAddresses()];
  const { key, cert } = await certificate(hosts);

  const server = https.createServer({ key, cert }, (req, res) => {
    const up = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on('error', (e) => { if (!res.headersSent) res.writeHead(502); res.end(String(e.message)); });
    res.on('close', () => up.destroy());
    req.pipe(up);
  });

  // websockets (vite's hot reload): replay the upgrade request on a plain socket to the http server, then join the two
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(target, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(lines.join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    const end = () => { socket.destroy(); up.destroy(); };
    up.on('error', end);
    socket.on('error', end);
    socket.on('close', end);
    up.on('close', end);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', resolve);
  });
  return { server, urls: ['localhost', ...(lan ? lanAddresses() : [])].map((h) => `https://${h}:${port}/`) };
}
