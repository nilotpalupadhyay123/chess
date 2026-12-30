import { WebRTCSignal } from '../types/tournament';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export type DisplaySurfaceType = 'monitor' | 'window' | 'browser' | 'unknown';

export function isDesktopProctorCapable(): boolean {
  if (typeof navigator === 'undefined') return true;
  const hasDisplayMedia = Boolean(navigator.mediaDevices?.getDisplayMedia);
  const narrowScreen = typeof window !== 'undefined' && window.innerWidth < 820;
  const isMobileUA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return hasDisplayMedia && !isMobileUA && !narrowScreen;
}

/**
 * STRICT Entire-Screen capture (capped to 854x480 @ 5-8fps to protect player laptops).
 * Immediately rejects & stops any single-tab ('browser') or single-window ('window') share!
 */
export async function requestScreenCapture(): Promise<{
  stream: MediaStream | null;
  displaySurface: DisplaySurfaceType;
  blockedNotMonitor: boolean;
  error?: string;
}> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return {
      stream: null,
      displaySurface: 'unknown',
      blockedNotMonitor: false,
      error: 'Screen sharing is not supported in this browser. Use desktop Chrome, Edge, or Brave.',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'monitor',
        width: { ideal: 854, max: 854 },
        height: { ideal: 480, max: 480 },
        frameRate: { ideal: 6, max: 8 },
      } as MediaTrackConstraints,
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings() as (MediaTrackSettings & { displaySurface?: string }) | undefined;
    const rawSurface = settings?.displaySurface || 'unknown';
    const surface: DisplaySurfaceType =
      rawSurface === 'monitor' || rawSurface === 'window' || rawSurface === 'browser'
        ? rawSurface
        : 'unknown';

    // STRICT ENFORCEMENT: Anything other than 'monitor' is immediately stopped and blocked!
    if (surface !== 'monitor') {
      stopStream(stream);
      return {
        stream: null,
        displaySurface: surface,
        blockedNotMonitor: true,
        error: `ENTIRE SCREEN REQUIRED — Single ${
          surface === 'browser' ? 'tab' : surface === 'window' ? 'window' : 'non-monitor source'
        } sharing is blocked.`,
      };
    }

    // Apply constraint cap defensively in case browser ignored initial max constraints
    track.applyConstraints?.({
      width: { max: 854 },
      height: { max: 480 },
      frameRate: { max: 8 },
    }).catch(() => {});

    return { stream, displaySurface: 'monitor', blockedNotMonitor: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Screen share permission denied.';
    return { stream: null, displaySurface: 'unknown', blockedNotMonitor: false, error: msg };
  }
}

/**
 * Low-bandwidth webcam capture (capped to 320x240 @ 10fps).
 */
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
        width: { ideal: 320, max: 320 },
        height: { ideal: 240, max: 240 },
        frameRate: { ideal: 10, max: 10 },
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
 * Captures a lightweight compressed JPEG snapshot from a live MediaStream or HTMLVideoElement
 * for bandwidth-safe Host-Relay / Player-Fallback spectator broadcasts.
 */
export function captureCompressedSnapshot(
  stream: MediaStream | null,
  maxWidth: number,
  maxHeight: number,
  quality = 0.5
): Promise<string | null> {
  if (!stream) return Promise.resolve(null);
  const track = stream.getVideoTracks()[0];
  if (!track || track.readyState !== 'live') return Promise.resolve(null);

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    let settled = false;

    const cleanup = (result: string | null) => {
      if (settled) return;
      settled = true;
      video.srcObject = null;
      resolve(result);
    };

    const guard = window.setTimeout(() => cleanup(null), 1200);

    video.onloadedmetadata = () => {
      video.play().then(() => {
        try {
          const vw = video.videoWidth || maxWidth;
          const vh = video.videoHeight || maxHeight;
          const scale = Math.min(maxWidth / vw, maxHeight / vh, 1);
          const cw = Math.max(1, Math.round(vw * scale));
          const ch = Math.max(1, Math.round(vh * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            clearTimeout(guard);
            cleanup(null);
            return;
          }
          ctx.drawImage(video, 0, 0, cw, ch);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          clearTimeout(guard);
          cleanup(dataUrl);
        } catch {
          clearTimeout(guard);
          cleanup(null);
        }
      }).catch(() => {
        clearTimeout(guard);
        cleanup(null);
      });
    };

    video.onerror = () => {
      clearTimeout(guard);
      cleanup(null);
    };
  });
}

/**
 * Player -> Host single WebRTC broadcaster (low upload load: player uploads 1 stream to Host).
 * Host relays compressed snapshots to all spectators so 10–20+ viewers never lag player laptops!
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
 * Inbound WebRTC feeds receiver inside the Host Proctor Console / Host Live Match relay.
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
