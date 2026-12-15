// Thin WebSocket client with seat-token reconnects.
import { session } from './store.js';

export class Net {
  constructor(handlers) {
    this.h = handlers;
    this.ws = null;
    this.room = null;
    this.token = null;
    this.closedByUser = false;
    this.retries = 0;
    this.rtt = 0;
    this.pingTimer = null;
  }

  static available() { return location.protocol === 'http:' || location.protocol === 'https:'; }

  url() { return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`; }

  connect(room = null) {
    this.closedByUser = false;
    this.room = room;
    if (room) this.token = session.get(`ft.token.${room}`);
    this.open();
  }

  open() {
    let ws;
    try { ws = new WebSocket(this.url()); } catch (e) { this.h.onError?.('Could not reach the game server.'); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      ws.send(JSON.stringify({ t: 'hello', room: this.room, token: this.token }));
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ t: 'ping', c: performance.now() }), 2000);
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') { const r = performance.now() - m.c; this.rtt = this.rtt ? this.rtt * 0.7 + r * 0.3 : r; return; }
      if (m.t === 'joined') {
        this.room = m.room; this.token = m.token;
        session.set(`ft.token.${m.room}`, m.token);
      }
      this.h.onMessage?.(m);
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.closedByUser) return;
      if (this.room && this.retries < 6) {
        this.retries++;
        this.h.onStatus?.(`Connection lost — reconnecting (${this.retries})…`);
        setTimeout(() => this.open(), 600 * this.retries);
      } else {
        this.h.onError?.(this.room ? 'Lost connection to the match.' : 'Could not reach the game server. Online play needs the Node server running (see README).');
      }
    };
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  close() {
    this.closedByUser = true;
    clearInterval(this.pingTimer);
    if (this.ws) try { this.ws.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}
