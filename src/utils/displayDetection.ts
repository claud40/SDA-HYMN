export type DeviceOS =
  | 'windows'
  | 'macos'
  | 'linux'
  | 'chromeos'
  | 'ios'
  | 'android'
  | 'unknown';

export type ExternalDisplayAvailability =
  | 'available'
  | 'none-detected'
  | 'permission-required'
  | 'permission-denied'
  | 'unsupported';

export type PermissionStateValue = 'granted' | 'denied' | 'prompt' | 'unavailable';

export interface ExternalScreenBounds {
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
  label?: string;
}

export interface DisplayCapabilities {
  os: DeviceOS;
  isMobileDevice: boolean;
  supportsWindowOpen: boolean;
  supportsSeparateWindow: boolean;
  supportsBroadcastChannel: boolean;
  supportsLocalStorage: boolean;
  supportsIsExtended: boolean;
  supportsWindowManagement: boolean;
  supportsPresentationApi: boolean;
  isBrowserSupported: boolean;
  unsupportedReason: string | null;
  permissionState: PermissionStateValue;
  externalDisplay: ExternalDisplayAvailability;
  screenCount: number | null;
  externalScreenBounds: ExternalScreenBounds | null;
}

export interface CastingGuideStep {
  title: string;
  detail: string;
}

export interface CastingGuide {
  os: DeviceOS;
  osLabel: string;
  headline: string;
  steps: CastingGuideStep[];
  wirelessGuidance: string;
}

interface ScreenDetailedLike {
  isPrimary?: boolean;
  isInternal?: boolean;
  label?: string;
  availLeft?: number;
  availTop?: number;
  availWidth?: number;
  availHeight?: number;
}

interface ScreenDetailsLike extends EventTarget {
  screens: ScreenDetailedLike[];
  currentScreen?: ScreenDetailedLike;
}

interface WindowWithScreenApis extends Window {
  getScreenDetails?: () => Promise<ScreenDetailsLike>;
  PresentationRequest?: unknown;
}

interface ScreenWithExtended extends Screen {
  isExtended?: boolean;
}

interface NavigatorWithUAData extends Navigator {
  userAgentData?: {
    platform?: string;
    mobile?: boolean;
  };
}

let cachedScreenDetails: ScreenDetailsLike | null = null;
let cachedExternalScreenBounds: ExternalScreenBounds | null = null;
let cachedPermissionDenied = false;
let activeScreenDetailsListener: (() => void) | null = null;
const displayChangeSubscribers = new Set<() => void>();

function notifyDisplayChangeSubscribers(): void {
  displayChangeSubscribers.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  });
}

function attachScreenDetailsListener(details: ScreenDetailsLike): void {
  if (cachedScreenDetails === details && activeScreenDetailsListener) return;
  if (cachedScreenDetails && activeScreenDetailsListener) {
    try {
      cachedScreenDetails.removeEventListener('screenschange', activeScreenDetailsListener);
    } catch {
      // ignore
    }
  }
  cachedScreenDetails = details;
  const handler = () => {
    updateBoundsFromScreenDetails(details);
    notifyDisplayChangeSubscribers();
  };
  activeScreenDetailsListener = handler;
  try {
    details.addEventListener('screenschange', handler);
  } catch {
    // ignore listener errors
  }
}

function updateBoundsFromScreenDetails(details: ScreenDetailsLike | null): {
  screenCount: number | null;
  externalBounds: ExternalScreenBounds | null;
} {
  if (!details || !Array.isArray(details.screens)) {
    cachedExternalScreenBounds = null;
    return { screenCount: null, externalBounds: null };
  }

  const screens = details.screens;
  const external =
    screens.find((s) => s.isPrimary === false) ||
    screens.find((s) => s.isInternal === false) ||
    (screens.length > 1 ? screens[1] : undefined);

  if (
    external &&
    typeof external.availWidth === 'number' &&
    typeof external.availHeight === 'number'
  ) {
    cachedExternalScreenBounds = {
      availLeft: external.availLeft ?? 0,
      availTop: external.availTop ?? 0,
      availWidth: external.availWidth,
      availHeight: external.availHeight,
      label: external.label,
    };
  } else {
    cachedExternalScreenBounds = null;
  }

  return {
    screenCount: screens.length,
    externalBounds: cachedExternalScreenBounds,
  };
}

export function getPreferredExternalScreenBounds(): ExternalScreenBounds | null {
  if (cachedScreenDetails) {
    updateBoundsFromScreenDetails(cachedScreenDetails);
  }
  return cachedExternalScreenBounds;
}

