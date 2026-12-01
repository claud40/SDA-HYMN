import type { Hymn } from '../data/hymns';
import { getPreferredExternalScreenBounds } from './displayDetection';
import { getStoredTypography, type TypographySettings } from './typography';

export type ProjectorLangMode = 'side-by-side' | 'bemba' | 'english';

export interface HymnSlide {
  id: string;
  type: 'stanza' | 'chorus';
  stanzaNumber?: number;
  label: string;
  englishLabel: string;
  selectLabel: string;
  localLines: string[];
  englishLines: string[];
}

export interface LiveBiblePayload {
  bookIdx: number;
  bookName: string;
  chapterIdx: number;
  verseNum: number;
  verses: string[];
  versionLabel: string;
  activeVerseText?: string;
}

export interface LiveHymnPayload {
  hymnId: string;
  hymnNumber: number;
  hymnTitle: string;
  slideIndex: number;
  slides: HymnSlide[];
  langMode: ProjectorLangMode;
  languageLabel: string;
  displaySlideNumber?: number;
  displayTotalSlides?: number;
}

export interface LiveProjectorState {
  kind: 'idle' | 'bible' | 'hymn';
  isBlank: boolean;
  isDarkSlide: boolean;
  bible?: LiveBiblePayload;
  hymn?: LiveHymnPayload;
  typography?: TypographySettings;
  updatedAt: number;
}

const STORAGE_KEY = 'kristu_live_projector_state';
const CHANNEL_NAME = 'kristu_projector_sync';
const CONTROL_CHANNEL_NAME = 'kristu_projector_window_status';
const WINDOW_EVENT = 'kristu-projector-live-change';
export const PROJECTOR_MSG_HELLO = 'kristu-projector-hello';
export const PROJECTOR_MSG_BYE = 'kristu-projector-bye';
export const PROJECTOR_MSG_PING = 'kristu-projector-ping';
export const PROJECTOR_MSG_PONG = 'kristu-projector-pong';
export const PROJECTOR_MSG_CLOSE = 'kristu-projector-close-request';
export const PROJECTOR_MSG_STATE = 'kristu-projector-state';

export type OpenProjectorWindowResult = 'opened' | 'focused' | 'blocked';

export type ProjectorWindowConnectionState =
  | 'never-opened'
  | 'open'
  | 'closed-by-user'
  | 'closed-unexpectedly'
  | 'interrupted';

const DEFAULT_STATE: LiveProjectorState = {
  kind: 'idle',
  isBlank: false,
  isDarkSlide: false,
  typography: { textSize: 'large', lineSpacing: 'relaxed', fontFamily: 'serif', isBold: false },
  updatedAt: 0,
};

let sharedChannel: BroadcastChannel | null = null;
let sharedControlChannel: BroadcastChannel | null = null;
let activeProjectorWindow: Window | null = null;
const connectedProjectorWindows = new Set<Window>();
const activeRemoteWindowIds = new Set<string>();
const windowToRemoteId = new Map<Window, string>();
const windowStatusListeners = new Set<(isOpen: boolean) => void>();
const connectionStateListeners = new Set<(state: ProjectorWindowConnectionState) => void>();
let bridgeInitialized = false;
let windowPollTimer: number | null = null;
let lastNotifiedOpenState: boolean | null = null;
let lastNotifiedConnectionState: ProjectorWindowConnectionState | null = null;
let currentConnectionState: ProjectorWindowConnectionState = 'never-opened';
let intentionalClosePending = false;
let unexpectedCloseAcknowledged = false;
let pendingPingResolvers: Array<(ok: boolean) => void> = [];

function isControlContext(): boolean {
  if (typeof window === 'undefined') return false;
  return !window.location.pathname.startsWith('/projector');
}

function getControlChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!sharedControlChannel) {
    try {
      sharedControlChannel = new BroadcastChannel(CONTROL_CHANNEL_NAME);
    } catch {
      sharedControlChannel = null;
    }
  }
  return sharedControlChannel;
}

function resolvePendingPings(ok: boolean): void {
  if (pendingPingResolvers.length === 0) return;
  const resolvers = pendingPingResolvers;
  pendingPingResolvers = [];
  resolvers.forEach((resolve) => resolve(ok));
}

