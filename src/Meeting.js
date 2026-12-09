/** 
 * Sits on top of MeshPeer, ensures one of the present attendees always has the meeting ID.
 * Allows a mesh P2P to behave like a psuedo-meeting. This is Hullo agnostic and framework agnostic.
 * 
 * Example
 * const meeting = new Meeting('hullo-1234');
 * meeting.on('open', () => {
 *   meeting.broadcast('Hello world!');
 *   const isHost = meeting.id === meeting.self.id;
 * })
 * meeting.on('data', (data, member) => {  
 *   console.log(data); // Hello world!
 * })
 */

import MeshPeer from './MeshPeer';

const HOST_CONNECT_TIMEOUT_MS = 4000;
const FAILOVER_RETRY_DELAY_MS = 1000;
const MAX_REJOIN_ATTEMPTS = 15;
const ICE_DISCONNECT_GRACE_MS = 5000;

export default class Meeting {
    id = null; // The meeting ID
    members = []; // An array of connections, including self
    self = null; // This instances MeshPeer
    _eventListeners = []; // Internal array of registered event listeners
    _rejoining = false;
    _rejoinAttempts = 0;
    _retryTimer = null;
    _connectTimeout = null;
    _iceTimers = new Map();

    constructor(meetingId) {
        this.id = meetingId;
        this._registerLifecycleHandlers();
        this._joinMeeting.call(this, meetingId);
    }

    on(event, callback) {
        this._eventListeners.push({event, callback})
    }

    broadcast(message) {
        this.members.forEach(member => {
            if (member !== this.self && member.open && member.send) {
                member.send(message)
            }
        })
    }

    _registerLifecycleHandlers() {
        if (typeof window === 'undefined' || !window.addEventListener) return;
        const cleanup = () => {
            this._clearTimers();
            if (this.self && !this.self.destroyed) {
                this.self.destroy();
            }
        };
        const onPageHide = (event) => {
            // Preserve connection if browser is placing the page in bfcache
            if (!event.persisted) {
                cleanup();
            }
        };
        const ensureSignalingConnected = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (this.self && !this.self.destroyed && this.self.disconnected) {
                try {
                    this.self.reconnect();
                } catch (err) {
                    console.warn('PeerJS signaling reconnect failed:', err);
                }
            }
        };

