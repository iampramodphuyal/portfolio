// Browser-only probes, loaded with a dynamic import() once the page is idle.
// DOM access stays inside functions so node:test can import hashId.
import type { BotInputs } from "@/util/bot-verdict";

export type Probe<T = unknown> =
  | { status: "ok" | "noised"; value: T }
  | { status: "unsupported" | "timeout" | "error" };
export type Receipt = Record<string, Record<string, Probe>>;

type NavigatorExtras = Navigator & {
  userAgentData?: {
    brands: { brand: string; version: string }[];
    mobile: boolean;
    platform: string;
    getHighEntropyValues(hints: string[]): Promise<Record<string, unknown>>;
  };
  deviceMemory?: number;
  connection?: { effectiveType?: string; rtt?: number; downlink?: number; saveData?: boolean };
  globalPrivacyControl?: boolean;
};

// ponytail: FNV-1a, 32-bit. A display ID, not a security hash — and unlike
// crypto.subtle it works off-HTTPS (phone testing over a LAN IP).
function fnv(bytes: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export const hashId = (input: string) => fnv(new TextEncoder().encode(input));

const ok = <T>(value: T): Probe<T> => ({ status: "ok", value });

function read<T>(fn: () => T | null | undefined): Probe<T> {
  try {
    const value = fn();
    return value === undefined || value === null ? { status: "unsupported" } : ok(value);
  } catch {
    return { status: "error" };
  }
}

async function readAsync<T>(fn: () => Promise<T> | undefined, ms = 1000): Promise<Probe<T>> {
  try {
    const p = fn();
    if (!p) return { status: "unsupported" };
    const timeout = new Promise<Probe<T>>((r) => setTimeout(() => r({ status: "timeout" }), ms));
    return await Promise.race([p.then(ok), timeout]);
  } catch {
    return { status: "error" };
  }
}

const yieldToMain = () => new Promise((r) => setTimeout(r, 0));

function mq(feature: string, values: string[]): Probe<string> {
  return read(() => values.find((v) => matchMedia(`(${feature}: ${v})`).matches));
}

// Two checks because browsers noise differently: Safari re-randomizes every
// read (two renders differ), Brave holds one noise pattern per session (two
// renders match, but a solid fill no longer reads back exact).
function canvasProbe(): Probe<string> {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 220;
    canvas.height = 30;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return { status: "unsupported" };
    const render = () => {
      ctx.clearRect(0, 0, 220, 30);
      ctx.textBaseline = "top";
      ctx.font = "14px Arial";
      ctx.fillStyle = "#f60";
      ctx.fillRect(125, 1, 62, 20);
      ctx.fillStyle = "#069";
      ctx.fillText("pp receipt, 😃 ~ 0.1", 2, 15);
      ctx.fillStyle = "rgba(102, 204, 0, 0.7)";
      ctx.fillText("pp receipt, 😃 ~ 0.1", 4, 17);
      return fnv(ctx.getImageData(0, 0, 220, 30).data);
    };
    const first = render();
    const second = render();

    const pixel = document.createElement("canvas");
    pixel.width = pixel.height = 1;
    const pctx = pixel.getContext("2d", { willReadFrequently: true })!;
    pctx.fillStyle = "rgb(10, 20, 30)";
    pctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = pctx.getImageData(0, 0, 1, 1).data;
    const exact = r === 10 && g === 20 && b === 30;

    return { status: first === second && exact ? "ok" : "noised", value: first };
  } catch {
    return { status: "error" };
  }
}

function webglProbe(): { gpu: Probe<string>; webgl: Probe<string> } {
  try {
    const canvas = document.createElement("canvas");
    // low-power: don't wake a dual-GPU Mac's discrete card just to read names.
    const gl = canvas.getContext("webgl", { powerPreference: "low-power" });
    if (!gl) return { gpu: { status: "unsupported" }, webgl: { status: "unsupported" } };
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const vendor = gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR);
    const renderer = gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    const params = [
      gl.MAX_TEXTURE_SIZE,
      gl.MAX_RENDERBUFFER_SIZE,
      gl.MAX_VERTEX_ATTRIBS,
      gl.MAX_VIEWPORT_DIMS,
      gl.ALIASED_LINE_WIDTH_RANGE,
      gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS,
      gl.MAX_FRAGMENT_UNIFORM_VECTORS,
    ].map((p) => {
      const v = gl.getParameter(p);
      return ArrayBuffer.isView(v) ? Array.from(v as Int32Array) : v;
    });
    const hash = hashId(JSON.stringify([params, gl.getSupportedExtensions()]));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { gpu: ok(`${vendor} · ${renderer}`), webgl: ok(hash) };
  } catch {
    return { gpu: { status: "error" }, webgl: { status: "error" } };
  }
}

