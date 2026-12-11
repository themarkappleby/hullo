import HulloMeeting from './HulloMeeting';

const MOVE_DATA_FLAG = 'm';
const SCREEN_START_PREFIX = 's1,';
const SCREEN_STOP_PREFIX = 's0,';
const SCREEN_CALL_META = { type: 'screen' };
const CALL_GLARE_DELAY_MS = 1200;
const CALL_MEMBERSHIP_GRACE_MS = 400;
const MAX_DATA_MESSAGE_LENGTH = 256;

export default class HulloParticipant {
    id = null;
    stream = null;
    meeting = null;
    events = [];
    isLocal = false;
    position = [0, 0, 0];
    rotation = [0, 0, 0];
    _mediaCalls = new Map(); // peerId -> MediaConnection (camera/mic)
    _remoteStreams = new Map(); // peerId -> MediaStream
    _pendingCallTimers = new Map(); // peerId -> timeoutId
    _screenStream = null;
    _outgoingScreenCalls = new Map(); // peerId -> MediaConnection
    _incomingScreenCall = null;
    _activeScreenSharerId = null;
    _recoveringAudio = false;

    constructor(stream, meetingCode = null) {
        this.stream = stream;
        this.meeting = new HulloMeeting(meetingCode);
        this._ready = new Promise((resolve) => {
            this.meeting.on('open', () => {
                this.id = this.meeting.self.id;
                this._clearMediaCalls();
                this._setupCallHandlers();
                resolve();
            });
        });
        this._initData();
        this._initMedia();
        this._registerRecoveryHandlers();
    }

    initPeer() {
        return this._ready;
    }

    on(event, cb) {
        this.events.push({ event, cb });
    }

    _emit(eventName, payload) {
        this.events.forEach(({ event, cb }) => {
            if (event === eventName) cb(payload);
        });
    }

    broadcast(message) {
        this.meeting.broadcast(message);
    }

    _isKnownMeetingMember(peerId) {
        if (!peerId || typeof peerId !== 'string') return false;
        return this.meeting.members.some(
            (member) => member && member !== this.meeting.self && member.peer === peerId
        );
    }

    _initData() {
        this.meeting.on('data', (data, connection) => {
            const senderId = connection?.peer;
            if (
                !senderId ||
                typeof data !== 'string' ||
                !data.length ||
                data.length > MAX_DATA_MESSAGE_LENGTH
            ) {
                return;
            }
            if (data[0] === MOVE_DATA_FLAG) {
                const payload = data.substring(1);
                // Always bind updates to the authenticated connection.peer, never a spoofable payload ID
                this._emit('recieve_location_data', { senderId, payload });
            } else if (data.startsWith(SCREEN_START_PREFIX)) {
                if (senderId !== this.id) {
                    // Another verified meeting member took over the TV screen
                    if (this._screenStream) {
                        this.stopScreenShare({ broadcast: false });
                    }
                    this._activeScreenSharerId = senderId;
                }
            } else if (data.startsWith(SCREEN_STOP_PREFIX)) {
                // Only the active sharer can stop their own screen share
                if (this._activeScreenSharerId === senderId) {
                    this._clearIncomingScreenCall(senderId);
                }
            }
        });
    }

    _initMedia() {
        this.meeting.on('member-joined', (member) => {
            this._scheduleOrCallMember(member);
            // Send active local screen share to late-joining peers
            if (this._screenStream && member?.peer && member.peer !== this.meeting.self?.id) {
                this._sendScreenToPeer(member.peer);
                if (member.open && member.send && this.id) {
                    member.send(`${SCREEN_START_PREFIX}${this.id}`);
                }
            }
        });

        this.meeting.on('member-left', (member) => {
            if (!member || member === this.meeting.self) return;
            const peerId = member.peer;
            if (!peerId) return;
            this._cleanupPeerMedia(peerId);
            this._cleanupOutgoingScreenCall(peerId);
            if (this._activeScreenSharerId === peerId) {
                this._clearIncomingScreenCall(peerId);
            }
            this._emit('stream_inactive', peerId);
        });
    }