function releaseClosedWindow(win: Window): void {
  connectedProjectorWindows.delete(win);
  const remoteId = windowToRemoteId.get(win);
  if (remoteId) {
    activeRemoteWindowIds.delete(remoteId);
    windowToRemoteId.delete(win);
  }
}

function pruneClosedWindows(): boolean {
  let hadOpenWindow = false;
  if (activeProjectorWindow) {
    const activeWin = activeProjectorWindow;
    try {
      if (activeWin.closed) {
        releaseClosedWindow(activeWin);
        activeProjectorWindow = null;
        hadOpenWindow = true;
      }
    } catch {
      releaseClosedWindow(activeWin);
      activeProjectorWindow = null;
      hadOpenWindow = true;
    }
  }
  connectedProjectorWindows.forEach((win) => {
    try {
      if (win.closed) {
        releaseClosedWindow(win);
        hadOpenWindow = true;
      }
    } catch {
      releaseClosedWindow(win);
      hadOpenWindow = true;
    }
  });
  return hadOpenWindow;
}

export function isProjectorWindowOpen(): boolean {
  if (typeof window === 'undefined') return false;
  pruneClosedWindows();
  if (activeProjectorWindow && !activeProjectorWindow.closed) {
    return true;
  }
  if (connectedProjectorWindows.size > 0) {
    return true;
  }
  return activeRemoteWindowIds.size > 0;
}

export function getProjectorConnectionState(): ProjectorWindowConnectionState {
  if (typeof window === 'undefined') return 'never-opened';
  const openNow = isProjectorWindowOpen();
  if (openNow) {
    if (currentConnectionState === 'interrupted') {
      return 'interrupted';
    }
    currentConnectionState = 'open';
    return 'open';
  }
  if (currentConnectionState === 'open' || currentConnectionState === 'interrupted') {
    if (intentionalClosePending) {
      currentConnectionState = 'closed-by-user';
      unexpectedCloseAcknowledged = true;
    } else {
      currentConnectionState = 'closed-unexpectedly';
      unexpectedCloseAcknowledged = false;
    }
    intentionalClosePending = false;
  }
  if (currentConnectionState === 'closed-unexpectedly' && unexpectedCloseAcknowledged) {
    return 'closed-by-user';
  }
  return currentConnectionState;
}

export function acknowledgeUnexpectedClose(): void {
  unexpectedCloseAcknowledged = true;
  if (currentConnectionState === 'closed-unexpectedly') {
    currentConnectionState = 'closed-by-user';
    notifyWindowStatusListeners(true);
  }
}

function notifyWindowStatusListeners(force = false): void {
  const isOpen = isProjectorWindowOpen();
  const nextConnState = getProjectorConnectionState();

  if (force || lastNotifiedOpenState !== isOpen) {
    lastNotifiedOpenState = isOpen;
    windowStatusListeners.forEach((cb) => {
      try {
        cb(isOpen);
      } catch {
        // ignore listener errors
      }
    });
  }

  if (force || lastNotifiedConnectionState !== nextConnState) {
    lastNotifiedConnectionState = nextConnState;
    connectionStateListeners.forEach((cb) => {
      try {
        cb(nextConnState);
      } catch {
        // ignore listener errors
      }
    });
  }

  ensurePollTimerState();
}

function ensurePollTimerState(): void {
  if (typeof window === 'undefined') return;
  const hasListeners = windowStatusListeners.size > 0 || connectionStateListeners.size > 0;
  const shouldPoll =
    hasListeners &&
    (activeProjectorWindow !== null || connectedProjectorWindows.size > 0);
  if (shouldPoll && windowPollTimer === null) {
    windowPollTimer = window.setInterval(() => {
      const beforeOpen = lastNotifiedOpenState;
      const beforeConn = lastNotifiedConnectionState;
      const nowOpen = isProjectorWindowOpen();
      const nowConn = getProjectorConnectionState();
      if (beforeOpen !== nowOpen || beforeConn !== nowConn) {
        notifyWindowStatusListeners(true);
      }
    }, 650);
  } else if (!shouldPoll && windowPollTimer !== null) {
    window.clearInterval(windowPollTimer);
    windowPollTimer = null;
  }
}

