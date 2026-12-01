import React, { useEffect, useState } from 'react';
import {
  getControlStatusChannelName,
  getLiveProjectorState,
  LiveProjectorState,
  parseProjectorSnapshotHash,
  PROJECTOR_MSG_BYE,
  PROJECTOR_MSG_CLOSE,
  PROJECTOR_MSG_HELLO,
  PROJECTOR_MSG_PING,
  PROJECTOR_MSG_PONG,
  PROJECTOR_MSG_STATE,
  subscribeLiveProjector,
} from '../utils/projectorBus';
import { ProjectorCanvas } from './ProjectorCanvas';

function resolveInitialProjectorState(): LiveProjectorState {
  const stored = getLiveProjectorState();
  if (typeof window === 'undefined') return stored;
  const fromHash = parseProjectorSnapshotHash(window.location.hash);
  if (fromHash && (stored.kind === 'idle' || fromHash.updatedAt > stored.updatedAt)) {
    return fromHash;
  }
  return stored;
}

export const ProjectorDisplayPage: React.FC = () => {
  const [liveState, setLiveState] = useState<LiveProjectorState>(() =>
    resolveInitialProjectorState()
  );

  useEffect(() => {
    const windowId = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setLiveState(resolveInitialProjectorState());

    const acceptState = (incoming: LiveProjectorState | null | undefined) => {
      if (!incoming) return;
      setLiveState((prev) => {
        if (incoming.updatedAt === 0 && prev.updatedAt > 0) return prev;
        return incoming;
      });
    };

    const unsubscribe = subscribeLiveProjector((next) => {
      acceptState(next);
    });

    let controlCh: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        controlCh = new BroadcastChannel(getControlStatusChannelName());
      } catch {
        controlCh = null;
      }
    }

    const handleHashChange = () => {
      const fromHash = parseProjectorSnapshotHash(window.location.hash);
      if (fromHash) {
        acceptState(fromHash);
      }
    };

    const sendPong = (replyTarget?: Window | null) => {
      try {
        const target = replyTarget || window.opener;
        if (target && !target.closed) {
          target.postMessage(
            { type: PROJECTOR_MSG_PONG, windowId },
            window.location.origin
          );
        }
      } catch {
        // ignore cross-origin opener errors
      }
      if (controlCh) {
        try {
          controlCh.postMessage({ type: PROJECTOR_MSG_PONG, windowId });
        } catch {
          // ignore closed channel
        }
      }
    };

    const handleOpenerMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === PROJECTOR_MSG_STATE && event.data.state) {
        acceptState(event.data.state as LiveProjectorState);
      } else if (event.data?.type === PROJECTOR_MSG_PING) {
        sendPong(event.source as Window | null);
      } else if (event.data?.type === PROJECTOR_MSG_CLOSE) {
        try {
          window.close();
        } catch {
          // ignore window.close restrictions
        }
      }
    };

    const sendHello = () => {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(
            { type: PROJECTOR_MSG_HELLO, windowId },
            window.location.origin
          );
        }
      } catch {
        // ignore cross-origin opener errors
      }
      if (controlCh) {
        try {
          controlCh.postMessage({ type: PROJECTOR_MSG_HELLO, windowId });
        } catch {
          // ignore closed channel
        }
      }
    };

    const sendBye = () => {
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(
            { type: PROJECTOR_MSG_BYE, windowId },
            window.location.origin
          );
        }
      } catch {
        // ignore opener errors
      }
      if (controlCh) {
        try {
          controlCh.postMessage({ type: PROJECTOR_MSG_BYE, windowId });
        } catch {
          // ignore closed channel
        }
      }
    };

    const handleControlMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === PROJECTOR_MSG_PING) {
        sendPong();
      } else if (msg.type === PROJECTOR_MSG_CLOSE) {
        try {
          window.close();
        } catch {
          // ignore close restrictions
        }
      }
    };

    if (controlCh) {
      controlCh.addEventListener('message', handleControlMessage);
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendHello();
        const stored = getLiveProjectorState();
        setLiveState((prev) => (stored.updatedAt > prev.updatedAt ? stored : prev));
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('message', handleOpenerMessage);
    window.addEventListener('focus', sendHello);
    window.addEventListener('pagehide', sendBye);
    window.addEventListener('beforeunload', sendBye);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    sendHello();
    const retryTimers = [
      window.setTimeout(sendHello, 150),
      window.setTimeout(sendHello, 600),
      window.setTimeout(sendHello, 1500),
    ];

    return () => {
      sendBye();
      unsubscribe();
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('message', handleOpenerMessage);
      window.removeEventListener('focus', sendHello);
      window.removeEventListener('pagehide', sendBye);
      window.removeEventListener('beforeunload', sendBye);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (controlCh) {
        controlCh.removeEventListener('message', handleControlMessage);
        controlCh.close();
      }
      retryTimers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  return <ProjectorCanvas state={liveState} isFullViewport />;
};

export default ProjectorDisplayPage;
