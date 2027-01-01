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
 * Screen capture (capped to 854x480 @ 5-8fps to protect player laptops).
 * - Regular players (default): STRICT Entire-Screen only — immediately rejects & stops single-tab ('browser') or single-window ('window') share!
 * - Authorized Host (`allowWindowOrTab: true`): allows sharing a single Window, Browser Tab, or Entire Screen while coordinating.
 */
export async function requestScreenCapture(opts?: { allowWindowOrTab?: boolean }): Promise<{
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
  const allowWindowOrTab = Boolean(opts?.allowWindowOrTab);
  try {
    const videoConstraints: MediaTrackConstraints & { displaySurface?: string } = allowWindowOrTab
      ? {
          width: { ideal: 854, max: 854 },
          height: { ideal: 480, max: 480 },
          frameRate: { ideal: 6, max: 8 },
        }
      : {
          displaySurface: 'monitor',
          width: { ideal: 854, max: 854 },
          height: { ideal: 480, max: 480 },
          frameRate: { ideal: 6, max: 8 },
        };
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: videoConstraints,
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings() as (MediaTrackSettings & { displaySurface?: string }) | undefined;
    const rawSurface = settings?.displaySurface || 'unknown';
    const surface: DisplaySurfaceType =
      rawSurface === 'monitor' || rawSurface === 'window' || rawSurface === 'browser'
        ? rawSurface
        : 'unknown';

    // STRICT ENFORCEMENT for non-host players: anything other than 'monitor' is immediately stopped and blocked!
    if (!allowWindowOrTab && surface !== 'monitor') {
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

    return { stream, displaySurface: surface, blockedNotMonitor: false };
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

  if (typeof document === 'undefined' || !document.body) return Promise.resolve(null);

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.style.position = 'fixed';
    video.style.left = '-9999px';
    video.style.top = '-9999px';
    video.style.width = '1px';
    video.style.height = '1px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    document.body.appendChild(video);

    let settled = false;

    const cleanup = (result: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.oncanplay = null;
      video.onerror = null;
      try {
        video.pause();
      } catch {
        // ignore
      }
      video.srcObject = null;
      if (video.parentNode) {
        video.parentNode.removeChild(video);
      }
      resolve(result);
    };

    const guard = window.setTimeout(() => cleanup(null), 2500);

    const drawFrame = () => {
      if (settled) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return;
      try {
        const scale = Math.min(maxWidth / vw, maxHeight / vh, 1);
        const cw = Math.max(1, Math.round(vw * scale));
        const ch = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          cleanup(null);
          return;
        }
        ctx.drawImage(video, 0, 0, cw, ch);
        cleanup(canvas.toDataURL('image/jpeg', quality));
      } catch {
        cleanup(null);
      }
    };

    const tryCapture = () => {
      if (settled) return;
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        drawFrame();
      } else {
        video.play().then(() => {
          if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
            drawFrame();
          }
        }).catch(() => {});
      }
    };

    video.onloadedmetadata = tryCapture;
    video.onloadeddata = tryCapture;
    video.oncanplay = tryCapture;
    video.onerror = () => cleanup(null);
    video.srcObject = stream;
    tryCapture();
  });
}

/**
 * Player -> Host single WebRTC broadcaster (low upload load: player uploads 1 stream to Host).
 * Host relays compressed snapshots to all spectators so 10–20+ viewers never lag player laptops!
 */