export function detectDeviceOS(): DeviceOS {
  if (typeof navigator === 'undefined') return 'unknown';

  const nav = navigator as NavigatorWithUAData;
  const ua = (navigator.userAgent || '').toLowerCase();
  const uaPlatform = (nav.userAgentData?.platform || navigator.platform || '').toLowerCase();
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  if (/iphone|ipad|ipod/.test(ua) || (uaPlatform.includes('mac') && maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/android/.test(ua) || uaPlatform.includes('android')) {
    return 'android';
  }
  if (/cros/.test(ua) || uaPlatform.includes('chrome os') || uaPlatform.includes('chromeos')) {
    return 'chromeos';
  }
  if (uaPlatform.includes('win') || /windows/.test(ua)) {
    return 'windows';
  }
  if (uaPlatform.includes('mac') || /macintosh|mac os x/.test(ua)) {
    return 'macos';
  }
  if (uaPlatform.includes('linux') || /linux|x11/.test(ua)) {
    return 'linux';
  }
  return 'unknown';
}

function checkLocalStorageAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const testKey = '__kristu_storage_probe__';
    window.localStorage.setItem(testKey, '1');
    window.localStorage.removeItem(testKey);
    return true;
  } catch {
    return false;
  }
}

async function queryWindowManagementPermission(): Promise<PermissionStateValue> {
  if (cachedPermissionDenied) return 'denied';
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unavailable';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'window-management' as PermissionName,
    });
    if (status.state === 'denied') {
      cachedPermissionDenied = true;
    } else if (status.state === 'granted') {
      cachedPermissionDenied = false;
    }
    status.onchange = () => {
      cachedPermissionDenied = status.state === 'denied';
      notifyDisplayChangeSubscribers();
    };
    return status.state;
  } catch {
    return 'unavailable';
  }
}

export async function inspectDisplayCapabilities(): Promise<DisplayCapabilities> {
  const os = detectDeviceOS();
  const isMobileDevice = os === 'ios' || os === 'android';

  if (typeof window === 'undefined') {
    return {
      os,
      isMobileDevice,
      supportsWindowOpen: false,
      supportsSeparateWindow: false,
      supportsBroadcastChannel: false,
      supportsLocalStorage: false,
      supportsIsExtended: false,
      supportsWindowManagement: false,
      supportsPresentationApi: false,
      isBrowserSupported: false,
      unsupportedReason: 'Browser window environment is unavailable.',
      permissionState: 'unavailable',
      externalDisplay: 'unsupported',
      screenCount: null,
      externalScreenBounds: null,
    };
  }

  const win = window as WindowWithScreenApis;
  const scr = window.screen as ScreenWithExtended | undefined;
  const supportsWindowOpen = typeof window.open === 'function';
  const supportsBroadcastChannel = typeof BroadcastChannel !== 'undefined';
  const supportsLocalStorage = checkLocalStorageAvailable();
  const supportsSyncChannel = supportsBroadcastChannel || supportsLocalStorage;
  const supportsSeparateWindow = supportsWindowOpen && supportsSyncChannel && !isMobileDevice;
  const supportsIsExtended = Boolean(scr && typeof scr.isExtended === 'boolean');
  const supportsWindowManagement = typeof win.getScreenDetails === 'function';
  const supportsPresentationApi = 'PresentationRequest' in win;

  let unsupportedReason: string | null = null;
  if (!supportsWindowOpen || !supportsSyncChannel) {
    unsupportedReason =
      'This browser does not support the window or cross-window messaging APIs required for an independent projector display.';
  } else if (isMobileDevice) {
    unsupportedReason =
      'Mobile browsers cannot move a separate popup window onto an external projector display. Use a desktop browser for dual-screen projection, or use OS screen mirroring with Screen preview.';
  }

  const isBrowserSupported = supportsSeparateWindow;

  let permissionState: PermissionStateValue = supportsWindowManagement
    ? await queryWindowManagementPermission()
    : 'unavailable';

  let screenCount: number | null = null;
  let externalBounds: ExternalScreenBounds | null = cachedExternalScreenBounds;

  if (supportsWindowManagement && permissionState === 'granted' && win.getScreenDetails) {
    try {
      const details = cachedScreenDetails || (await win.getScreenDetails());
      attachScreenDetailsListener(details);
      const parsed = updateBoundsFromScreenDetails(details);
      screenCount = parsed.screenCount;
      externalBounds = parsed.externalBounds;
    } catch (err) {
      const errName = (err as { name?: string })?.name;
      if (errName === 'NotAllowedError' || errName === 'SecurityError') {
        cachedPermissionDenied = true;
        permissionState = 'denied';
      }
    }
  }

  let externalDisplay: ExternalDisplayAvailability = 'unsupported';
  if (screenCount !== null) {
    externalDisplay = screenCount > 1 ? 'available' : 'none-detected';
  } else if (supportsIsExtended && scr) {
    externalDisplay = scr.isExtended ? 'available' : 'none-detected';
  } else if (supportsWindowManagement) {
    if (permissionState === 'denied') {
      externalDisplay = 'permission-denied';
    } else if (permissionState === 'prompt' || permissionState === 'unavailable') {
      externalDisplay = 'permission-required';
    }
  }

  return {
    os,
    isMobileDevice,
    supportsWindowOpen,
    supportsSeparateWindow,
    supportsBroadcastChannel,
    supportsLocalStorage,
    supportsIsExtended,
    supportsWindowManagement,
    supportsPresentationApi,
    isBrowserSupported,
    unsupportedReason,
    permissionState,
    externalDisplay,
    screenCount,
    externalScreenBounds: externalBounds,
  };
}

