// Red PeerJS simulada en memoria: implementa solo la parte de la API de `Peer`/`DataConnection`
// que usa P2PRoomManager. Permite probar el transporte P2P (enlace, spoofing, desconexiones,
// migración de host) sin WebRTC ni servidor de señalización.

class Emitter {
  #handlers = new Map();
  on(event, fn) {
    const list = this.#handlers.get(event) ?? [];
    list.push(fn);
    this.#handlers.set(event, list);
    return this;
  }
  emit(event, ...args) {
    for (const fn of this.#handlers.get(event) ?? []) fn(...args);
  }
}

/** @param {() => void} fn */
const defer = (fn) => void setImmediate(fn);

export class FakeConn extends Emitter {
  constructor(peer) {
    super();
    this.peer = peer; // id del extremo remoto, como en PeerJS
    this.open = false;
    this.other = null;
    this.sent = [];
  }
  send(data) {
    this.sent.push(data);
    const payload = structuredClone(data);
    const target = this.other;
    defer(() => {
      if (target?.open) target.emit('data', payload);
    });
  }
  close() {
    if (!this.open) return;
    this.open = false;
    const other = this.other;
    defer(() => {
      this.emit('close');
      if (other?.open) {
        other.open = false;
        other.emit('close');
      }
    });
  }
}

export class FakeNetwork {
  peers = new Map();
}

export class FakePeer extends Emitter {
  constructor(network, id, { failWith } = {}) {
    super();
    this.network = network;
    this.id = id;
    this.destroyed = false;
    this.conns = new Set();
    defer(() => {
      if (this.destroyed) return;
      if (failWith) {
        this.emit('error', { type: failWith });
        return;
      }
      if (network.peers.has(id)) {
        this.emit('error', { type: 'unavailable-id' });
        return;
      }
      network.peers.set(id, this);
      this.emit('open', id);
    });
  }
  connect(remoteId) {
    const mine = new FakeConn(remoteId);
    this.conns.add(mine);
    defer(() => {
      const remote = this.network.peers.get(remoteId);
      if (this.destroyed || !remote || remote.destroyed) {
        this.emit('error', { type: 'peer-unavailable' });
        return;
      }
      const theirs = new FakeConn(this.id);
      mine.other = theirs;
      theirs.other = mine;
      remote.conns.add(theirs);
      remote.emit('connection', theirs);
      mine.open = theirs.open = true;
      theirs.emit('open');
      mine.emit('open');
    });
    return mine;
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.network.peers.get(this.id) === this) this.network.peers.delete(this.id);
    for (const c of this.conns) c.close();
  }
}

/** Crea un cliente "raw" (sin P2PRoomManager) para inyectar mensajes arbitrarios al host. */
export function rawGuest(
  network,
  hostPeerId,
  guestId = `raw-${Math.random().toString(36).slice(2)}`,
) {
  const peer = new FakePeer(network, guestId);
  const received = [];
  const ready = new Promise((resolve) => {
    peer.on('open', () => {
      const conn = peer.connect(hostPeerId);
      conn.on('data', (d) => received.push(d));
      conn.on('open', () => resolve(conn));
    });
  });
  return { peer, ready, received };
}
