import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cast,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  Maximize2,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import {
  acknowledgeUnexpectedClose,
  closeProjectorWindow,
  isProjectorWindowOpen,
  LiveProjectorState,
  openProjectorWindow,
  ProjectorLangMode,
  ProjectorWindowConnectionState,
  jumpProjectorSlide,
  setProjectorBlank,
  setProjectorHymnLang,
  setProjectorSlideTheme,
  stepProjectorSlide,
  subscribeProjectorConnectionState,
  subscribeProjectorWindowStatus,
  syncProjectorWindow,
  verifyProjectorConnection,
} from '../utils/projectorBus';
import {
  DisplayCapabilities,
  getCastingGuidanceForOS,
  inspectDisplayCapabilities,
  requestExternalDisplayDetection,
  subscribeDisplayChanges,
} from '../utils/displayDetection';

interface ProjectorControlDockProps {
  state: LiveProjectorState;
  onOpenCleanFullView: () => void;
  hasBottomNavOffset?: boolean;
}

const GUIDANCE_DISMISSED_KEY = 'kristu_projector_guidance_dismissed';

export const ProjectorControlDock: React.FC<ProjectorControlDockProps> = ({
  state,
  onOpenCleanFullView,
  hasBottomNavOffset = false,
}) => {
  const [isWindowOpen, setIsWindowOpen] = useState<boolean>(() => isProjectorWindowOpen());
  const [connectionState, setConnectionState] =
    useState<ProjectorWindowConnectionState>('never-opened');
  const [windowNotice, setWindowNotice] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<DisplayCapabilities | null>(null);
  const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
  const [isCheckingDisplays, setIsCheckingDisplays] = useState<boolean>(false);
  const [isVerifyingConnection, setIsVerifyingConnection] = useState<boolean>(false);
  const [dismissedCloseBanner, setDismissedCloseBanner] = useState<boolean>(false);
  const [dismissedGuidanceStrip, setDismissedGuidanceStrip] = useState<boolean>(() => {
    try {
      return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(GUIDANCE_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  const refreshCapabilities = useCallback(async () => {
    const next = await inspectDisplayCapabilities();
    setCapabilities(next);
  }, []);

  useEffect(() => {
    refreshCapabilities();
    const unsubDisplay = subscribeDisplayChanges(() => {
      refreshCapabilities();
    });
    const unsubOpen = subscribeProjectorWindowStatus((open) => {
      setIsWindowOpen(open);
      if (open) {
        setWindowNotice(null);
        setDismissedCloseBanner(false);
      }
    });
    const unsubConn = subscribeProjectorConnectionState((nextConn) => {
      setConnectionState(nextConn);
      if (nextConn === 'closed-unexpectedly') {
        setDismissedCloseBanner(false);
      }
    });

    return () => {
      unsubDisplay();
      unsubOpen();
      unsubConn();
    };
  }, [refreshCapabilities]);

  const handleOpenOrFocusWindow = () => {
    if (capabilities && !capabilities.isBrowserSupported) {
      setIsGuideOpen(true);
      setWindowNotice(
        capabilities.unsupportedReason ||
          'This browser does not support opening a separate movable projector window.'
      );
      return;
    }

    const result = openProjectorWindow();
    if (result === 'blocked') {
      setWindowNotice(
        'Pop-up blocked by browser — please allow pop-ups for this site to open the separate Projector window.'
      );
    } else {
      setWindowNotice(null);
      setDismissedCloseBanner(false);
    }
  };

  const handleSyncOrReconnect = async () => {
    if (!isProjectorWindowOpen()) {
      handleOpenOrFocusWindow();
      return;
    }
    setIsVerifyingConnection(true);
    try {
      syncProjectorWindow();
      const verified = await verifyProjectorConnection(1000);
      if (verified === 'open') {
        setWindowNotice(null);
      }
    } finally {
      setIsVerifyingConnection(false);
    }
  };

  const handleCloseWindow = () => {
    closeProjectorWindow();
    setWindowNotice(null);
    setDismissedCloseBanner(true);
  };

  const handleDismissCloseBanner = () => {
    setDismissedCloseBanner(true);
    acknowledgeUnexpectedClose();
  };

  const handleDismissGuidanceStrip = () => {
    setDismissedGuidanceStrip(true);
    try {
      sessionStorage.setItem(GUIDANCE_DISMISSED_KEY, '1');
    } catch {
      // ignore storage errors
    }
  };

  const handleCheckExternalDisplays = async () => {
    if (isCheckingDisplays) return;
    setIsCheckingDisplays(true);
    try {
      const updated = await requestExternalDisplayDetection();
      setCapabilities(updated);
    } finally {
      setIsCheckingDisplays(false);
    }
  };

  const isBible = state.kind === 'bible' && Boolean(state.bible);
  const isHymn = state.kind === 'hymn' && Boolean(state.hymn);
  const hasContent = isBible || isHymn;

  const canPrev = isBible
    ? (state.bible?.verseNum ?? 1) > 1
    : isHymn
    ? (state.hymn?.slideIndex ?? 0) > 0
    : false;

  const canNext = isBible
    ? (state.bible?.verseNum ?? 1) < (state.bible?.verses.length ?? 1)
    : isHymn
    ? (state.hymn?.slideIndex ?? 0) < ((state.hymn?.slides.length ?? 1) - 1)
    : false;

  const hasHymnEnglish = Boolean(
    isHymn &&
      state.hymn?.slides.some((s) => s.englishLines && s.englishLines.length > 0)
  );

  const liveSummary = (() => {
    if (state.isBlank) {
      return 'Blank Screen · Creation Rotation';
    }
    if (state.kind === 'idle') {
      return 'Projector Ready — Select a verse or stanza';
    }
    if (isBible && state.bible) {
      return `${state.bible.bookName} ${state.bible.chapterIdx + 1}:${state.bible.verseNum} ${state.bible.versionLabel}`;
    }
    if (isHymn && state.hymn) {
      const activeSlide = state.hymn.slides[state.hymn.slideIndex];
      return `Nyimbo ${state.hymn.hymnNumber} · ${activeSlide?.selectLabel || ''}`;
    }
    return 'Projector Ready';
  })();

  const availabilityInfo = (() => {
    if (!capabilities) {
      return {
        badgeLabel: 'Checking Display',
        badgeTone: 'bg-stone-800 border-stone-700 text-stone-300',
        dotTone: 'bg-stone-400',
        headline: 'Checking browser display capabilities...',
        detail: 'Checking whether your browser supports external display detection and separate projection windows.',
      };
    }

    if (!capabilities.isBrowserSupported) {
      return {
        badgeLabel: 'Unsupported Browser',
        badgeTone: 'bg-red-950/90 border-red-700/80 text-red-200',
        dotTone: 'bg-red-400',
        headline: 'Unsupported browser or device for separate projector window',
        detail:
          capabilities.unsupportedReason ||
          'This browser does not support the required projector window APIs.',
      };
    }

    switch (capabilities.externalDisplay) {
      case 'available':
        return {
          badgeLabel:
            capabilities.screenCount && capabilities.screenCount > 1
              ? `${capabilities.screenCount} Displays`
              : 'External Display',
          badgeTone: 'bg-emerald-950/85 border-emerald-700/75 text-emerald-300',
          dotTone: 'bg-emerald-400',
          headline: 'Projector available — external display detected',
          detail: capabilities.externalScreenBounds
            ? `Confirmed ${capabilities.screenCount} connected screens (${capabilities.externalScreenBounds.label || 'External screen'}). Open Projector will place the window onto the external screen automatically.`
            : 'An extended external display is active. You can open the Projector window and move it onto the projector screen.',
        };

      case 'none-detected':
        return {
          badgeLabel: 'No External Display',
          badgeTone: 'bg-amber-950/80 border-amber-700/70 text-amber-200',
          dotTone: 'bg-amber-400',
          headline: 'No external display detected',
          detail:
            'Your browser reports a single display only. Connect your projector via HDMI, USB-C, or wireless cast and switch your display mode to Extend (not Mirror).',
        };

      case 'permission-denied':
        return {
          badgeLabel: 'Permission Denied',
          badgeTone: 'bg-amber-950/80 border-amber-700/70 text-amber-200',
          dotTone: 'bg-amber-400',
          headline: 'External display permission unavailable or denied',
          detail:
            'Window Management permission was denied or disabled. Enable it in browser site permissions to auto-detect screens, or click Open Projector and drag the window manually onto your external display.',
        };

      case 'permission-required':
        return {
          badgeLabel: 'Check Display',
          badgeTone: 'bg-stone-800 border-stone-600 text-stone-200',
          dotTone: 'bg-amber-300',
          headline: 'External display check requires browser permission',
          detail:
            'Click Check External Displays to let your browser detect connected projectors, or open the Projector window and drag it manually.',
        };

      case 'unsupported':
      default:
        return {
          badgeLabel: 'Display Guide',
          badgeTone: 'bg-stone-800 border-stone-700 text-stone-300',
          dotTone: 'bg-stone-400',
          headline: 'Automatic external-display detection is unavailable in this browser',
          detail:
            'Your browser supports the separate Projector window, but does not expose external monitor detection APIs. Open the Projector window and move it manually to your projector display.',
        };
    }
  })();

  const guide = getCastingGuidanceForOS(capabilities?.os ?? 'unknown');
  const showInterruptedBanner = connectionState === 'interrupted';
  const showUnexpectedClosedBanner =
    connectionState === 'closed-unexpectedly' && !dismissedCloseBanner;
  const showInitialGuidanceStrip =
    !isGuideOpen &&
    !isWindowOpen &&
    !dismissedGuidanceStrip &&
    !showInterruptedBanner &&
    !showUnexpectedClosedBanner &&
    !windowNotice &&
    capabilities !== null &&
    (!capabilities.isBrowserSupported || capabilities.externalDisplay !== 'available');

  return (
    <div
      className={`fixed left-1/2 -translate-x-1/2 w-[calc(100%-1rem)] max-w-4xl z-[55] flex flex-col gap-1.5 transition-all ${
        hasBottomNavOffset ? 'bottom-[calc(4.15rem+env(safe-area-inset-bottom))] md:bottom-3' : 'bottom-3'
      }`}
    >
      {/* Expandable Display Detection & Casting Guidance Panel */}
      {isGuideOpen && (
        <div
          role="region"
          aria-label="External Display Detection and Casting Guide"
          className="rounded-2xl bg-stone-900/98 text-stone-100 border border-stone-700/90 shadow-2xl backdrop-blur-md p-3.5 sm:p-4 space-y-3 max-h-[65vh] overflow-y-auto"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${availabilityInfo.dotTone}`} />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white">
                  {availabilityInfo.headline}
                </div>
                <p className="text-xs text-stone-300 mt-0.5 leading-relaxed">
                  {availabilityInfo.detail}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsGuideOpen(false)}
              aria-label="Close display guide"
              className="p-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-300 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Truthful notice when popup window is open without confirmed external monitor */}
          {isWindowOpen && capabilities?.externalDisplay !== 'available' && (
            <div className="px-3 py-2 rounded-xl bg-stone-800/90 border border-stone-700 text-[11px] text-stone-200 flex items-center gap-2">
              <Info className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>
                The separate Projector browser window is open, though an external projector display is not confirmed by the browser. Ensure the window is moved onto your external screen.
              </span>
            </div>
          )}

          {/* Action Row: Permission Check (only when supported & not denied) + Browser Capability Summary */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-800">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-300">
              <span className="px-2 py-0.5 rounded-md bg-stone-800 border border-stone-700">
                Window Mode: {capabilities?.isBrowserSupported ? 'Supported' : 'Unsupported'}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-stone-800 border border-stone-700">
                OS: {guide.osLabel}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-stone-800 border border-stone-700">
                Wireless Cast API:{' '}
                {capabilities?.supportsPresentationApi
                  ? 'Browser Cast Present (Use OS Cast for second display)'
                  : 'Unavailable in browser — use manual OS display settings'}
              </span>
            </div>

            {capabilities?.supportsWindowManagement &&
              capabilities.permissionState !== 'denied' && (
                <button
                  type="button"
                  onClick={handleCheckExternalDisplays}
                  disabled={isCheckingDisplays}
                  className="h-8 px-3 rounded-lg bg-amber-800 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>
                    {isCheckingDisplays
                      ? 'Checking Displays...'
                      : capabilities.permissionState === 'granted'
                      ? 'Refresh Display Check'
                      : 'Check External Displays'}
                  </span>
                </button>
              )}
          </div>

          {/* OS-Specific Connection & Screen Casting Steps */}
          <div className="rounded-xl bg-stone-950/75 border border-stone-800 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
              <Cast className="w-3.5 h-3.5" />
              <span>{guide.headline}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {guide.steps.map((step) => (
                <div
                  key={step.title}
                  className="rounded-lg bg-stone-900/90 border border-stone-800 p-2.5 space-y-1"
                >
                  <div className="text-[11px] font-bold text-stone-100">{step.title}</div>
                  <p className="text-[11px] text-stone-400 leading-relaxed">{step.detail}</p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-stone-400 leading-relaxed pt-1 border-t border-stone-800/80">
              {guide.wirelessGuidance}
            </p>
          </div>
        </div>
      )}

      {/* Connection Interrupted Banner */}
      {showInterruptedBanner && (
        <div
          role="alert"
          className="px-3 py-2 rounded-xl bg-red-950/95 text-red-100 border border-red-700/85 shadow-lg text-xs flex flex-wrap items-center justify-between gap-2 backdrop-blur-md"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-300 shrink-0" />
            <span>
              Projection connection interrupted — communication with the projector window could not be confirmed.
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSyncOrReconnect}
              disabled={isVerifyingConnection}
              className="h-7 px-2.5 rounded-lg bg-red-700 hover:bg-red-600 text-white text-[11px] font-semibold cursor-pointer"
            >
              {isVerifyingConnection ? 'Reconnecting...' : 'Reconnect'}
            </button>
            <button
              type="button"
              onClick={handleOpenOrFocusWindow}
              className="h-7 px-2.5 rounded-lg bg-white text-stone-900 hover:bg-stone-100 text-[11px] font-semibold cursor-pointer"
            >
              Reopen Projector
            </button>
          </div>
        </div>
      )}

      {/* Unexpected Window Closed Recovery Banner */}
      {showUnexpectedClosedBanner && (
        <div
          role="status"
          className="px-3 py-2 rounded-xl bg-amber-950/95 text-amber-100 border border-amber-700/80 shadow-lg text-xs flex flex-wrap items-center justify-between gap-2 backdrop-blur-md"
        >
          <span>
            Projection window closed. Your active hymn or verse is preserved — click Reopen Projector to restore it.
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleOpenOrFocusWindow}
              className="h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-900 text-[11px] font-semibold cursor-pointer"
            >
              Reopen Projector
            </button>
            <button
              type="button"
              onClick={handleDismissCloseBanner}
              aria-label="Dismiss closed projector notice"
              className="p-1 rounded-lg hover:bg-amber-900/70 text-amber-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Display Capability & Connection Guidance Strip (Steps 2-3 before opening projector) */}
      {showInitialGuidanceStrip && capabilities && (
        <div
          role="status"
          className={`px-3 py-2 rounded-xl border shadow-lg text-xs flex flex-wrap items-center justify-between gap-2 backdrop-blur-md ${
            !capabilities.isBrowserSupported
              ? 'bg-red-950/95 text-red-100 border-red-700/85'
              : 'bg-stone-900/95 text-stone-200 border-stone-700/90'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-2 h-2 rounded-full shrink-0 ${availabilityInfo.dotTone}`} />
            <span className="truncate sm:whitespace-normal">{availabilityInfo.headline}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {capabilities.supportsWindowManagement &&
              capabilities.permissionState === 'prompt' && (
                <button
                  type="button"
                  onClick={handleCheckExternalDisplays}
                  disabled={isCheckingDisplays}
                  className="h-7 px-2.5 rounded-lg bg-amber-800 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                >
                  {isCheckingDisplays ? 'Checking...' : 'Check Displays'}
                </button>
              )}
            <button
              type="button"
              onClick={() => setIsGuideOpen(true)}
              className="h-7 px-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 border border-stone-600 text-stone-100 text-[11px] font-semibold cursor-pointer"
            >
              Connection Guide
            </button>
            <button
              type="button"
              onClick={handleDismissGuidanceStrip}
              aria-label="Dismiss display guidance notice"
              className="p-1 rounded-lg hover:bg-stone-800 text-stone-400 hover:text-stone-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Popup Blocked / Browser Unsupported Notice */}
      {windowNotice && (
        <div
          role="status"
          className="px-3 py-2 rounded-xl bg-amber-950/95 text-amber-100 border border-amber-700/80 shadow-lg text-xs flex items-center justify-between gap-2 backdrop-blur-md"
        >
          <span>{windowNotice}</span>
          <button
            type="button"
            onClick={() => setWindowNotice(null)}
            aria-label="Dismiss projector window notice"
            className="p-1 rounded-lg hover:bg-amber-900/70 text-amber-200 shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="px-3 py-2.5 rounded-2xl bg-stone-900/95 dark:bg-stone-900/95 text-stone-100 border border-stone-700/90 shadow-2xl backdrop-blur-md flex flex-wrap items-center justify-between gap-2">
        {/* Left: Live Indicator, Current Projected Item & Honest Display Status */}
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              state.isBlank || state.kind === 'idle'
                ? 'bg-stone-400'
                : 'bg-emerald-400'
            }`}
          />
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 shrink-0">
            Control
          </span>
          <span className="text-xs font-semibold text-white truncate max-w-[155px] sm:max-w-[215px]">
            {liveSummary}
          </span>
          <button
            type="button"
            onClick={() => setIsGuideOpen((prev) => !prev)}
            title="External display status and screen casting guide"
            aria-expanded={isGuideOpen}
            className={`inline-flex items-center gap-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-md border transition-colors cursor-pointer shrink-0 ${availabilityInfo.badgeTone}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${availabilityInfo.dotTone}`} />
            <span>{availabilityInfo.badgeLabel}</span>
          </button>
        </div>

        {/* Center/Right: Prev / Jump / Next + Slide Controls (visible ONLY on Control Device) */}
        <div className="flex flex-wrap items-center gap-1.5 ml-auto">
          {hasContent && (
            <>
              <button
                type="button"
                onClick={() => stepProjectorSlide(-1)}
                disabled={!canPrev}
                aria-label="Previous projected slide"
                title="Previous slide"
                className="h-8 px-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 disabled:opacity-35 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Prev</span>
              </button>

              {isBible && state.bible && (
                <select
                  aria-label="Select projected verse"
                  value={state.bible.verseNum}
                  onChange={(e) => jumpProjectorSlide(parseInt(e.target.value, 10))}
                  className="h-8 px-2 rounded-lg bg-stone-800 border border-stone-700 text-xs font-semibold text-stone-100"
                >
                  {state.bible.verses.map((_, i) => (
                    <option key={i + 1} value={i + 1}>
                      v.{i + 1}/{state.bible!.verses.length}
                    </option>
                  ))}
                </select>
              )}

              {isHymn && state.hymn && (
                <select
                  aria-label="Select projected stanza slide"
                  value={state.hymn.slideIndex}
                  onChange={(e) => jumpProjectorSlide(parseInt(e.target.value, 10))}
                  className="h-8 px-2 rounded-lg bg-stone-800 border border-stone-700 text-xs font-semibold text-stone-100 max-w-[130px]"
                >
                  {state.hymn.slides.map((s, idx) => (
                    <option key={s.id} value={idx}>
                      {idx + 1}/{state.hymn!.slides.length} · {s.selectLabel}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => stepProjectorSlide(1)}
                disabled={!canNext}
                aria-label="Next projected slide"
                title="Next slide"
                className="h-8 px-2.5 rounded-lg bg-amber-800 hover:bg-amber-700 disabled:opacity-35 text-white text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {hasHymnEnglish && state.hymn && (
            <select
              aria-label="Projector slide language"
              value={state.hymn.langMode}
              onChange={(e) => setProjectorHymnLang(e.target.value as ProjectorLangMode)}
              className="h-8 px-2 rounded-lg bg-stone-800 border border-stone-700 text-xs font-semibold text-stone-100"
            >
              <option value="bemba">{state.hymn.languageLabel}</option>
              <option value="english">English</option>
              <option value="side-by-side">Dual</option>
            </select>
          )}

          <button
            type="button"
            onClick={() => setProjectorBlank(!state.isBlank)}
            title={
              state.isBlank
                ? 'Return from Blank Creation Slideshow to active slide'
                : 'Show rotating Creation scenes on projector'
            }
            className={`h-8 px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
              state.isBlank
                ? 'bg-emerald-700 hover:bg-emerald-600 text-white'
                : 'bg-stone-800 hover:bg-stone-700 text-stone-200'
            }`}
          >
            {state.isBlank ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{state.isBlank ? 'Show' : 'Blank'}</span>
          </button>

          <button
            type="button"
            onClick={() => setProjectorSlideTheme(!state.isDarkSlide)}
            title={state.isDarkSlide ? 'Switch projector to White slide' : 'Switch projector to Dark slide'}
            aria-label="Toggle projector background theme"
            className="w-8 h-8 rounded-lg bg-stone-800 hover:bg-stone-700 flex items-center justify-center transition-colors cursor-pointer"
          >
            {state.isDarkSlide ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onOpenCleanFullView}
            title="View clean projector output on this screen (Esc or double-click to return)"
            className="h-8 px-2.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-stone-100 text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Screen</span>
          </button>

          {isWindowOpen ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleOpenOrFocusWindow}
                title="Bring dedicated Projector window to front"
                className={`h-8 px-2.5 rounded-lg text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  connectionState === 'interrupted'
                    ? 'bg-red-700 hover:bg-red-600'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>
                  {connectionState === 'interrupted' ? 'Projector Window' : 'Focus Projector'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleSyncOrReconnect}
                disabled={isVerifyingConnection}
                title="Verify connection and resend current live slide to Projector window"
                aria-label="Update projector window"
                className="w-8 h-8 rounded-lg bg-stone-800 hover:bg-stone-700 disabled:opacity-50 text-stone-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isVerifyingConnection ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleCloseWindow}
                title="Close dedicated Projector window"
                aria-label="Close projector window"
                className="h-8 px-2 rounded-lg bg-stone-800 hover:bg-red-700 text-stone-200 hover:text-white text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Close</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleOpenOrFocusWindow}
              title="Open dedicated clean Projector window (movable to a second monitor / projector)"
              className="h-8 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-900 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Monitor className="w-3.5 h-3.5 text-amber-900" />
              <span>
                {connectionState === 'closed-unexpectedly' ? 'Reopen Projector' : 'Open Projector'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
