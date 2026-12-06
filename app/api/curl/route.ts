export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { execFileSync } from "child_process";
import path from "path";
import { resolveGeo } from "@/util/geo";
import { localClock, timezoneAbbr, sentenceCase, timeFragment } from "@/util/greeting-copy";
import { parseUa, readRequestSignals, terminalSafe } from "@/util/request-signals";

// Same dynamic content as the browser greeting widget (time, weather, the
// time-of-day witty remark) — composed as one line for info.sh to weave
// into the bio section, rather than a separate greeting block.
function visitorStat(geo: Awaited<ReturnType<typeof resolveGeo>>): string {
  const now = new Date();
  const { time, hour } = localClock(now, geo.timezone);
  const tzAbbr = geo.timezone ? timezoneAbbr(geo.timezone, now) : undefined;

  const statParts: string[] = [tzAbbr ? `${time} ${tzAbbr}` : time];
  if (geo.weather) {
    statParts.push(`${geo.weather.tempC}°C`);
    statParts.push(sentenceCase(geo.weather.condition));
  }

  const { emoji, text } = timeFragment(hour);
  return `${statParts.join(" · ")} — ${text}. ${emoji}`;
}

// What the server can tell from headers alone — curl has no JS to probe.
function visitorReceipt(headers: Headers): string {
  const { userAgent, ja4 } = readRequestSignals(headers);
  if (!userAgent) return "";
  const { tool, version } = parseUa(terminalSafe(userAgent, { ascii: true, max: 40 }));
  const parts = [`you: ${version ? `${tool}/${version}` : tool}`];
  if (ja4) parts.push(`tls ja4 ${ja4.slice(0, 10)}…`);
  parts.push("bot check: automated, and proud of it.");
  return terminalSafe(parts.join(" · "));
}

export async function GET(request: Request) {
  try {
    const geo = await resolveGeo(request.headers);
    const cwd = process.cwd();
    const output = execFileSync("bash", ["card.sh"], {
      cwd,
      // Allowlist, not ...process.env: bash renders visitor-controlled text,
      // so it gets nothing it doesn't need (no deployment secrets).
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        NODE_ENV: process.env.NODE_ENV,
        SCRIPT_DIR: path.join(cwd, "public/curl"),
        // Consumed by info.sh, which prints them with `echo -e` — hence
        // terminalSafe on every one (city and weather come from third
        // parties, the receipt from request headers).
        VISITOR_LOCATION: terminalSafe(geo.city ?? "", { max: 60 }),
        VISITOR_STAT: geo.timezone ? terminalSafe(visitorStat(geo)) : "",
        VISITOR_SAMPLE: geo.sample ? "1" : "",
        VISITOR_RECEIPT: visitorReceipt(request.headers),
      },
      encoding: "utf-8",
      timeout: 5000,
    });

    return new Response(output, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        // Bio section is per-visitor now (location, time, weather) — never
        // cache publicly, unlike the rest of the static card.
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return new Response("Error generating terminal output\n", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
