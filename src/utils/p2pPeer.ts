import { Peer, type PeerJSOption } from 'peerjs';

const PEER_OPTIONS: PeerJSOption = {
  debug: 0, // LogLevel.Disabled (el enum no se exporta en runtime)
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  },
};

/**
 * `Peer` tipa su segundo argumento como la clase `PeerOptions`, que peerjs solo declara en
 * su .d.ts (no se exporta en runtime y no se puede instanciar). `PeerJSOption` es su contrato
 * estructural real, así que esta es la única aserción necesaria y está acotada aquí.
 */
export function createPeer(id: string): Peer {
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment
  return new Peer(id, PEER_OPTIONS);
}