function pushStateToConnectedWindows(state: LiveProjectorState): {
  deliveredCount: number;
  failedOpenCount: number;
} {
  if (typeof window === 'undefined') return { deliveredCount: 0, failedOpenCount: 0 };
  pruneClosedWindows();
  const sentWindows = new Set<Window>();
  let deliveredCount = 0;
  let failedOpenCount = 0;

  if (activeProjectorWindow && !activeProjectorWindow.closed) {
    try {
      activeProjectorWindow.postMessage(
        { type: PROJECTOR_MSG_STATE, state },
        window.location.origin
      );
      sentWindows.add(activeProjectorWindow);
      deliveredCount++;
    } catch {
      try {
        if (activeProjectorWindow.closed) {
          activeProjectorWindow = null;
        } else {
          failedOpenCount++;
        }
      } catch {
        failedOpenCount++;
      }
    }
  }
  connectedProjectorWindows.forEach((win) => {
    if (sentWindows.has(win)) return;
    try {
      if (win.closed) {
        connectedProjectorWindows.delete(win);
        return;
      }
      win.postMessage({ type: PROJECTOR_MSG_STATE, state }, window.location.origin);
      sentWindows.add(win);
      deliveredCount++;
    } catch {
      try {
        if (win.closed) {
          connectedProjectorWindows.delete(win);
        } else {
          failedOpenCount++;
        }
      } catch {
        failedOpenCount++;
      }
    }
  });
  return { deliveredCount, failedOpenCount };
}

function ensureControlBridge() {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;

  if (isControlContext()) {
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const dataType = event.data?.type;
      if ((dataType === PROJECTOR_MSG_HELLO || dataType === PROJECTOR_MSG_PONG) && event.source && event.source !== window) {
        const targetWin = event.source as Window;
        connectedProjectorWindows.add(targetWin);
        if (!activeProjectorWindow || activeProjectorWindow.closed) {
          activeProjectorWindow = targetWin;
        }
        if (typeof event.data?.windowId === 'string' && event.data.windowId) {
          activeRemoteWindowIds.add(event.data.windowId);
          windowToRemoteId.set(targetWin, event.data.windowId);
        }
        currentConnectionState = 'open';
        intentionalClosePending = false;
        unexpectedCloseAcknowledged = false;
        resolvePendingPings(true);
        if (dataType === PROJECTOR_MSG_HELLO) {
          try {
            targetWin.postMessage(
              { type: PROJECTOR_MSG_STATE, state: getLiveProjectorState() },
              window.location.origin
            );
          } catch {
            connectedProjectorWindows.delete(targetWin);
          }
        }
        notifyWindowStatusListeners(true);
      } else if (dataType === PROJECTOR_MSG_BYE) {
        if (event.source) {
          releaseClosedWindow(event.source as Window);
          if (activeProjectorWindow === event.source) {
            activeProjectorWindow = null;
          }
        }
        if (typeof event.data?.windowId === 'string' && event.data.windowId) {
          activeRemoteWindowIds.delete(event.data.windowId);
        }
        if (!isProjectorWindowOpen()) {
          if (intentionalClosePending) {
            currentConnectionState = 'closed-by-user';
            unexpectedCloseAcknowledged = true;
          } else {
            currentConnectionState = 'closed-unexpectedly';
            unexpectedCloseAcknowledged = false;
          }
          intentionalClosePending = false;
        }
        resolvePendingPings(false);
        notifyWindowStatusListeners(true);
      }
    });

    const controlCh = getControlChannel();
    if (controlCh) {
      controlCh.addEventListener('message', (event: MessageEvent) => {
        const msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if ((msg.type === PROJECTOR_MSG_HELLO || msg.type === PROJECTOR_MSG_PONG) && typeof msg.windowId === 'string') {
          activeRemoteWindowIds.add(msg.windowId);
          currentConnectionState = 'open';
          intentionalClosePending = false;
          unexpectedCloseAcknowledged = false;
          resolvePendingPings(true);
          if (msg.type === PROJECTOR_MSG_HELLO) {
            const ch = getChannel();
            if (ch) {
              try {
                ch.postMessage(getLiveProjectorState());
              } catch {
                // ignore closed channel
              }
            }
          }
          notifyWindowStatusListeners(true);
        } else if (msg.type === PROJECTOR_MSG_BYE && typeof msg.windowId === 'string') {
          activeRemoteWindowIds.delete(msg.windowId);
          pruneClosedWindows();
          if (!isProjectorWindowOpen()) {
            if (intentionalClosePending) {
              currentConnectionState = 'closed-by-user';
              unexpectedCloseAcknowledged = true;
            } else {
              currentConnectionState = 'closed-unexpectedly';
              unexpectedCloseAcknowledged = false;
            }
            intentionalClosePending = false;
          }
          resolvePendingPings(false);
          notifyWindowStatusListeners(true);
        }
      });
      try {
        controlCh.postMessage({ type: PROJECTOR_MSG_PING });
      } catch {
        // ignore closed channel
      }
    }
  }

  window.addEventListener('hymnal-typography-change', (event: Event) => {
    // Only push live updates from the control app (never from /projector itself)
    if (!isControlContext()) return;
    const detail = (event as CustomEvent<TypographySettings>).detail;
    const nextTypo = detail || getStoredTypography();
    const prev = getLiveProjectorState();
    const prevTypo = prev.typography;
    if (
      prevTypo &&
      prevTypo.textSize === nextTypo.textSize &&
      prevTypo.lineSpacing === nextTypo.lineSpacing &&
      prevTypo.fontFamily === nextTypo.fontFamily &&
      Boolean(prevTypo.isBold) === Boolean(nextTypo.isBold)
    ) {
      return;
    }
    commitLiveState({
      ...prev,
      typography: nextTypo,
      updatedAt: Date.now(),
    });
  });
}

