import Peer from 'peerjs';

const MESH_CONNECTIONS_PREFIX = 'meshpeerjs-connections:';
const MAX_MESH_PEERS = 16;
const PEER_ID_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;

function isValidPeerId(id) {
    return typeof id === 'string' && PEER_ID_PATTERN.test(id);
}

/** Superset of PeerJS, with mesh networking capabilities
 * 
 * connections: An array of connections
 * eventListeners: An array of event listeners
 * 
 * broadcast: Sends a message to all connections
 * 
 * When a new peer connects to this instance, it automatically shares all known connections with the new peer.
 * When this instances connects to a new peer, it automatically listens for known connections to be shared (and connects to them if necessary).
 */

export default class MeshPeer extends Peer {
    connections = [];
    eventListeners = [];

    constructor(options) {
        super(options);
        this.connections = [];
    }

    on(event, callback) {
        this.eventListeners.push({event, callback})
        if (event === 'connection') {
            super.on('connection', connection => {
                if (
                    !isValidPeerId(connection?.peer) ||
                    this.connections.length >= MAX_MESH_PEERS
                ) {
                    try { connection?.close(); } catch (_) {}
                    return;
                }
                const connectionsString = this.connections
                    .filter(c => c.open && c.peer !== connection.peer && isValidPeerId(c.peer))
                    .slice(0, MAX_MESH_PEERS)
                    .map(c => c.peer)
                    .join(',')
                if (connectionsString) {
                    connection.on('open', () => {
                        connection.send(`${MESH_CONNECTIONS_PREFIX}${connectionsString}`);
                    })
                }
                this.connections.push(connection);
                connection.on('close', () => {
                    this.connections = this.connections.filter(c => c !== connection);
                });
                callback(connection);
            })
        } else {
            super.on(event, callback);
        }
    }

    broadcast(message) {
        this.connections.forEach(connection => {
            if (connection.open) {
                connection.send(message)
            }
        })
    }

    connect(id) {
        if (
            !isValidPeerId(id) ||
            id === this.id ||
            this.connections.length >= MAX_MESH_PEERS ||
            this.connections.find(c => c.peer === id)
        ) {
            return;
        }
        const self = this;
        const connection = super.connect(id);
        // Creating a wrapped version of connection that filters out meshpeerjs messages seems to result in some of the connection Prototype methods not being copied over to the wrapped version (e.g. send).
        connection.on('data', (data) => {
            if (typeof data === 'string' && data.startsWith(MESH_CONNECTIONS_PREFIX)) {
                const rawList = data.slice(MESH_CONNECTIONS_PREFIX.length);
                const peerIds = rawList
                    .split(',')
                    .filter(isValidPeerId)
                    .slice(0, MAX_MESH_PEERS);
                peerIds.forEach(peerId => {
                    if (self.connections.length >= MAX_MESH_PEERS) return;
                    const innerConnection = self.connect(peerId)
                    innerConnection?.on('open', () => {
                        this.eventListeners.forEach(({event, callback}) => {
                            if (event === 'connection') callback(innerConnection)
                        })
                    })
                })
            }
        })
        connection.on('close', () => {
            this.connections = this.connections.filter(c => c !== connection);
        });
        this.connections.push(connection);
        return connection;
    }
}