// Oscillator through a compressor: the float output differs by audio stack.
async function audioRender(): Promise<string> {
  const Ctx =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  const ctx = new Ctx(1, 5000, 44100);
  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -50;
  comp.knee.value = 40;
  comp.ratio.value = 12;
  comp.attack.value = 0;
  comp.release.value = 0.25;
  osc.connect(comp);
  comp.connect(ctx.destination);
  osc.start(0);
  const buffer = await ctx.startRendering();
  const slice = buffer.getChannelData(0).slice(4500, 5000);
  return fnv(new Uint8Array(slice.buffer));
}

async function audioProbe(): Promise<Probe<string>> {
  if (!window.OfflineAudioContext && !("webkitOfflineAudioContext" in window)) {
    return { status: "unsupported" };
  }
  const first = await readAsync(audioRender);
  if (first.status !== "ok") return first;
  const second = await readAsync(audioRender);
  // A slow or failed re-render says nothing about noise.
  if (second.status !== "ok") return first;
  return second.value === first.value ? first : { status: "noised", value: first.value };
}

// measureText on one canvas, no DOM nodes: no layout per font.
export function detectFonts(names: string[]): string[] {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return [];
  const sample = "mmmmmmmmmmlli10OQ";
  const bases = ["monospace", "sans-serif", "serif"];
  const width = (font: string) => {
    ctx.font = `72px ${font}`;
    return ctx.measureText(sample).width;
  };
  const baseWidths = bases.map(width);
  return names.filter((name) =>
    bases.some((base, i) => width(`"${name}", ${base}`) !== baseWidths[i]),
  );
}

const COMMON_FONTS = [
  "Arial", "Arial Black", "Arial Narrow", "Calibri", "Cambria", "Candara", "Comic Sans MS",
  "Consolas", "Constantia", "Corbel", "Courier New", "Franklin Gothic Medium", "Gabriola",
  "Georgia", "Impact", "Lucida Console", "Lucida Sans Unicode", "Palatino Linotype",
  "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana", "Webdings",
  "American Typewriter", "Avenir", "Avenir Next", "Baskerville", "Didot", "Futura",
  "Geneva", "Gill Sans", "Helvetica", "Helvetica Neue", "Menlo", "Monaco", "Optima",
  "SF Pro", "SF Mono", "Hoefler Text", "DejaVu Sans", "DejaVu Sans Mono", "Liberation Sans",
  "Liberation Mono", "Ubuntu", "Ubuntu Mono", "Noto Sans", "Cantarell", "Roboto",
  "Fira Code", "JetBrains Mono", "Source Code Pro",
];

function notificationMismatch(): Promise<boolean> | undefined {
  if (!("Notification" in window) || !navigator.permissions) return undefined;
  return navigator.permissions
    .query({ name: "notifications" as PermissionName })
    .then((s) => Notification.permission === "denied" && s.state === "prompt");
}

const ID_KEYS = [
  "device.screen", "device.availScreen", "device.pixelRatio", "device.colorDepth",
  "device.cores", "device.memoryGB", "device.touchPoints", "device.platform", "device.gpu",
  "browser.userAgent", "browser.uaBrands", "browser.uaHighEntropy", "browser.languages",
  "browser.timezone", "browser.pdfViewer", "preferences.colorGamut",
  "preferences.dynamicRange", "preferences.pointer", "rendering.canvas", "rendering.webgl",
  "rendering.intl", "audio.render", "fonts.detected",
];

export type Collected = {
  display: Record<string, Record<string, unknown>>;
  id: string;
  signalCount: number;
  noised: boolean;
  bot: Omit<BotInputs, "serverUa">;
};