if (typeof window !== 'undefined') {
  ensureControlBridge();
}

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      sharedChannel = null;
    }
  }
  return sharedChannel;
}

export function buildHymnSlides(hymn: Hymn): HymnSlide[] {
  const built: HymnSlide[] = [];
  const chorusLocal = hymn.chorus || [];
  const chorusEnglish = hymn.englishChorus || [];
  const hasChorus = chorusLocal.length > 0 || chorusEnglish.length > 0;
  const hasEnglish = Boolean(hymn.englishVerses && hymn.englishVerses.length > 0);
  const chorusHeading = (hymn.chorusLabel || 'Chibwekesho').replace(/:$/, '');
  const stanzaTotal = Math.max(
    hymn.verses.length,
    hasEnglish && hymn.englishVerses ? hymn.englishVerses.length : 0
  );

  for (let i = 0; i < stanzaTotal; i++) {
    const stanzaNum = i + 1;
    const localLines = hymn.verses[i] || [];
    const englishLines = hymn.englishVerses?.[i] || [];

    built.push({
      id: `stanza-${stanzaNum}`,
      type: 'stanza',
      stanzaNumber: stanzaNum,
      label: `Stanza ${stanzaNum}`,
      englishLabel: `Stanza ${stanzaNum}`,
      selectLabel: `Stanza ${stanzaNum}`,
      localLines,
      englishLines,
    });

    if (hasChorus) {
      built.push({
        id: `chorus-after-${stanzaNum}`,
        type: 'chorus',
        label: chorusHeading,
        englishLabel: 'Chorus',
        selectLabel: `${chorusHeading} (after ${stanzaNum})`,
        localLines: chorusLocal,
        englishLines: chorusEnglish,
      });
    }
  }

  return built;
}

export function getLiveProjectorState(): LiveProjectorState {
  if (typeof window === 'undefined') return DEFAULT_STATE;
  const fallbackTypo = getStoredTypography();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE, typography: fallbackTypo };
    const parsed = JSON.parse(raw) as LiveProjectorState;
    if (
      parsed &&
      (parsed.kind === 'idle' || parsed.kind === 'bible' || parsed.kind === 'hymn')
    ) {
      return {
        kind: parsed.kind,
        isBlank: Boolean(parsed.isBlank),
        isDarkSlide: Boolean(parsed.isDarkSlide),
        bible: parsed.bible,
        hymn: parsed.hymn,
        typography: parsed.typography || fallbackTypo,
        updatedAt: parsed.updatedAt || 0,
      };
    }
  } catch {
    // ignore storage parse errors
  }
  return { ...DEFAULT_STATE, typography: fallbackTypo };
}

