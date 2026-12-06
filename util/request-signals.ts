export type RequestSignals = {
  userAgent: string | null;
  acceptLanguage: string | null;
  acceptEncoding: string | null;
  secChUa: string | null;
  ja4: string | null;
  ip: string | null;
  lat: number | null;
  lon: number | null;
};

export function clientIp(headers: Headers): string | null {
  const forwardedFor = headers.get("x-forwarded-for");
  return forwardedFor?.split(",")[0]?.trim() || headers.get("x-real-ip");
}

// Vercel overwrites these at its edge, but local dev passes client-sent
// values straight through — validate shape so a spoofed header can't carry
// arbitrary text into the receipt.
function coord(value: string | null): number | null {
  const n = value === null || value.trim() === "" ? NaN : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function readRequestSignals(headers: Headers): RequestSignals {
  const ja4 = headers.get("x-vercel-ja4-digest");
  return {
    userAgent: headers.get("user-agent"),
    acceptLanguage: headers.get("accept-language"),
    acceptEncoding: headers.get("accept-encoding"),
    secChUa: headers.get("sec-ch-ua"),
    ja4: ja4 && /^[a-z0-9_]{1,64}$/i.test(ja4) ? ja4 : null,
    ip: clientIp(headers),
    lat: coord(headers.get("x-vercel-ip-latitude")),
    lon: coord(headers.get("x-vercel-ip-longitude")),
  };
}

export function parseUa(ua: string): { tool: string; version: string | null } {
  const match = ua.match(/^([\w.-]+)(?:\/([\w.-]+))?/);
  return { tool: match?.[1] ?? ua, version: match?.[2] ?? null };
}

// info.sh prints with `echo -e`, which turns a literal `\033[` or `\e[` into
// a real escape, so backslashes go along with C0/C1 controls and bidi
// overrides (which can visually reorder the line). Free-text fields such as
// city or weather keep other Unicode ("São Paulo"); header-derived fields
// pass `ascii` since they have no business carrying anything else.
export function terminalSafe(s: string, { ascii = false, max = 124 } = {}): string {
  const cleaned = s
    .replace(/\\/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(ascii ? /[^\x20-\x7e]/g : /[\x00-\x1f\x7f-\x9f‎‏‪-‮⁦-⁩]/g, "")
    .trim();
  return Array.from(cleaned).slice(0, max).join("");
}