export class PlayerProctorBroadcaster {
  private pcs = new Map<string, RTCPeerConnection>();
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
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
    if (!screen && !camera) return;
    for (const hostPeerId of Array.from(this.pcs.keys())) {
      this.startOfferToHost(hostPeerId).catch(() => {});
    }
  }

  async handleSignal(sig: WebRTCSignal) {
    if (sig.matchId !== this.matchId || sig.toPeerId !== this.myPeerId) return;

    if (sig.kind === 'request_stream') {
      await this.startOfferToHost(sig.fromPeerId).catch(() => {});
      return;
    }

    if (sig.kind === 'ice') {
      const cand = sig.payload as RTCIceCandidateInit;
      if (!cand) return;
      const pc = this.pcs.get(sig.fromPeerId);
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore stale candidate
        }
      } else {
        const buf = this.pendingIce.get(sig.fromPeerId) || [];
        buf.push(cand);
        this.pendingIce.set(sig.fromPeerId, buf.slice(-25));
      }
      return;
    }

    const pc = this.pcs.get(sig.fromPeerId);
    if (!pc) return;

    if (sig.kind === 'answer') {
      const desc = sig.payload as RTCSessionDescriptionInit;
      if (!desc?.type || !desc?.sdp) return;
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(new RTCSessionDescription(desc));
        const queued = this.pendingIce.get(sig.fromPeerId) || [];
        this.pendingIce.delete(sig.fromPeerId);
        for (const c of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(c));
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private async startOfferToHost(hostPeerId: string) {
    if (!this.screenStream && !this.cameraStream) return;
    const old = this.pcs.get(hostPeerId);
    if (old) {
      old.onicecandidate = null;
      old.close();
    }
    this.pendingIce.delete(hostPeerId);

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.pcs.set(hostPeerId, pc);

    if (this.screenStream) {
      this.screenStream.getVideoTracks().forEach((t) => pc.addTrack(t, this.screenStream!));
    }
    if (this.cameraStream) {
      this.cameraStream.getVideoTracks().forEach((t) => pc.addTrack(t, this.cameraStream!));
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && this.pcs.get(hostPeerId) === pc) {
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
    if (this.pcs.get(hostPeerId) !== pc) return;
    await pc.setLocalDescription(offer);
    if (this.pcs.get(hostPeerId) !== pc) return;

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
    for (const pc of this.pcs.values()) {
      pc.onicecandidate = null;
      pc.close();
    }
    this.pcs.clear();
    this.pendingIce.clear();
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
  private pendingIce = new Map<string, RTCIceCandidateInit[]>();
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
        sdp?: RTCSessionDescriptionInit;
        screenStreamId?: string | null;
        cameraStreamId?: string | null;
      };
      if (!data?.sdp?.type || !data?.sdp?.sdp) return;

      this.streamMeta.set(key, {
        screenId: data.screenStreamId || null,
        cameraId: data.cameraStreamId || null,
      });

      const old = this.pcs.get(key);
      if (old) {
        old.ontrack = null;
        old.onicecandidate = null;
        old.onconnectionstatechange = null;
        old.close();
      }
      this.pendingIce.delete(key);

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
        if (this.pcs.get(key) !== pc) return;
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
        } else if (!meta?.screenId && meta?.cameraId) {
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
        if (this.pcs.get(key) !== pc) return;
        const current = this.streams.get(key);
        if (current) {
          current.connectionState = pc.connectionState;
          this.onStreamsChange(sig.matchId, playerId, { ...current });
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate && this.pcs.get(key) === pc) {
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
      if (this.pcs.get(key) !== pc) return;

      const queued = this.pendingIce.get(key) || [];
      this.pendingIce.delete(key);
      for (const c of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(c));
        } catch {
          // ignore
        }
      }

      const answer = await pc.createAnswer();
      if (this.pcs.get(key) !== pc) return;
      await pc.setLocalDescription(answer);
      if (this.pcs.get(key) !== pc) return;

      this.sendSignal({
        matchId: sig.matchId,
        fromPeerId: this.myPeerId,
        toPeerId: sig.fromPeerId,
        kind: 'answer',
        payload: answer,
      });
    } else if (sig.kind === 'ice') {
      const cand = sig.payload as RTCIceCandidateInit;
      if (!cand) return;
      const pc = this.pcs.get(key);
      if (pc && pc.remoteDescription) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore
        }
      } else {
        const buf = this.pendingIce.get(key) || [];
        buf.push(cand);
        this.pendingIce.set(key, buf.slice(-25));
      }
    }
  }

  destroy() {
    for (const pc of this.pcs.values()) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    this.pcs.clear();
    this.pendingIce.clear();
    this.streamMeta.clear();
    this.streams.clear();
  }
}
