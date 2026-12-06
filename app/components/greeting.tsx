"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { GeoInfo } from "@/util/geo";
import type { RequestSignals } from "@/util/request-signals";
import type { Collected } from "@/util/fingerprint";
import { botVerdict } from "@/util/bot-verdict";
import { timezoneAbbr, sentenceCase, timeFragment } from "@/util/greeting-copy";

type GeoResponse = GeoInfo & { server?: RequestSignals };
type DeepScan = { state: "idle" | "running" | "done"; results?: Record<string, unknown> };

export function Greeting() {
  const [now, setNow] = useState<Date | null>(null);
  const [geoData, setGeoData] = useState<GeoResponse | null>(null);
  const [geoSettled, setGeoSettled] = useState(false);
  const [fingerprint, setFingerprint] = useState<Collected | null>(null);
  const [deep, setDeep] = useState<DeepScan>({ state: "idle" });
  const [showRaw, setShowRaw] = useState(false);
  const [probesFailed, setProbesFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setNow(new Date());
    const tick = setInterval(() => setNow(new Date()), 30_000);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    fetch("/api/geo", { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<GeoResponse>) : null))
      .then((data) => {
        if (!cancelled) setGeoData(data);
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timeout);
        if (!cancelled) setGeoSettled(true);
      });

    // Probes wait for a visible tab (background tabs throttle timers and can
    // stall audio rendering, which would make the ID flap) and an idle slot,
    // so they never compete with the greeting's first paint.
    let idleHandle: number | undefined;
    const runProbes = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", runProbes);
      const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
      idleHandle = idle(
        () => {
          import("@/util/fingerprint")
            .then((m) => m.collectReceipt())
            .then((result) => {
              if (!cancelled) setFingerprint(result);
            })
            .catch(() => {
              if (!cancelled) setProbesFailed(true);
            });
        },
        { timeout: 2000 },
      );
    };
    document.addEventListener("visibilitychange", runProbes);
    runProbes();

    return () => {
      cancelled = true;
      clearInterval(tick);
      clearTimeout(timeout);
      controller.abort();
      document.removeEventListener("visibilitychange", runProbes);
      if (idleHandle !== undefined) (window.cancelIdleCallback ?? window.clearTimeout)(idleHandle);
    };
  }, []);

  const startDeepScan = () => {
    setDeep({ state: "running" });
    import("@/util/deep-scan")
      .then((m) => m.deepScan(geoData?.server ?? null, geoData?.sample ?? false))
      .then((results) => setDeep({ state: "done", results }))
      .catch(() => setDeep({ state: "done", results: { error: "deep scan failed" } }));
  };

  if (!now) return null;

  const geo = geoData?.city || geoData?.isp || geoData?.weather ? geoData : null;
  const server = geoData?.server ?? null;
  const verdict =
    fingerprint && geoSettled
      ? botVerdict({ ...fingerprint.bot, serverUa: server?.userAgent ?? null })
      : null;

  const tzAbbr = timezoneAbbr(Intl.DateTimeFormat().resolvedOptions().timeZone, now);
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });

  const header = geo?.city ? `👋 Hey, ${geo.city}!` : "👋 Hey there!";

  const statParts = [tzAbbr ? `${time} ${tzAbbr}` : time];
  if (geo?.weather) {
    statParts.push(`${geo.weather.tempC}°C`);
    statParts.push(sentenceCase(geo.weather.condition));
  }
  const statLine = statParts.join(" · ");

  const { emoji, text } = timeFragment(now.getHours());
  const line3 = geo?.city
    ? `Somewhere in ${geo.city}, ${text}. ${emoji}`
    : `${text.charAt(0).toUpperCase()}${text.slice(1)}. ${emoji}`;

  const rawData = fingerprint && {
    ...fingerprint.display,
    server: server && {
      userAgent: server.userAgent,
      acceptLanguage: server.acceptLanguage,
      acceptEncoding: server.acceptEncoding,
      secChUa: server.secChUa,
      tlsJa4: server.ja4,
    },
    bot: verdict ?? "waiting for server view…",
    ...(deep.results && { deepScan: deep.results }),
  };

  return (
    <div className="mt-4 text-xs text-zinc-600">
      <p className="text-zinc-400">{header}</p>
      <p className="mt-1 text-zinc-500">{statLine}</p>
      <p className="mt-1">{line3}</p>
      {geo?.sample && (
        <p className="mt-1 text-[10px] text-zinc-800">
          (local dev only — location and weather above are sample data; your real ones show
          once this is deployed)
        </p>
      )}
      <p className="mt-2 min-h-[1rem] text-zinc-700">
        Device fingerprint:{" "}
        <span className="font-mono text-zinc-500">
          {fingerprint?.id ?? (probesFailed ? "unavailable" : "…")}
        </span>
        {fingerprint && (
          <>
            {" · "}
            {fingerprint.signalCount} signals collected
            {verdict && <> · bot check: {verdict.verdict}</>}
            {fingerprint.noised && <> · privacy protections detected</>}{" "}
            <button
              onClick={() => setShowRaw(true)}
              className="underline duration-200 hover:text-zinc-400"
            >
              view raw data
            </button>
          </>
        )}
      </p>
      {showRaw && rawData && (
        <RawDataModal
          data={rawData}
          deepState={deep.state}
          onDeepScan={startDeepScan}
          onClose={() => setShowRaw(false)}
        />
      )}
    </div>
  );
}

function RawDataModal({
  data,
  deepState,
  onDeepScan,
  onClose,
}: {
  data: Record<string, unknown>;
  deepState: DeepScan["state"];
  onDeepScan: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const json = JSON.stringify(data, null, 2);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleCopy = () => {
    navigator.clipboard.writeText(json).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-[90vw] max-w-md rounded-lg border border-zinc-700 bg-zinc-900 p-4 shadow-lg shadow-black/50"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs text-zinc-400">raw data, this visit</span>
          <div className="flex items-center gap-3">
            <button
              onClick={handleCopy}
              className="text-[11px] text-zinc-500 duration-200 hover:text-zinc-300"
            >
              {copied ? "copied!" : "[copy]"}
            </button>
            <button onClick={onClose} className="text-zinc-600 duration-200 hover:text-zinc-300">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
        <pre className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap break-all text-left text-[11px] text-zinc-300">
          {json}
        </pre>
        <div className="mt-3 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
          <button
            onClick={onDeepScan}
            disabled={deepState === "running"}
            className="text-zinc-300 underline duration-200 hover:text-white disabled:no-underline disabled:opacity-50"
          >
            {deepState === "running" ? "scanning…" : deepState === "done" ? "run deep scan again" : "run deep scan"}
          </button>
          <p className="mt-1 text-[11px] text-zinc-600">
            Contacts Google&apos;s public STUN server once to read your public IP, probes a few
            hundred fonts, and may ask for your location (only the distance is shown).
          </p>
        </div>
        <p className="mt-3 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
          Browser signals were computed on your device. The server only read your request
          headers and looked up your IP&apos;s ISP (ipwho.is) and your city&apos;s weather
          (wttr.in) — nothing is stored. Any other site you visit could do the same and just not
          mention it.
        </p>
      </div>
    </div>,
    document.body,
  );
}