function commitLiveState(next: LiveProjectorState): LiveProjectorState {
  if (typeof window === 'undefined') return next;
  const stateWithTypo: LiveProjectorState = {
    ...next,
    typography: next.typography || getStoredTypography(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stateWithTypo));
  } catch {
    // ignore quota errors
  }

  let channelError = false;
  const ch = getChannel();
  if (ch) {
    try {
      ch.postMessage(stateWithTypo);
    } catch {
      sharedChannel = null;
      channelError = true;
    }
  }

  const pushStats = pushStateToConnectedWindows(stateWithTypo);
  window.dispatchEvent(new CustomEvent(WINDOW_EVENT, { detail: stateWithTypo }));

  if (isProjectorWindowOpen()) {
    if (pushStats.failedOpenCount > 0 || (channelError && pushStats.deliveredCount === 0)) {
      currentConnectionState = 'interrupted';
      notifyWindowStatusListeners(true);
    } else if (!channelError && pushStats.deliveredCount > 0 && currentConnectionState === 'interrupted') {
      currentConnectionState = 'open';
      notifyWindowStatusListeners(true);
    }
  } else if (currentConnectionState === 'open' || currentConnectionState === 'interrupted') {
    notifyWindowStatusListeners(true);
  }

  return stateWithTypo;
}

export function openProjectorWindow(): OpenProjectorWindowResult {
  if (typeof window === 'undefined') return 'blocked';
  ensureControlBridge();
  pruneClosedWindows();

  const currentState = getLiveProjectorState();

  if (activeProjectorWindow && !activeProjectorWindow.closed) {
    pushStateToConnectedWindows(currentState);
    try {
      activeProjectorWindow.focus();
    } catch {
      // ignore focus restrictions
    }
    currentConnectionState = 'open';
    intentionalClosePending = false;
    unexpectedCloseAcknowledged = false;
    notifyWindowStatusListeners(true);
    return 'focused';
  }

  const hash = encodeProjectorSnapshotHash(currentState);
  const url = `/projector${hash}`;

  const externalBounds = getPreferredExternalScreenBounds();
  let width: number;
  let height: number;
  let left: number;
  let top: number;

  if (externalBounds) {
    width = externalBounds.availWidth;
    height = externalBounds.availHeight;
    left = externalBounds.availLeft;
    top = externalBounds.availTop;
  } else {
    const availW = window.screen?.availWidth || 1280;
    const availH = window.screen?.availHeight || 720;
    width = Math.min(1280, Math.max(760, Math.round(availW * 0.78)));
    height = Math.min(820, Math.max(520, Math.round(availH * 0.78)));
    const availLeft = (window.screen as unknown as { availLeft?: number })?.availLeft ?? 0;
    const availTop = (window.screen as unknown as { availTop?: number })?.availTop ?? 0;
    left = availLeft + Math.max(40, Math.round((availW - width) / 2));
    top = availTop + Math.max(40, Math.round((availH - height) / 2));
  }

  const features = `popup=yes,width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=no`;

  let openedWin: Window | null = null;
  try {
    openedWin = window.open(url, 'kristu_projector_window', features);
  } catch {
    openedWin = null;
  }

  if (!openedWin || openedWin.closed) {
    notifyWindowStatusListeners(true);
    return 'blocked';
  }

  activeProjectorWindow = openedWin;
  connectedProjectorWindows.add(openedWin);
  currentConnectionState = 'open';
  intentionalClosePending = false;
  unexpectedCloseAcknowledged = false;
  try {
    openedWin.focus();
  } catch {
    // ignore focus errors
  }
  notifyWindowStatusListeners(true);
  return 'opened';
}

export function syncProjectorWindow(): boolean {
  if (typeof window === 'undefined') return false;
  const current = getLiveProjectorState();
  let channelError = false;

  if (!sharedChannel) {
    sharedChannel = getChannel();
  }
  if (sharedChannel) {
    try {
      sharedChannel.postMessage(current);
    } catch {
      sharedChannel = null;
      channelError = true;
    }
  }
  const pushStats = pushStateToConnectedWindows(current);

  const openNow = isProjectorWindowOpen();
  const deliveryFailed =
    pushStats.failedOpenCount > 0 || (channelError && pushStats.deliveredCount === 0);
  if (openNow && !deliveryFailed) {
    currentConnectionState = 'open';
    notifyWindowStatusListeners(true);
    return true;
  }
  if (deliveryFailed && openNow) {
    currentConnectionState = 'interrupted';
    notifyWindowStatusListeners(true);
  } else {
    notifyWindowStatusListeners(true);
  }
  return openNow;
}

