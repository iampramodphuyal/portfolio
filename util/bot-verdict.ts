export type BotInputs = {
  webdriver: boolean;
  userAgent: string;
  uaBrands: { brand: string; version: string }[] | null;
  serverUa: string | null;
  hasWindowChrome: boolean;
  plugins: number;
  outerSize: [number, number];
  touchPoints: number;
  languages: number;
  notificationMismatch: boolean | null;
};

type TellState = "fired" | "clear" | "n/a";
const STRONG = ["webdriver", "headlessUa", "uaDataMismatch", "serverUaMismatch"] as const;
const WEAK = ["noWindowChrome", "noPlugins", "zeroWindow", "notificationMismatch", "noLanguages"] as const;
export type TellName = (typeof STRONG)[number] | (typeof WEAK)[number];
export type Verdict = {
  verdict: "looks automated" | "suspicious" | "human-ish";
  tells: Record<TellName, TellState>;
};

const state = (fired: boolean | null): TellState => (fired === null ? "n/a" : fired ? "fired" : "clear");

// Brand + major only: Chrome freezes the rest of its UA string, so finer
// comparisons would flag every real Chrome user.
function majorOf(ua: string): string | null {
  // Chrome/ first: Android WebView UAs also carry a "Version/4.0" token.
  return (ua.match(/Chrome\/(\d+)/) ?? ua.match(/(?:Firefox|Version)\/(\d+)/))?.[1] ?? null;
}

export function botVerdict(i: BotInputs): Verdict {
  // Weak tells misfire outside desktop Chromium (Firefox/Safari never have
  // window.chrome, mobile reports 0 plugins, iPadOS claims to be a Mac).
  // Touch rules out Android Chrome's "Desktop site" mode, whose UA drops the
  // Mobile/Android tokens; touchscreen laptops just skip the weak tells.
  const desktopChromium =
    /Chrome\//.test(i.userAgent) && !/Mobile|Android/.test(i.userAgent) && i.touchPoints === 0;
  const weak = (fired: boolean | null) => state(desktopChromium ? fired : null);

  const brandMajor =
    i.uaBrands?.find((b) => /Chrom/.test(b.brand))?.version.split(".")[0] ?? null;
  const uaMajor = majorOf(i.userAgent);

  const tells: Record<TellName, TellState> = {
    webdriver: state(i.webdriver),
    headlessUa: state(/HeadlessChrome/.test(i.userAgent)),
    uaDataMismatch: state(brandMajor === null ? null : brandMajor !== uaMajor),
    serverUaMismatch: state(i.serverUa === null ? null : majorOf(i.serverUa) !== uaMajor),
    noWindowChrome: weak(!i.hasWindowChrome),
    noPlugins: weak(i.plugins === 0),
    zeroWindow: weak(i.outerSize[0] === 0 && i.outerSize[1] === 0),
    notificationMismatch: weak(i.notificationMismatch),
    noLanguages: weak(i.languages === 0),
  };

  const verdict = STRONG.some((t) => tells[t] === "fired")
    ? "looks automated"
    : WEAK.some((t) => tells[t] === "fired")
      ? "suspicious"
      : "human-ish";
  return { verdict, tells };
}
