// HTTP static server + WebSocket rooms. One process serves the game and hosts online matches.
//   PORT=3000 node server/index.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';
import { DT } from '../shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATIC = { '/shared/': path.join(ROOT, 'shared'), '/': path.join(ROOT, 'public') };
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 200);
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rooms = new Map();

function newRoomId() {
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    if (!rooms.has(id)) return id;
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`ok ${rooms.size} rooms`); return; }
  const prefix = pathname.startsWith('/shared/') ? '/shared/' : '/';
  const base = STATIC[prefix];
  let rel = pathname.slice(prefix.length);
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(base, rel);
  if (!file.startsWith(base + path.sep) && file !== base) { res.writeHead(403); res.end(); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    fs.createReadStream(file).pipe(res);
  });
}

export function createServer() {
  const server = http.createServer(serveStatic);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('error', () => {}); // listen errors are re-emitted here; the http server's handler deals with them

  wss.on('connection', (ws) => {
    let room = null, seat = -1;
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', c: msg.c })); return; }
      if (msg.t === 'hello') {
        if (room) return;
        let r;
        if (typeof msg.room === 'string' && msg.room) {
          r = rooms.get(msg.room.toUpperCase());
          if (!r) { ws.send(JSON.stringify({ t: 'error', code: 'no-room', msg: 'That match link has expired or never existed.' })); return; }
        } else {
          if (rooms.size >= MAX_ROOMS) { ws.send(JSON.stringify({ t: 'error', code: 'full', msg: 'Server is busy, try again shortly.' })); return; }
          r = new Room(newRoomId());
          rooms.set(r.id, r);
        }
        const res = r.join(ws, typeof msg.token === 'string' ? msg.token : null);
        if (!res) { ws.send(JSON.stringify({ t: 'error', code: 'room-full', msg: 'This match already has two players.' })); return; }
        room = r; seat = res.seat;
        ws.send(JSON.stringify({ t: 'joined', room: r.id, seat, token: res.token }));
        if (r.state === 'playing') ws.send(JSON.stringify({ t: 'start', setup: r.match.setupInfo(), seat, resumed: true }));
        else if (r.state === 'ended') ws.send(JSON.stringify({ t: 'end', reason: 'fulltime', summary: r.summary, setup: r.match && r.match.setupInfo() }));
        r.sendLobby();
        return;
      }
      if (room) room.onMessage(seat, msg);
    });
    ws.on('close', () => { if (room && room.seats[seat] && room.seats[seat].ws === ws) room.leave(seat); });
  });

  // Fixed 60 Hz simulation for every active room.
  const stepMs = DT * 1000;
  let last = performance.now(), acc = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    acc += now - last; last = now;
    let n = 0;
    while (acc >= stepMs && n < 6) {
      acc -= stepMs; n++;
      for (const r of rooms.values()) r.tick();
    }
    if (n === 6) acc = 0;
  }, 5);

  // Housekeeping: drop dead sockets and idle rooms.
  const sweep = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
    const now = Date.now();
    for (const [id, r] of rooms) {
      const idle = now - r.lastActive;
      if ((r.empty && idle > 120_000) || idle > 3 * 3600_000) rooms.delete(id);
    }
  }, 15_000);

  server.on('close', () => { clearInterval(loop); clearInterval(sweep); });
  return { server, wss, rooms };
}

// Opens the game in the default browser (used by the double-click launchers via --open).
function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch { /* no browser to open */ }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fixed = !!process.env.PORT; // with PORT set (hosting), never move to another port
  const first = Number(process.env.PORT || 3000);
  const { server } = createServer();
  const tryListen = (port, triesLeft) => {
    const onError = (e) => {
      server.off('listening', onListening);
      if (e.code === 'EADDRINUSE' && !fixed && triesLeft > 0) { tryListen(port + 1, triesLeft - 1); return; }
      console.error(e.code === 'EADDRINUSE'
        ? `Port ${port} is already in use. Is Final Third already running in another window?` : `Could not start: ${e.message}`);
      process.exit(1);
    };
    const onListening = () => {
      server.off('error', onError);
      const url = `http://localhost:${port}`;
      console.log(`Final Third is running. Open ${url} in your browser.`);
      const lan = Object.values(os.networkInterfaces()).flat()
        .filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => `http://${n.address}:${port}`);
      if (lan.length) console.log(`Friends on the same Wi-Fi can open: ${lan.join('  or  ')}`);
      console.log('Keep this window open while you play. Press Ctrl+C to stop.');
      if (process.argv.includes('--open')) openBrowser(url);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port);
  };
  tryListen(first, 10);
}