export function verifyProjectorConnection(
  timeoutMs = 1000
): Promise<'open' | 'closed' | 'interrupted'> {
  if (typeof window === 'undefined') return Promise.resolve('closed');
  ensureControlBridge();
  if (!isProjectorWindowOpen()) {
    notifyWindowStatusListeners(true);
    return Promise.resolve('closed');
  }

  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;

    const handleAck = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (ok && isProjectorWindowOpen()) {
        currentConnectionState = 'open';
        notifyWindowStatusListeners(true);
        resolve('open');
      } else if (!isProjectorWindowOpen()) {
        notifyWindowStatusListeners(true);
        resolve('closed');
      } else {
        currentConnectionState = 'interrupted';
        notifyWindowStatusListeners(true);
        resolve('interrupted');
      }
    };

    pendingPingResolvers.push(handleAck);

    timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      pendingPingResolvers = pendingPingResolvers.filter((fn) => fn !== handleAck);
      if (!isProjectorWindowOpen()) {
        notifyWindowStatusListeners(true);
        resolve('closed');
      } else {
        currentConnectionState = 'interrupted';
        notifyWindowStatusListeners(true);
        resolve('interrupted');
      }
    }, timeoutMs);

    const current = getLiveProjectorState();
    let sent = false;

    try {
      const ch = getChannel();
      if (ch) {
        ch.postMessage(current);
        sent = true;
      }
    } catch {
      sharedChannel = null;
    }

    const controlCh = getControlChannel();
    if (controlCh) {
      try {
        controlCh.postMessage({ type: PROJECTOR_MSG_PING });
        sent = true;
      } catch {
        sharedControlChannel = null;
      }
    }

    const pingedWindows = new Set<Window>();
    if (activeProjectorWindow && !activeProjectorWindow.closed) {
      try {
        activeProjectorWindow.postMessage(
          { type: PROJECTOR_MSG_PING },
          window.location.origin
        );
        pingedWindows.add(activeProjectorWindow);
        sent = true;
      } catch {
        // ignore postMessage failure
      }
    }
    connectedProjectorWindows.forEach((win) => {
      if (pingedWindows.has(win)) return;
      try {
        if (!win.closed) {
          win.postMessage({ type: PROJECTOR_MSG_PING }, window.location.origin);
          pingedWindows.add(win);
          sent = true;
        }
      } catch {
        // ignore postMessage failure
      }
    });

    if (!sent && !settled) {
      settled = true;
      window.clearTimeout(timer);
      pendingPingResolvers = pendingPingResolvers.filter((fn) => fn !== handleAck);
      currentConnectionState = 'interrupted';
      notifyWindowStatusListeners(true);
      resolve('interrupted');
    }
  });
}

export function markProjectorConnectionInterrupted(): void {
  if (isProjectorWindowOpen()) {
    currentConnectionState = 'interrupted';
    notifyWindowStatusListeners(true);
  }
}

export function closeProjectorWindow(): void {
  if (typeof window === 'undefined') return;
  intentionalClosePending = true;
  unexpectedCloseAcknowledged = true;
  currentConnectionState = 'closed-by-user';

  if (activeProjectorWindow) {
    try {
      if (!activeProjectorWindow.closed) {
        activeProjectorWindow.close();
      }
    } catch {
      // ignore close errors
    }
    activeProjectorWindow = null;
  }
  connectedProjectorWindows.forEach((win) => {
    try {
      if (!win.closed) {
        win.close();
      }
    } catch {
      // ignore close errors
    }
  });
  connectedProjectorWindows.clear();
  activeRemoteWindowIds.clear();
  windowToRemoteId.clear();
  resolvePendingPings(false);

  const controlCh = getControlChannel();
  if (controlCh) {
    try {
      controlCh.postMessage({ type: PROJECTOR_MSG_CLOSE });
    } catch {
      // ignore closed channel
    }
  }
  notifyWindowStatusListeners(true);
}

export function subscribeProjectorWindowStatus(
  callback: (isOpen: boolean) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureControlBridge();
  windowStatusListeners.add(callback);
  callback(isProjectorWindowOpen());
  ensurePollTimerState();

  const handleFocus = () => {
    notifyWindowStatusListeners();
  };
  window.addEventListener('focus', handleFocus);

  const controlCh = getControlChannel();
  if (controlCh) {
    try {
      controlCh.postMessage({ type: PROJECTOR_MSG_PING });
    } catch {
      // ignore
    }
  }

  return () => {
    windowStatusListeners.delete(callback);
    window.removeEventListener('focus', handleFocus);
    ensurePollTimerState();
  };
}