export async function requestExternalDisplayDetection(): Promise<DisplayCapabilities> {
  const baseline = await inspectDisplayCapabilities();
  if (typeof window === 'undefined') return baseline;

  const win = window as WindowWithScreenApis;
  if (!baseline.supportsWindowManagement || !win.getScreenDetails) {
    return baseline;
  }
  if (baseline.permissionState === 'denied' || cachedPermissionDenied) {
    return {
      ...baseline,
      permissionState: 'denied',
      externalDisplay: baseline.supportsIsExtended
        ? baseline.externalDisplay
        : 'permission-denied',
    };
  }

  try {
    const details = await win.getScreenDetails();
    attachScreenDetailsListener(details);
    const { screenCount, externalBounds } = updateBoundsFromScreenDetails(details);
    const hasExternal = (screenCount ?? 0) > 1;
    notifyDisplayChangeSubscribers();
    return {
      ...baseline,
      permissionState: 'granted',
      screenCount,
      externalScreenBounds: externalBounds,
      externalDisplay: hasExternal ? 'available' : 'none-detected',
    };
  } catch (err) {
    const errName = (err as { name?: string })?.name;
    const isDenied = errName === 'NotAllowedError' || errName === 'SecurityError';
    if (isDenied) {
      cachedPermissionDenied = true;
    }
    notifyDisplayChangeSubscribers();
    return {
      ...baseline,
      permissionState: isDenied ? 'denied' : 'unavailable',
      externalDisplay: baseline.supportsIsExtended
        ? baseline.externalDisplay
        : isDenied
        ? 'permission-denied'
        : 'unsupported',
    };
  }
}

export function subscribeDisplayChanges(onChange: () => void): () => void {
  displayChangeSubscribers.add(onChange);
  if (typeof window === 'undefined') {
    return () => {
      displayChangeSubscribers.delete(onChange);
    };
  }

  const handleScreenChange = () => onChange();
  const scr = window.screen as (Screen & EventTarget) | undefined;
  try {
    scr?.addEventListener?.('change', handleScreenChange);
  } catch {
    // ignore unsupported screen change event
  }
  window.addEventListener('focus', handleScreenChange);

  return () => {
    displayChangeSubscribers.delete(onChange);
    try {
      scr?.removeEventListener?.('change', handleScreenChange);
    } catch {
      // ignore
    }
    window.removeEventListener('focus', handleScreenChange);
  };
}

