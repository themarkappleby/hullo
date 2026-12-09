import Peer from 'peerjs';

/** Superset of PeerJS, with mesh networking capabilities
 * 
 * connections: An array of connections
 * eventListeners: An array of event listeners
 * 
 * broadcast: Sends a message to all connections
 * 
 * When a new peer connects to this instance, it automatically shares all known connections with the new peer.
 * When this instances connects to a new peer, it automatically listens for known connections to be shared (and connects to them if necessary).
 * 
 * TODO: Filter out meshpeerjs messages so that they're internal and not exposed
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
                const connectionsString = this.connections
                    .filter(c => c.open && c.peer !== connection.peer)
                    .map(c => c.peer)
                    .join(',')
                if (connectionsString) {
                    connection.on('open', () => {
                        connection.send(`meshpeerjs-connections:${connectionsString}`);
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
        if (!id || id === this.id || this.connections.find(c => c.peer === id)) return;
        const self = this;
        const connection = super.connect(id);
        // Creating a wrapped version of connection that filters out meshpeerjs messages seems to result in some of the connection Prototype methods not being copied over to the wrapped version (e.g. send).
        connection.on('data', (data) => {
            if (typeof data === 'string' && data.startsWith('meshpeerjs-connections:')) {
                const connections = data.split(':').pop().split(',').filter(Boolean)
                connections.forEach(peerId => {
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