export function subscribeProjectorConnectionState(
  callback: (state: ProjectorWindowConnectionState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureControlBridge();
  connectionStateListeners.add(callback);
  callback(getProjectorConnectionState());
  ensurePollTimerState();

  const handleFocus = () => {
    notifyWindowStatusListeners();
  };
  window.addEventListener('focus', handleFocus);

  return () => {
    connectionStateListeners.delete(callback);
    window.removeEventListener('focus', handleFocus);
    ensurePollTimerState();
  };
}

export function getControlStatusChannelName(): string {
  return CONTROL_CHANNEL_NAME;
}

export function subscribeLiveProjector(
  callback: (state: LiveProjectorState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleWindowEvent = (e: Event) => {
    const detail = (e as CustomEvent<LiveProjectorState>).detail;
    if (detail) callback(detail);
  };

  const handleStorageEvent = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      callback(getLiveProjectorState());
    }
  };

  let ch: BroadcastChannel | null = null;
  const handleChannelMessage = (e: MessageEvent<LiveProjectorState>) => {
    if (e.data) callback(e.data);
  };

  window.addEventListener(WINDOW_EVENT, handleWindowEvent);
  window.addEventListener('storage', handleStorageEvent);

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      ch = new BroadcastChannel(CHANNEL_NAME);
      ch.addEventListener('message', handleChannelMessage);
    } catch {
      ch = null;
    }
  }

  return () => {
    window.removeEventListener(WINDOW_EVENT, handleWindowEvent);
    window.removeEventListener('storage', handleStorageEvent);
    if (ch) {
      ch.removeEventListener('message', handleChannelMessage);
      ch.close();
    }
  };
}

export function projectBibleVerse(payload: LiveBiblePayload): LiveProjectorState {
  const prev = getLiveProjectorState();
  const safeVerse =
    payload.verses.length > 0
      ? Math.max(1, Math.min(payload.verses.length, payload.verseNum))
      : 1;
  return commitLiveState({
    ...prev,
    kind: 'bible',
    isBlank: false,
    bible: {
      ...payload,
      verseNum: safeVerse,
    },
    updatedAt: Date.now(),
  });
}

export function projectHymnSlide(payload: LiveHymnPayload): LiveProjectorState {
  const prev = getLiveProjectorState();
  const safeIndex =
    payload.slides.length > 0
      ? Math.max(0, Math.min(payload.slides.length - 1, payload.slideIndex))
      : 0;
  return commitLiveState({
    ...prev,
    kind: 'hymn',
    isBlank: false,
    hymn: {
      ...payload,
      slideIndex: safeIndex,
    },
    updatedAt: Date.now(),
  });
}

export function stepProjectorSlide(delta: -1 | 1): LiveProjectorState {
  const prev = getLiveProjectorState();
  if (prev.kind === 'bible' && prev.bible && prev.bible.verses.length > 0) {
    const nextVerse = Math.max(
      1,
      Math.min(prev.bible.verses.length, prev.bible.verseNum + delta)
    );
    return commitLiveState({
      ...prev,
      isBlank: false,
      bible: {
        ...prev.bible,
        verseNum: nextVerse,
      },
      updatedAt: Date.now(),
    });
  }
  if (prev.kind === 'hymn' && prev.hymn && prev.hymn.slides.length > 0) {
    const nextIndex = Math.max(
      0,
      Math.min(prev.hymn.slides.length - 1, prev.hymn.slideIndex + delta)
    );
    return commitLiveState({
      ...prev,
      isBlank: false,
      hymn: {
        ...prev.hymn,
        slideIndex: nextIndex,
      },
      updatedAt: Date.now(),
    });
  }
  return prev;
}

export function jumpProjectorSlide(targetIndexOrVerse: number): LiveProjectorState {
  const prev = getLiveProjectorState();
  if (prev.kind === 'bible' && prev.bible && prev.bible.verses.length > 0) {
    const nextVerse = Math.max(
      1,
      Math.min(prev.bible.verses.length, targetIndexOrVerse)
    );
    return commitLiveState({
      ...prev,
      isBlank: false,
      bible: {
        ...prev.bible,
        verseNum: nextVerse,
      },
      updatedAt: Date.now(),
    });
  }
  if (prev.kind === 'hymn' && prev.hymn && prev.hymn.slides.length > 0) {
    const nextIndex = Math.max(
      0,
      Math.min(prev.hymn.slides.length - 1, targetIndexOrVerse)
    );
    return commitLiveState({
      ...prev,
      isBlank: false,
      hymn: {
        ...prev.hymn,
        slideIndex: nextIndex,
      },
      updatedAt: Date.now(),
    });
  }
  return prev;
}