export async function collectReceipt(): Promise<Collected> {
  const nav = navigator as NavigatorExtras;
  // Async probes start first so they overlap the synchronous ones.
  const audioP = audioProbe();
  const highEntropyP = readAsync(() =>
    nav.userAgentData?.getHighEntropyValues([
      "platformVersion", "architecture", "bitness", "model", "fullVersionList",
    ]),
  );
  const notificationP = readAsync(notificationMismatch);

  const device: Record<string, Probe> = {
    screen: read(() => `${screen.width}x${screen.height}`),
    availScreen: read(() => `${screen.availWidth}x${screen.availHeight}`),
    pixelRatio: read(() => devicePixelRatio),
    colorDepth: read(() => screen.colorDepth),
    cores: read(() => nav.hardwareConcurrency),
    memoryGB: read(() => nav.deviceMemory),
    touchPoints: read(() => nav.maxTouchPoints),
    platform: read(() => nav.platform || null),
  };
  const browser: Record<string, Probe> = {
    userAgent: read(() => nav.userAgent),
    uaBrands: read(() =>
      nav.userAgentData && {
        brands: nav.userAgentData.brands.map((b) => `${b.brand} ${b.version}`).join(", "),
        mobile: nav.userAgentData.mobile,
        platform: nav.userAgentData.platform,
      },
    ),
    languages: read(() => nav.languages?.join(", ")),
    timezone: read(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    utcOffsetMin: read(() => -new Date().getTimezoneOffset()),
    cookies: read(() => nav.cookieEnabled),
    globalPrivacyControl: read(() => nav.globalPrivacyControl),
    pdfViewer: read(() => nav.pdfViewerEnabled),
  };
  const preferences: Record<string, Probe> = {
    colorScheme: mq("prefers-color-scheme", ["dark", "light"]),
    reducedMotion: mq("prefers-reduced-motion", ["reduce", "no-preference"]),
    contrast: mq("prefers-contrast", ["more", "less", "custom", "no-preference"]),
    forcedColors: mq("forced-colors", ["active", "none"]),
    colorGamut: mq("color-gamut", ["rec2020", "p3", "srgb"]),
    dynamicRange: mq("dynamic-range", ["high", "standard"]),
    pointer: mq("pointer", ["fine", "coarse", "none"]),
    hover: mq("hover", ["hover", "none"]),
  };
  const storage: Record<string, Probe> = {
    localStorage: read(() => typeof localStorage !== "undefined"),
    sessionStorage: read(() => typeof sessionStorage !== "undefined"),
    indexedDB: read(() => typeof indexedDB !== "undefined"),
    connection: read(() => {
      const c = nav.connection;
      return c && {
        type: c.effectiveType,
        rttMs: c.rtt,
        downlinkMbps: c.downlink,
        saveData: c.saveData,
      };
    }),
  };

  await yieldToMain();
  const canvas = canvasProbe();
  await yieldToMain();
  const { gpu, webgl } = webglProbe();
  device.gpu = gpu;
  await yieldToMain();
  const fonts = read(() => detectFonts(COMMON_FONTS));
  await yieldToMain();

  const rendering: Record<string, Probe> = {
    canvas,
    webgl,
    intl: read(() => {
      const o = Intl.DateTimeFormat().resolvedOptions();
      return `${o.locale} · ${o.calendar} · ${o.numberingSystem} · ${(1234567.891).toLocaleString()}`;
    }),
  };
  browser.uaHighEntropy = await highEntropyP;
  const audio = { render: await audioP };
  const notification = await notificationP;
  const fontList = fonts.status === "ok" ? fonts.value : null;

  const receipt: Receipt = {
    device,
    browser,
    preferences,
    rendering,
    audio,
    fonts: {
      detected: fontList ? ok(fontList.join(", ")) : fonts,
      count: fontList ? ok(fontList.length) : fonts,
    },
    storage,
  };

  const lookup = (path: string) => {
    const [group, key] = path.split(".");
    return receipt[group]?.[key];
  };
  // Patch-level browser and OS versions change on silent auto-updates, so
  // they're shown but kept out of the ID (Chrome freezes them in its UA for
  // the same reason).
  const stable = (k: string, v: unknown) => {
    if (k !== "browser.uaHighEntropy" || typeof v !== "object" || v === null) return v;
    const { fullVersionList: _f, platformVersion: _p, ...rest } = v as Record<string, unknown>;
    return rest;
  };
  const idValues = ID_KEYS.flatMap((k) => {
    const p = lookup(k);
    return p?.status === "ok" ? [[k, stable(k, p.value)]] : [];
  });

  return {
    display: displayReceipt(receipt),
    id: hashId(JSON.stringify(idValues)),
    signalCount: Object.values(receipt).reduce((n, g) => n + Object.keys(g).length, 0),
    noised: canvas.status === "noised" || audio.render.status === "noised",
    bot: {
      webdriver: nav.webdriver === true,
      userAgent: nav.userAgent,
      uaBrands: nav.userAgentData?.brands ?? null,
      hasWindowChrome: "chrome" in window,
      plugins: nav.plugins?.length ?? 0,
      outerSize: [window.outerWidth, window.outerHeight],
      touchPoints: nav.maxTouchPoints ?? 0,
      languages: nav.languages?.length ?? 0,
      notificationMismatch: notification.status === "ok" ? notification.value : null,
    },
  };
}

export function displayReceipt(receipt: Receipt): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(receipt).map(([group, probes]) => [
      group,
      Object.fromEntries(
        Object.entries(probes).map(([key, p]) => [
          key,
          p.status === "ok" ? p.value : p.status === "noised" ? { value: p.value, noised: true } : p.status,
        ]),
      ),
    ]),
  );
}