export function getCastingGuidanceForOS(os: DeviceOS): CastingGuide {
  switch (os) {
    case 'windows':
      return {
        os: 'windows',
        osLabel: 'Windows',
        headline: 'Connect a projector or external display on Windows',
        steps: [
          {
            title: '1. Connect Cable (HDMI / USB-C / VGA)',
            detail:
              'Plug the projector cable or adapter firmly into your Windows PC and power on the projector.',
          },
          {
            title: '2. Switch to Extend Display Mode',
            detail:
              'Press Win + P and choose Extend (or go to Settings → System → Display → Multiple displays → Extend these displays) so the congregation only sees the projector screen.',
          },
          {
            title: '3. Move the Projector Window',
            detail:
              'Click Open Projector, drag the separate Projector window onto the extended monitor, and maximize it (or press Win + Shift + Right/Left Arrow).',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Press Win + K on Windows to connect to a Miracast/wireless display, then press Win + P and select Extend.',
      };

    case 'macos':
      return {
        os: 'macos',
        osLabel: 'macOS',
        headline: 'Connect a projector or external display on macOS',
        steps: [
          {
            title: '1. Connect Cable (HDMI / USB-C / Adapter)',
            detail:
              'Connect your Mac to the projector via HDMI or a USB-C/Thunderbolt display adapter.',
          },
          {
            title: '2. Set Display to Extended (Not Mirror)',
            detail:
              'Open System Settings → Displays, select the projector, and set "Use as" to Extended display so your main window stays private.',
          },
          {
            title: '3. Move the Projector Window',
            detail:
              'Click Open Projector, drag the separate Projector window onto the projector display, and click the green full-screen button.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Open Control Center → Screen Mirroring in the menu bar, choose your AirPlay TV/projector, and set it to Use as Separate Display.',
      };

    case 'chromeos':
      return {
        os: 'chromeos',
        osLabel: 'ChromeOS',
        headline: 'Connect a projector or external display on Chromebook',
        steps: [
          {
            title: '1. Connect HDMI or USB-C Cable',
            detail: 'Plug the projector cable into your Chromebook.',
          },
          {
            title: '2. Turn Off Mirroring (Extend Mode)',
            detail:
              'Open Settings → Device → Displays and ensure "Mirror Built-in Display" is turned off.',
          },
          {
            title: '3. Place the Projector Window',
            detail:
              'Click Open Projector and drag the window onto the extended projector screen.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Use your browser Cast menu (Chromecast) only if your projector has a Cast receiver, or use HDMI for full offline reliability.',
      };

    case 'linux':
      return {
        os: 'linux',
        osLabel: 'Linux',
        headline: 'Connect a projector or external display on Linux',
        steps: [
          {
            title: '1. Connect HDMI / DisplayPort / USB-C',
            detail: 'Connect your projector cable and confirm the projector input source.',
          },
          {
            title: '2. Choose Join / Extend Displays',
            detail:
              'Open Settings → Displays and choose Join Displays (Extend) instead of Mirror so your operator controls remain private.',
          },
          {
            title: '3. Move the Projector Window',
            detail:
              'Click Open Projector and drag the separate window onto the external screen.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Browser-level wireless casting is not standardized on Linux; connect via HDMI/DisplayPort or your desktop environment wireless display tool.',
      };

    case 'android':
      return {
        os: 'android',
        osLabel: 'Android',
        headline: 'Projecting from an Android phone or tablet',
        steps: [
          {
            title: '1. Separate Window Limitation',
            detail:
              'Android mobile browsers do not support moving a separate popup browser window onto a second screen independently.',
          },
          {
            title: '2. Cast or Connect via USB-C HDMI',
            detail:
              'Swipe down Quick Settings → tap Cast / Smart View / Wireless Display (or attach a supported USB-C to HDMI adapter), then use the Screen button for clean full-screen slides.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Use Android system Cast / Smart View; browser permissions cannot override Android windowing limits.',
      };

    case 'ios':
      return {
        os: 'ios',
        osLabel: 'iPhone / iPad',
        headline: 'Projecting from iOS / iPadOS',
        steps: [
          {
            title: '1. Separate Window Limitation',
            detail:
              'Safari on iPhone and iPad cannot manage an independent second-monitor browser window.',
          },
          {
            title: '2. AirPlay or HDMI Adapter',
            detail:
              'Open Control Center → Screen Mirroring to cast via AirPlay (or connect a Lightning/USB-C Digital AV HDMI adapter), then tap Screen for clean full-screen slides.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Apple AirPlay is controlled from iOS Control Center rather than browser APIs.',
      };

    case 'unknown':
    default:
      return {
        os: 'unknown',
        osLabel: 'Desktop / External Display',
        headline: 'Connect an external projector or display',
        steps: [
          {
            title: '1. Connect via HDMI, USB-C, or VGA',
            detail: 'Connect your device to the projector and select the matching input source.',
          },
          {
            title: '2. Enable Extended Display Mode',
            detail:
              'In your system Display Settings (Windows: Win + P → Extend; macOS: Displays → Extended display), set the projector as an extended screen.',
          },
          {
            title: '3. Move the Projector Window',
            detail:
              'Click Open Projector and drag the separate Projector window onto the projector display.',
          },
        ],
        wirelessGuidance:
          'Wireless casting: Use Windows Cast (Win + K), macOS AirPlay Screen Mirroring, or your device display menu when supported.',
      };
  }
}

export function resetDisplayDetectionCacheForTests(): void {
  cachedScreenDetails = null;
  cachedExternalScreenBounds = null;
  cachedPermissionDenied = false;
  activeScreenDetailsListener = null;
  displayChangeSubscribers.clear();
}