    _registerRecoveryHandlers() {
        if (typeof window === 'undefined') return;
        const onReturnFocus = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            // Small delay lets browser/OS finish restoring audio devices & WebRTC transport
            setTimeout(() => {
                this.recoverMediaConnections();
            }, 350);
        };
        window.addEventListener('focus', onReturnFocus);
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onReturnFocus);
        }
    }

    async _ensureLocalAudioTrackLive() {
        if (!this.stream || this._recoveringAudio) return;
        const audioTracks = this.stream.getAudioTracks();
        const hasLiveAudio = audioTracks.some((t) => t.readyState === 'live');
        if (hasLiveAudio) return;

        if (!navigator.mediaDevices?.getUserMedia) return;
        this._recoveringAudio = true;
        try {
            const freshAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const newTrack = freshAudioStream.getAudioTracks()[0];
            if (!newTrack) return;

            audioTracks.forEach((oldTrack) => {
                this.stream.removeTrack(oldTrack);
                oldTrack.stop();
            });
            this.stream.addTrack(newTrack);

            // Hot-swap the recovered mic track on every active WebRTC peer connection
            this._mediaCalls.forEach((call) => {
                const pc = call.peerConnection;
                if (!pc) return;
                const audioSender = pc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
                if (audioSender) {
                    audioSender.replaceTrack(newTrack).catch((err) => {
                        console.warn('Failed to replace audio track on peer connection:', err);
                    });
                }
            });
        } catch (err) {
            console.warn('Could not re-acquire microphone after focus change:', err);
        } finally {
            this._recoveringAudio = false;
        }
    }

    async recoverMediaConnections() {
        if (!this.meeting?.self || this.meeting.self.destroyed) return;
        await this._ensureLocalAudioTrackLive();

        // Verify each connected member still has an active media call and live remote audio track
        this.meeting.members.forEach((member) => {
            if (!member || member === this.meeting.self || !member.peer) return;
            const peerId = member.peer;
            if (this._pendingCallTimers.has(peerId)) return;
            const existingCall = this._mediaCalls.get(peerId);
            const remoteStream = this._remoteStreams.get(peerId);
            const pcState = existingCall?.peerConnection?.iceConnectionState;
            const hasLiveRemoteAudio = remoteStream
                ? remoteStream.getAudioTracks().some((t) => t.readyState === 'live')
                : false;

            const callBroken =
                !existingCall ||
                !existingCall.open ||
                pcState === 'failed' ||
                pcState === 'closed' ||
                !hasLiveRemoteAudio;

            if (callBroken) {
                this._callMember(member, { force: true });
            }
        });
    }

    _clearMediaCalls() {
        this._pendingCallTimers.forEach((t) => clearTimeout(t));
        this._pendingCallTimers.clear();
        this._mediaCalls.forEach((call) => {
            try { call.close(); } catch (_) {}
        });
        this._mediaCalls.clear();
        this._remoteStreams.clear();
    }

    _cleanupPeerMedia(peerId) {
        const timer = this._pendingCallTimers.get(peerId);
        if (timer) {
            clearTimeout(timer);
            this._pendingCallTimers.delete(peerId);
        }
        const call = this._mediaCalls.get(peerId);
        if (call) {
            this._mediaCalls.delete(peerId);
            try { call.close(); } catch (_) {}
        }
        this._remoteStreams.delete(peerId);
    }

    _setupCallHandlers() {
        const peer = this.meeting.self;
        peer.on('error', (error) => {
            if (
                error.type === 'unavailable-id' ||
                error.type === 'peer-unavailable' ||
                error.type === 'disconnected' ||
                error.type === 'network'
            ) {
                console.warn('Recoverable PeerJS error:', error.type, error);
                return;
            }
            console.error(error);
            if (
                window.confirm(
                    'A connection error occurred. Attempting to connect again will often fix this problem. Please try again.'
                )
            ) {
                window.location.href = '/';
            }
        });

        const acceptVerifiedCall = (call) => {
            if (call.metadata?.type === SCREEN_CALL_META.type) {
                this._handleIncomingScreenCall(call);
                return;
            }
            this._attachMediaCall(call, { answer: true });
        };

        peer.on('call', (call) => {
            if (!call?.peer || call.peer === this.id) {
                try { call?.close(); } catch (_) {}
                return;
            }
            if (this._isKnownMeetingMember(call.peer)) {
                acceptVerifiedCall(call);
                return;
            }
            // Brief grace window in case an authorized peer's media call arrives right before
            // their data channel finishes opening; reject unknown callers without answering.
            setTimeout(() => {
                if (this.meeting?.self === peer && this._isKnownMeetingMember(call.peer)) {
                    acceptVerifiedCall(call);
                } else {
                    console.warn('Rejected media call from unverified peer:', call.peer);
                    try { call.close(); } catch (_) {}
                }
            }, CALL_MEMBERSHIP_GRACE_MS);
        });
    }

    _scheduleOrCallMember(member) {
        const peerId = member?.peer;
        const selfId = this.meeting.self?.id;
        if (!peerId || !selfId || peerId === selfId) return;

        // Deterministic tie-break prevents simultaneous duplicate glare calls
        if (selfId < peerId) {
            this._callMember(member);
        } else {
            const existingTimer = this._pendingCallTimers.get(peerId);
            if (existingTimer) clearTimeout(existingTimer);
            const timer = setTimeout(() => {
                this._pendingCallTimers.delete(peerId);
                if (!this._mediaCalls.has(peerId)) {
                    this._callMember(member);
                }
            }, CALL_GLARE_DELAY_MS);
            this._pendingCallTimers.set(peerId, timer);
        }
    }

    _callMember(member, { force = false } = {}) {
        const peerId = member?.peer;
        const self = this.meeting.self;
        if (!peerId || !self || self.destroyed || peerId === self.id) {
            return;
        }
        if (!force && this._mediaCalls.has(peerId)) {
            return;
        }
        if (force) {
            this._cleanupPeerMedia(peerId);
        }
        const call = self.call(peerId, this.stream);
        if (call) {
            this._attachMediaCall(call, { answer: false });
        }
    }

    _attachMediaCall(call, { answer }) {
        const peerId = call.peer;
        const pendingTimer = this._pendingCallTimers.get(peerId);
        if (pendingTimer) {
            clearTimeout(pendingTimer);
            this._pendingCallTimers.delete(peerId);
        }

        const prevCall = this._mediaCalls.get(peerId);
        if (prevCall && prevCall !== call) {
            try { prevCall.close(); } catch (_) {}
        }
        this._mediaCalls.set(peerId, call);

        if (answer) {
            call.answer(this.stream);
        }

        call.on('stream', (remoteStream) => {
            if (this._mediaCalls.get(peerId) !== call) return;
            this._remoteStreams.set(peerId, remoteStream);
            this._emitStream(remoteStream, peerId, call);
        });

        call.on('close', () => {
            if (this._mediaCalls.get(peerId) === call) {
                this._mediaCalls.delete(peerId);
                this._remoteStreams.delete(peerId);
                // Only remove the participant if they also left the meeting; otherwise recovery will re-call
                const stillInMeeting = this.meeting.members.some((m) => m !== this.meeting.self && m.peer === peerId);
                if (!stillInMeeting) {
                    this._emit('stream_inactive', peerId);
                }
            }
        });
    }

    _emitStream(remoteStream, peerId, call) {
        this._emit('stream', { stream: remoteStream, id: peerId });
        remoteStream.oninactive = () => {
            if (this._mediaCalls.get(peerId) !== call) return;
            this._mediaCalls.delete(peerId);
            this._remoteStreams.delete(peerId);
            const stillInMeeting = this.meeting.members.some((m) => m !== this.meeting.self && m.peer === peerId);
            if (!stillInMeeting) {
                this._emit('stream_inactive', peerId);
            }
        };
    }

    // --- Virtual TV Screen Sharing ---

    startScreenShare(screenStream) {
        if (!screenStream) return;
        // Stop any previous local share cleanly without clearing our own new stream
        if (this._screenStream && this._screenStream !== screenStream) {
            this.stopScreenShare({ broadcast: false });
        }
        if (this._incomingScreenCall) {
            try { this._incomingScreenCall.close(); } catch (_) {}
            this._incomingScreenCall = null;
        }

        this._screenStream = screenStream;
        this._activeScreenSharerId = this.id;

        if (this.id) {
            this.broadcast(`${SCREEN_START_PREFIX}${this.id}`);
        }

        this.meeting.members.forEach((member) => {
            if (member && member !== this.meeting.self && member.peer) {
                this._sendScreenToPeer(member.peer);
            }
        });

        this._emit('screen_stream', {
            stream: screenStream,
            id: this.id,
            isLocal: true,
        });
    }

    stopScreenShare({ broadcast = true } = {}) {
        const hadShare = !!this._screenStream;
        if (this._screenStream) {
            this._screenStream.getTracks().forEach((track) => track.stop());
            this._screenStream = null;
        }
        this._outgoingScreenCalls.forEach((call) => {
            try { call.close(); } catch (_) {}
        });
        this._outgoingScreenCalls.clear();

        if (this._activeScreenSharerId === this.id) {
            this._activeScreenSharerId = null;
        }
        if (broadcast && hadShare && this.id) {
            this.broadcast(`${SCREEN_STOP_PREFIX}${this.id}`);
        }
        if (hadShare) {
            this._emit('screen_stream_inactive', this.id);
        }
    }

    _configureHighResScreenSender(call) {
        const pc = call?.peerConnection;
        if (!pc || typeof pc.getSenders !== 'function') return;

        const applyParams = () => {
            const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
            if (!videoSender || typeof videoSender.getParameters !== 'function') return;
            try {
                const params = videoSender.getParameters();
                params.degradationPreference = 'maintain-resolution';
                if (!params.encodings || params.encodings.length === 0) {
                    params.encodings = [{}];
                }
                params.encodings = params.encodings.map((enc) => ({
                    ...enc,
                    scaleResolutionDownBy: 1.0,
                    maxBitrate: 8_000_000,
                }));
                videoSender.setParameters(params).catch(() => {});
            } catch (_) {}
        };

        applyParams();
        pc.addEventListener?.('connectionstatechange', () => {
            if (pc.connectionState === 'connected') applyParams();
        });
    }

    _sendScreenToPeer(peerId) {
        const self = this.meeting.self;
        if (!this._screenStream || !self || self.destroyed || !peerId || peerId === self.id) {
            return;
        }
        this._cleanupOutgoingScreenCall(peerId);
        const call = self.call(peerId, this._screenStream, { metadata: SCREEN_CALL_META });
        if (!call) return;
        this._outgoingScreenCalls.set(peerId, call);
        this._configureHighResScreenSender(call);
        call.on('close', () => {
            if (this._outgoingScreenCalls.get(peerId) === call) {
                this._outgoingScreenCalls.delete(peerId);
            }
        });
    }

    _cleanupOutgoingScreenCall(peerId) {
        const call = this._outgoingScreenCalls.get(peerId);
        if (call) {
            this._outgoingScreenCalls.delete(peerId);
            try { call.close(); } catch (_) {}
        }
    }

    _handleIncomingScreenCall(call) {
        if (this._screenStream) {
            this.stopScreenShare({ broadcast: false });
        }
        if (this._incomingScreenCall && this._incomingScreenCall !== call) {
            try { this._incomingScreenCall.close(); } catch (_) {}
        }
        this._incomingScreenCall = call;
        this._activeScreenSharerId = call.peer;

        call.answer();
        call.on('stream', (remoteScreenStream) => {
            if (this._incomingScreenCall !== call) return;
            this._emit('screen_stream', {
                stream: remoteScreenStream,
                id: call.peer,
                isLocal: false,
            });
            remoteScreenStream.oninactive = () => {
                if (this._incomingScreenCall === call) {
                    this._clearIncomingScreenCall(call.peer);
                }
            };
        });
        call.on('close', () => {
            if (this._incomingScreenCall === call) {
                this._clearIncomingScreenCall(call.peer);
            }
        });
    }

    _clearIncomingScreenCall(sharerId) {
        if (this._incomingScreenCall) {
            try { this._incomingScreenCall.close(); } catch (_) {}
            this._incomingScreenCall = null;
        }
        if (!sharerId || this._activeScreenSharerId === sharerId) {
            this._activeScreenSharerId = null;
            this._emit('screen_stream_inactive', sharerId);
        }
    }
}