export function setProjectorSlideTheme(isDarkSlide: boolean): LiveProjectorState {
  const prev = getLiveProjectorState();
  return commitLiveState({
    ...prev,
    isDarkSlide,
    updatedAt: Date.now(),
  });
}

export function setProjectorBlank(isBlank: boolean): LiveProjectorState {
  const prev = getLiveProjectorState();
  return commitLiveState({
    ...prev,
    isBlank,
    updatedAt: Date.now(),
  });
}

export function setProjectorHymnLang(langMode: ProjectorLangMode): LiveProjectorState {
  const prev = getLiveProjectorState();
  if (prev.kind !== 'hymn' || !prev.hymn) return prev;
  return commitLiveState({
    ...prev,
    hymn: {
      ...prev.hymn,
      langMode,
    },
    updatedAt: Date.now(),
  });
}

function toUrlSafeBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromUrlSafeBase64(b64: string): string {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeProjectorSnapshotHash(state: LiveProjectorState): string {
  if (typeof window === 'undefined' || state.kind === 'idle') return '';
  try {
    let compact: LiveProjectorState | null = null;
    if (state.kind === 'bible' && state.bible) {
      const safeVerse =
        state.bible.verses.length > 0
          ? Math.max(1, Math.min(state.bible.verses.length, state.bible.verseNum))
          : state.bible.verseNum;
      const activeText =
        state.bible.verses[safeVerse - 1] ?? state.bible.activeVerseText ?? '';
      compact = {
        kind: 'bible',
        isBlank: state.isBlank,
        isDarkSlide: state.isDarkSlide,
        typography: state.typography || getStoredTypography(),
        updatedAt: state.updatedAt,
        bible: {
          bookIdx: state.bible.bookIdx,
          bookName: state.bible.bookName,
          chapterIdx: state.bible.chapterIdx,
          verseNum: safeVerse,
          verses: [],
          versionLabel: state.bible.versionLabel,
          activeVerseText: activeText,
        },
      };
    } else if (state.kind === 'hymn' && state.hymn) {
      const safeIdx =
        state.hymn.slides.length > 0
          ? Math.max(0, Math.min(state.hymn.slides.length - 1, state.hymn.slideIndex))
          : 0;
      const activeSlide = state.hymn.slides[safeIdx];
      compact = {
        kind: 'hymn',
        isBlank: state.isBlank,
        isDarkSlide: state.isDarkSlide,
        typography: state.typography || getStoredTypography(),
        updatedAt: state.updatedAt,
        hymn: {
          hymnId: state.hymn.hymnId,
          hymnNumber: state.hymn.hymnNumber,
          hymnTitle: state.hymn.hymnTitle,
          slideIndex: 0,
          slides: activeSlide ? [activeSlide] : [],
          langMode: state.hymn.langMode,
          languageLabel: state.hymn.languageLabel,
          displaySlideNumber: state.hymn.displaySlideNumber ?? safeIdx + 1,
          displayTotalSlides: state.hymn.displayTotalSlides ?? state.hymn.slides.length,
        },
      };
    }
    if (!compact) return '';
    return `#live=${toUrlSafeBase64(JSON.stringify(compact))}`;
  } catch {
    return '';
  }
}

export function parseProjectorSnapshotHash(hash: string): LiveProjectorState | null {
  if (!hash || !hash.startsWith('#live=')) return null;
  try {
    const encoded = hash.slice('#live='.length).split('&')[0];
    if (!encoded) return null;
    const parsed = JSON.parse(fromUrlSafeBase64(encoded)) as LiveProjectorState;
    if (
      parsed &&
      (parsed.kind === 'idle' || parsed.kind === 'bible' || parsed.kind === 'hymn')
    ) {
      return {
        kind: parsed.kind,
        isBlank: Boolean(parsed.isBlank),
        isDarkSlide: Boolean(parsed.isDarkSlide),
        bible: parsed.bible,
        hymn: parsed.hymn,
        typography: parsed.typography,
        updatedAt: parsed.updatedAt || 0,
      };
    }
  } catch {
    // ignore malformed hash
  }
  return null;
}