        window.addEventListener('beforeunload', cleanup);
        window.addEventListener('pagehide', onPageHide);
        window.addEventListener('focus', ensureSignalingConnected);
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', ensureSignalingConnected);
        }
    }

    _attachSignalingReconnect(peer) {
        peer.on('disconnected', () => {
            if (this.self !== peer || peer.destroyed) return;
            // Background tabs can lose the signaling WebSocket; reconnect automatically
            // without tearing down active WebRTC media/data connections.
            setTimeout(() => {
                if (this.self === peer && !peer.destroyed && peer.disconnected) {
                    try {
                        peer.reconnect();
                    } catch (err) {
                        console.warn('PeerJS signaling auto-reconnect failed:', err);
                    }
                }
            }, 500);
        });
    }

    _clearTimers() {
        if (this._retryTimer) {
            clearTimeout(this._retryTimer);
            this._retryTimer = null;
        }
        if (this._connectTimeout) {
            clearTimeout(this._connectTimeout);
            this._connectTimeout = null;
        }
        this._iceTimers.forEach(timer => clearTimeout(timer));
        this._iceTimers.clear();
    }

    _scheduleRejoin(delayMs) {
        if (this._rejoinAttempts >= MAX_REJOIN_ATTEMPTS) {
            console.error('Failed to rejoin or claim meeting host after maximum attempts.');
            this._rejoining = false;
            return;
        }
        this._clearTimers();
        this._rejoinAttempts += 1;
        this._retryTimer = setTimeout(() => {
            this._retryTimer = null;
            this._joinMeeting(this.id);
        }, delayMs);
    }

    _joinMeeting(meetingId) {
        this._clearTimers();
        const hostAttemptPeer = new MeshPeer(meetingId);
        this.self = hostAttemptPeer;
        this._attachSignalingReconnect(hostAttemptPeer);
        this._initConnectionListener(hostAttemptPeer);
        hostAttemptPeer.on('open', () => {
            if (this.self !== hostAttemptPeer) return;
            this._rejoining = false;
            this._rejoinAttempts = 0;
            if (!this.members.includes(hostAttemptPeer)) {
                this.members.push(hostAttemptPeer);
            }
            this._eventListeners.forEach(({event, callback}) => {
                if (event === 'open') callback(this);
            })
        })
        hostAttemptPeer.on('error', error => {
            if (this.self !== hostAttemptPeer) return;
            if (error.type === 'unavailable-id') {
                hostAttemptPeer.destroy();
                const guestPeer = new MeshPeer();
                this.self = guestPeer;
                this._attachSignalingReconnect(guestPeer);
                let hostConnected = false;

                const retryGuestConnect = () => {
                    if (this.self !== guestPeer || hostConnected) return;
                    this._clearTimers();
                    guestPeer.destroy();
                    this.members = [];
                    this._scheduleRejoin(FAILOVER_RETRY_DELAY_MS);
                };

                guestPeer.on('open', () => {
                    if (this.self !== guestPeer) return;
                    if (!this.members.includes(guestPeer)) {
                        this.members.push(guestPeer);
                    }
                    this._eventListeners.forEach(({event, callback}) => {
                        if (event === 'open') callback(this);
                    })
                    const connection = guestPeer.connect(meetingId);
                    this._connectTimeout = setTimeout(() => {
                        if (!hostConnected) {
                            console.warn('Host connection timed out, retrying host election...');
                            retryGuestConnect();
                        }
                    }, HOST_CONNECT_TIMEOUT_MS);
                    connection.on('open', () => {
                        if (this.self !== guestPeer) return;
                        hostConnected = true;
                        this._rejoining = false;
                        this._rejoinAttempts = 0;
                        this._clearTimers();
                        this._handleNewConnection(connection, guestPeer);
                    });
                })
                guestPeer.on('error', guestError => {
                    if (this.self !== guestPeer) return;
                    if (guestError.type === 'peer-unavailable' && !hostConnected) {
                        console.warn('Host peer unavailable, retrying host election...');
                        retryGuestConnect();
                    } else {
                        console.error(guestError)
                    }
                })
                this._initConnectionListener(guestPeer);
            } else {
                console.error(error)
            }
        })
    }

    _initConnectionListener(peer) {
        peer.on('connection', connection => {
            if (this.self !== peer) return;
            if (connection.open) {
                this._handleNewConnection(connection, peer);
            } else {
                connection.on('open', () => {
                    if (this.self !== peer) return;
                    this._handleNewConnection(connection, peer);
                });
            }
        })
    }

    _handleNewConnection(connection, ownerPeer) {
        if (this.self !== ownerPeer) return;
        if (this.members.includes(connection)) return;
        this.members.push(connection);
        this._eventListeners.forEach(({event, callback}) => {
            if (event === 'member-joined') callback(connection);
        })
        connection.on('data', data => {
            if (this.self !== ownerPeer) return;
            // TODO: Figure out how to filter out meshpeerjs messages within MeshPeer instead of Meeting
            if (typeof data !== 'string' || !data.startsWith('meshpeerjs-connections:')) {
                this._eventListeners.forEach(({event, callback}) => {
                    if (event === 'data') callback(data, connection);
                })
            }
        })

        let disconnectHandled = false;
        const clearIceTimer = () => {
            const timer = this._iceTimers.get(connection);
            if (timer) {
                clearTimeout(timer);
                this._iceTimers.delete(connection);
            }
        };

        const handleDisconnect = () => {
            clearIceTimer();
            if (disconnectHandled || this.self !== ownerPeer) return;
            disconnectHandled = true;
            if (connection.peer === this.id) {
                if (this._rejoining) return;
                this._rejoining = true;
                console.warn('Host left, establishing new host...')
                const remoteMembers = this.members.filter(member => member !== this.self);
                this.members = [];
                remoteMembers.forEach(member => {
                    this._eventListeners.forEach(({event, callback}) => {
                        if (event === 'member-left') callback(member);
                    })
                })
                ownerPeer.destroy();
                const jitterMs = 400 + Math.floor(Math.random() * 400);
                this._scheduleRejoin(jitterMs);
            } else {
                this.members = this.members.filter(member => member !== connection);
                this._eventListeners.forEach(({event, callback}) => {
                    if (event === 'member-left') callback(connection);
                })
            }
        };

        connection.on('close', handleDisconnect);
        connection.on('iceStateChanged', state => {
            if (state === 'connected' || state === 'completed') {
                clearIceTimer();
            } else if (state === 'failed' || state === 'closed') {
                handleDisconnect();
            } else if (state === 'disconnected') {
                // 'disconnected' is often transient during tab/app switches; allow brief recovery
                // before tearing down the peer connection.
                if (!this._iceTimers.has(connection)) {
                    const timer = setTimeout(() => {
                        this._iceTimers.delete(connection);
                        const currentState = connection.peerConnection?.iceConnectionState;
                        if (!currentState || currentState === 'disconnected' || currentState === 'failed' || currentState === 'closed') {
                            handleDisconnect();
                        }
                    }, ICE_DISCONNECT_GRACE_MS);
                    this._iceTimers.set(connection, timer);
                }
            }
        });
    }
}
