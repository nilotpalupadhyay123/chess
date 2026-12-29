import { WebRTCSignal } from '../types/tournament';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export interface MediaCaptureResult {
  screenStream: MediaStream | null;
  cameraStream: MediaStream | null;
  displaySurface: 'monitor' | 'window' | 'browser' | 'unknown';
  error?: string;
}

export async function requestScreenCapture(): Promise<{
  stream: MediaStream | null;
  displaySurface: 'monitor' | 'window' | 'browser' | 'unknown';
  error?: string;
}> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return {
      stream: null,
      displaySurface: 'unknown',
      error: 'Screen sharing is not supported in this browser (use desktop Chrome, Edge, or Firefox).',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'monitor',
        frameRate: { ideal: 8, max: 15 },
        width: { max: 1280 },
        height: { max: 720 },
      } as MediaTrackConstraints,
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings() as MediaTrackSettings & { displaySurface?: string };
    const surface = (settings?.displaySurface || 'unknown') as 'monitor' | 'window' | 'browser' | 'unknown';
    return { stream, displaySurface: surface };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Screen share permission denied.';
    return { stream: null, displaySurface: 'unknown', error: msg };
  }
}

export async function requestCameraCapture(): Promise<{
  stream: MediaStream | null;
  error?: string;
}> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { stream: null, error: 'Camera API is unavailable on this browser/origin.' };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 480, max: 640 },
        height: { ideal: 360, max: 480 },
        frameRate: { ideal: 12, max: 20 },
        facingMode: 'user',
      },
      audio: false,
    });
    return { stream };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Camera permission denied.';
    return { stream: null, error: msg };
  }
}

export function stopStream(stream: MediaStream | null) {
  if (!stream) return;
  stream.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      // ignore
    }
  });
}

/**
 * Manages outbound WebRTC stream from a Player -> Host Proctor console.
 * Sends screen & camera video tracks in a single PeerConnection, using labeled transceivers/order:
 *   track 0 = screen (if present), track 1 = camera (if present)
 * We also send a tiny metadata object inside the offer payload so the host knows which stream id is screen vs camera!
 */
export class PlayerProctorBroadcaster {
  private pcs = new Map<string, RTCPeerConnection>();
  private screenStream: MediaStream | null = null;
  private cameraStream: MediaStream | null = null;

  constructor(
    private matchId: string,
    private playerId: string,
    private sendSignal: (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void
  ) {}

  get myPeerId() {
    return `player:${this.playerId}`;
  }

  setStreams(screen: MediaStream | null, camera: MediaStream | null) {
    this.screenStream = screen;
    this.cameraStream = camera;
    // Renegotiate with any host currently watching
    for (const hostPeerId of this.pcs.keys()) {
      this.startOfferToHost(hostPeerId);
    }
  }

  async handleSignal(sig: WebRTCSignal) {
    if (sig.matchId !== this.matchId || sig.toPeerId !== this.myPeerId) return;

    if (sig.kind === 'request_stream') {
      await this.startOfferToHost(sig.fromPeerId);
      return;
    }

    const pc = this.pcs.get(sig.fromPeerId);
    if (!pc) return;

    if (sig.kind === 'answer') {
      const desc = sig.payload as RTCSessionDescriptionInit;
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(desc));
      }
    } else if (sig.kind === 'ice') {
      const cand = sig.payload as RTCIceCandidateInit;
      if (cand) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore stale candidate
        }
      }
    }
  }

  private async startOfferToHost(hostPeerId: string) {
    const old = this.pcs.get(hostPeerId);
    if (old) old.close();

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pcs.set(hostPeerId, pc);

    if (this.screenStream) {
      this.screenStream.getVideoTracks().forEach((t) => pc.addTrack(t, this.screenStream!));
    }
    if (this.cameraStream) {
      this.cameraStream.getVideoTracks().forEach((t) => pc.addTrack(t, this.cameraStream!));
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.sendSignal({
          matchId: this.matchId,
          fromPeerId: this.myPeerId,
          toPeerId: hostPeerId,
          kind: 'ice',
          payload: e.candidate.toJSON(),
        });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    this.sendSignal({
      matchId: this.matchId,
      fromPeerId: this.myPeerId,
      toPeerId: hostPeerId,
      kind: 'offer',
      payload: {
        sdp: offer,
        screenStreamId: this.screenStream?.id || null,
        cameraStreamId: this.cameraStream?.id || null,
      },
    });
  }

  destroy() {
    for (const pc of this.pcs.values()) pc.close();
    this.pcs.clear();
  }
}

export interface RemotePlayerStreams {
  screen: MediaStream | null;
  camera: MediaStream | null;
  connectionState: RTCPeerConnectionState;
}

/**
 * Manages inbound WebRTC feeds inside the Host Proctor panel.
 */
export class HostProctorReceiver {
  private pcs = new Map<string, RTCPeerConnection>();
  private streamMeta = new Map<string, { screenId: string | null; cameraId: string | null }>();
  private streams = new Map<string, RemotePlayerStreams>();

  constructor(
    private hostId: string,
    private sendSignal: (sig: Omit<WebRTCSignal, 'id' | 'timestamp'>) => void,
    private onStreamsChange: (matchId: string, playerId: string, data: RemotePlayerStreams) => void
  ) {}

  get myPeerId() {
    return `host:${this.hostId}`;
  }

  requestPlayerStream(matchId: string, playerId: string) {
    this.sendSignal({
      matchId,
      fromPeerId: this.myPeerId,
      toPeerId: `player:${playerId}`,
      kind: 'request_stream',
      payload: {},
    });
  }

  async handleSignal(sig: WebRTCSignal) {
    if (sig.toPeerId !== this.myPeerId) return;
    if (!sig.fromPeerId.startsWith('player:')) return;
    const playerId = sig.fromPeerId.slice('player:'.length);
    const key = `${sig.matchId}:${playerId}`;

    if (sig.kind === 'offer') {
      const data = sig.payload as {
        sdp: RTCSessionDescriptionInit;
        screenStreamId: string | null;
        cameraStreamId: string | null;
      };
      this.streamMeta.set(key, {
        screenId: data.screenStreamId,
        cameraId: data.cameraStreamId,
      });

      const old = this.pcs.get(key);
      if (old) old.close();

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      this.pcs.set(key, pc);

      const state: RemotePlayerStreams = {
        screen: null,
        camera: null,
        connectionState: 'connecting',
      };
      this.streams.set(key, state);
      this.onStreamsChange(sig.matchId, playerId, { ...state });

      pc.ontrack = (ev) => {
        const meta = this.streamMeta.get(key);
        const s = ev.streams[0] || new MediaStream([ev.track]);
        const current = this.streams.get(key) || {
          screen: null,
          camera: null,
          connectionState: pc.connectionState,
        };
        if (meta?.screenId && s.id === meta.screenId) {
          current.screen = s;
        } else if (meta?.cameraId && s.id === meta.cameraId) {
          current.camera = s;
        } else if (!current.screen) {
          current.screen = s;
        } else {
          current.camera = s;
        }
        this.streams.set(key, current);
        this.onStreamsChange(sig.matchId, playerId, { ...current });
      };

      pc.onconnectionstatechange = () => {
        const current = this.streams.get(key);
        if (current) {
          current.connectionState = pc.connectionState;
          this.onStreamsChange(sig.matchId, playerId, { ...current });
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          this.sendSignal({
            matchId: sig.matchId,
            fromPeerId: this.myPeerId,
            toPeerId: sig.fromPeerId,
            kind: 'ice',
            payload: e.candidate.toJSON(),
          });
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      this.sendSignal({
        matchId: sig.matchId,
        fromPeerId: this.myPeerId,
        toPeerId: sig.fromPeerId,
        kind: 'answer',
        payload: answer,
      });
    } else if (sig.kind === 'ice') {
      const pc = this.pcs.get(key);
      const cand = sig.payload as RTCIceCandidateInit;
      if (pc && cand) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore
        }
      }
    }
  }

  destroy() {
    for (const pc of this.pcs.values()) pc.close();
    this.pcs.clear();
    this.streams.clear();
  }
}
