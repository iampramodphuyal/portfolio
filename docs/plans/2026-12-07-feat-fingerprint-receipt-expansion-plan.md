---
title: "feat: Expand device fingerprint receipt (browser + curl)"
type: feat
status: completed
date: 2026-12-07
deepened: 2026-12-07
brainstorm: docs/brainstorms/2026-12-07-fingerprint-collector-expansion-brainstorm.md
---

# ✨ feat: Expand device fingerprint receipt (browser + curl)

## Enhancement Summary

**Deepened on:** 2026-12-07. **Reviewers:** best-practices research, spec-flow, security, performance, frontend races, TypeScript, simplicity.

### Key improvements
1. **ID stability:** only probes that return a real value feed the ID. Failed, timed-out and noised probes are left out, and probes start only when the tab is visible. This prevents ID drift when the tab is in the background.
2. **Fixes an existing terminal-injection hole:** today the wttr.in weather text reaches `info.sh`'s `echo -e` with backslashes intact. One `terminalSafe()` now covers every `VISITOR_*` value, and bash gets an env allowlist instead of the whole `process.env`.
3. **Performance budget:** probes run at idle time from a dynamically imported chunk. Synchronous probes run one after another with yields between them. Fonts are measured with canvas `measureText` (no page layout). There is one WebGL context, using `low-power`, which is then lost. A global deadline of 1.2s applies.
4. **Types:** a `Probe<T>` discriminated union; `server` lives in its own state instead of inside `GeoInfo`; `botVerdict` takes a small `BotInputs`.
5. **Honest disclosure:** the modal names every third party (ipwho.is, wttr.in, Google STUN). Precise location shows only a distance, never coordinates.

### Conflicts resolved
- **Abort-on-close (races) vs. no abort (simplicity):** no abort. Results live in Greeting state and persist, so the scan finishes in the background. Geolocation still gets its own timer, because the browser's `timeout` option doesn't start until the user answers the prompt.
- **ASCII-only (security) vs. keeping Unicode city names:** split by field. UA and JA4 are ASCII-printable only. Location and weather keep Unicode but lose C0/C1 control characters, bidi controls and backslashes. ASCII-only would turn "São Paulo" into "So Paulo".
- **Removing `runtime = "edge"` from `/api/geo`:** **not in this PR.** It's unrelated, so it gets its own change.

## Overview

The greeting's device receipt (`app/components/greeting.tsx`) collects 8 signals today. This plan grows it to roughly 35 signals, all from built-in APIs, grouped in the existing raw-data modal. It adds:

- a bot verdict with the reasons that triggered it
- an opt-in deep scan
- a header-only receipt on the curl card

The goal is a showcase, not tracking. There are no new dependencies and nothing is stored. Outbound calls: the existing ipwho.is and wttr.in lookups (server-side, already in place), plus one Google STUN request, only after a deep-scan click.

## Research findings that changed the brainstorm

| Finding | Effect on the plan |
|---|---|
| Vercel forwards `x-vercel-ja4-digest` and `-ja3-digest`, plus `x-vercel-ip-latitude` and `-longitude` | JA4 goes into the server view and the curl card. Lat/lon gives the deep-scan distance with no extra service. ([firewall](https://vercel.com/docs/vercel-firewall/firewall-concepts#ja3-and-ja4-tls-fingerprints), [headers](https://vercel.com/docs/headers/request-headers)) |
| No header exposes the HTTP or TLS version | Neither is added. |
| `userAgentData`, `deviceMemory` and `connection` exist only in Chromium | Their fields show `unsupported`. High-entropy hints come from JS `getHighEntropyValues()`, not `Accept-CH`. |
| Safari 26 adds noise on every render; Brave's noise is constant per site per session | Canvas: a known-answer 1×1 readback (catches both) plus render-twice. Audio: render-twice only. Noised probes are labelled and **left out of the ID**. |
| `document.fonts.check()` reports fonts that don't exist (false positives) | Measure text width instead. Safari only exposes OS fonts, which still indicates the OS. |
| `connection` rtt and downlink change on every visit; the server view depends on the network | Displayed, never hashed. |
| `crypto.subtle` only exists over HTTPS | Replace SHA-256 with a synchronous FNV-1a `hashId(string)` producing 8 hex characters. |
| `window.chrome`, plugins and the Notification-permission check misfire on Firefox, Safari, iPadOS and mobile | These weak tells are evaluated on **desktop Chromium only**, otherwise `n/a`. |
| Chrome trims its UA string | UA comparisons check brand and major version only. |
| `enumerateDevices()` without permission returns one placeholder per device kind | Report camera/mic present or absent, with labels only if permission was already granted. Never call `getUserMedia`. |

## Technical approach

### Files

- **`util/fingerprint.ts`** (new, browser only, **loaded with dynamic `import()`**):
  - silent probes
  - `hashId(input: string)`
  - `botVerdict(inputs: BotInputs)`
  - a local `type NavigatorExtras = Navigator & { userAgentData?; deviceMemory?; connection? }`, cast once (no `declare global`, no `any`)
- **`util/deep-scan.ts`** (new, its own chunk, imported on click): the four deep probes, with the font list inlined.
- **`util/request-signals.ts`** (new, server):
  - `readRequestSignals(headers)` returns raw `{ userAgent, acceptLanguage, acceptEncoding, secChUa, ja4, ip, lat, lon }`, with `null` for each missing header. `ja4` is validated against `^[a-z0-9_]{1,40}$`; lat/lon must be finite numbers.
  - `parseUa(ua)` → `{ tool, version }`
  - `clientIp(headers)`, extracted from `resolveGeo` and reused there
  - `terminalSafe(s, { ascii })`, the single sanitizer for curl output
- **`app/api/geo/route.ts`**: returns `{ ...geo, server }` and adds `X-Content-Type-Options: nosniff`. `GeoInfo` is unchanged. Runtime unchanged.
- **`app/components/greeting.tsx`**: rendering and state only.
- **`app/api/curl/route.ts`** and **`public/curl/info.sh`**:
  - Every `VISITOR_*` value goes through `terminalSafe`.
  - New `VISITOR_RECEIPT` env var.
  - The env passed to bash is an allowlist: `PATH`, `SCRIPT_DIR`, `VISITOR_*`, plus anything `config.sh` doesn't set itself. Check `COLUMNS` and the rest during implementation.

### Types

```ts
type Probe<T> =
  | { status: "ok" | "noised"; value: T }
  | { status: "unsupported" | "timeout" | "error" };

type Verdict = { verdict: "looks automated" | "suspicious" | "human-ish";
                 tells: Record<TellName, "fired" | "clear" | "n/a"> };
// ID keys: const ID_KEYS = [...] as const satisfies readonly SignalKey[]
```

Deep-scan probes write their own statuses (for example `"no answer"`, `"denied"`). They're display only.

### Lifecycle (Greeting)

1. **Mount:** start the geo fetch immediately; store geo as `pending | ok | failed`, and keep `server` in its own state, outside the "has location" check.
2. **Start the probes:** at `requestIdleCallback` (2s timeout; `setTimeout` fallback for Safari), and only when `visibilityState === "visible"` and not `document.prerendering`. Then `import("@/util/fingerprint")`.
3. **Order:** audio starts first (async, rendered off the main thread). Synchronous probes then run one after another, yielding between them. They get try/catch, not a timeout. Async probes (audio, `getHighEntropyValues`) each get a 1s timeout, and the whole run has a **1.2s** deadline.
4. **ID:** computed once all probes have settled, from the `ID_KEYS` probes with `status: "ok"`. Until then the line shows `Device fingerprint: …`.
5. **Verdict:** computed once both the probes and geo have settled. If `server` is null, the UA-mismatch tell is `n/a`.
6. **StrictMode:** each effect run has its own `cancelled` flag, checked before every `setState`. Cleanup clears timers and closes the audio context.

### Probe performance rules

- **Canvas:** one reused canvas of about 220×30 with `willReadFrequently`. Hash `getImageData` bytes with FNV-1a, not `toDataURL`. The known-answer check uses a 1×1 canvas. All reads stay under 10ms.
- **WebGL:** one context with `powerPreference: "low-power"`, no drawing. Read GPU and parameters, fall back to `RENDERER` when the debug extension is missing, then call `WEBGL_lose_context`. Under 30ms.
- **Audio:** about 5,000 samples, hash a fixed slice. Under 300ms elapsed and under 5ms of main-thread work.
- **Fonts:** canvas `measureText` against 3 base fonts on one context, so no page layout is triggered. 50 fonts in under 15ms. In the deep scan, about 500 fonts in `setTimeout` chunks of about 100.
- **Totals:** no long task over 50ms; under 100ms of total probe CPU on a mid-range phone. The initial bundle grows by under 1KB gzip; the probe chunk is under 6KB, and the deep-scan chunk under 4KB.

### Signals (silent set; ✱ = included in the ID when `ok`)

- **device:** screen ✱, available screen ✱, pixelRatio ✱, colorDepth ✱, cores ✱, deviceMemory ✱, maxTouchPoints ✱, platform ✱, GPU vendor and renderer ✱
- **browser:** userAgent ✱, userAgentData low-entropy ✱ and high-entropy ✱, languages ✱, timezone ✱ and offset, cookies, GPC, pdfViewerEnabled ✱
- **preferences:** color-scheme, reduced-motion, contrast, forced-colors, color-gamut ✱, dynamic-range ✱, pointer/hover ✱
- **rendering:** canvas hash ✱, WebGL parameter/extension hash ✱, Intl defaults ✱
- **audio:** render hash ✱, sampleRate ✱, maxChannelCount ✱
- **fonts:** about 50 fonts probed → count ✱ and list ✱
- **storage/network:** local/session/IndexedDB availability, connection type, rtt, downlink and saveData
- **server** (from `/api/geo`): UA, accept-language, accept-encoding, sec-ch-ua, ja4
- **bot:** verdict, plus each tell's state

Left out on purpose: `doNotTrack` (deprecated) and the contents of `navigator.plugins`.

### Bot verdict

- **Strong:** `navigator.webdriver === true`; `HeadlessChrome` in the UA; UA vs `userAgentData` brand or major-version mismatch; client UA vs server UA brand or major-version mismatch (`n/a` if `server` is null).
- **Weak** (desktop Chromium only): no `window.chrome`; 0 plugins; a 0×0 outer window; Notification permission inconsistency; empty `languages`.
- **Rule:** any strong tell → `looks automated`; at least one weak tell → `suspicious`; none → `human-ish`. A noised probe appends "· privacy protections detected" and never counts as a tell.

### Deep scan (button in the modal)

- **Disclosure:** a note beside the button, always visible: "Contacts Google's public STUN server once to read your public IP; may ask for your location."
- **WebRTC:** `stun:stun.l.google.com:19302`, 3s cap. Reports host candidates (`.local` is reported as "local IP masked") and the srflx IP, flagged when it differs from `server.ip`. The comparison is skipped when `geo.sample`, because dev uses 8.8.8.8. Close the connection in `finally`.
- **Fonts:** about 500 names (see the performance rules).
- **Media:** present or absent per kind, with labels only if permission was already granted.
- **Geolocation:** our own 10s timer around `getCurrentPosition` resolves `"no answer"`, and a late callback is ignored. The JSON shows **only the distance in km** to the Vercel IP lat/lon, never coordinates.
- **State:** `idle | running | done`, held in Greeting. The button is disabled while the scan runs. Closing the modal doesn't cancel the scan, and its results are there on reopen until the page reloads.
- Deep-scan results never touch the ID.

### Curl receipt

- **Example line:** `you: curl/8.7.1 · tls ja4 t13d…(short) · bot check: automated, and proud of it.` Each part is left out when its header is missing; with no UA there's no line.
- **`terminalSafe` rules:**
  - always strip C0/C1 control characters, bidi controls (U+200E–200F, U+202A–202E, U+2066–2069) and backslashes; backslashes matter because `info.sh` prints with `echo -e`
  - UA and JA4 get `ascii: true`, which keeps printable ASCII only
  - the UA is capped at 40 characters, the whole line at 124 (2 × 62)
- It's folded at 62 and colored with `colorize_lines`; nothing else in `info.sh` moves.
- **Middleware:** unchanged, so only curl reaches this.

## Implementation notes (2026-12-07)

- `botVerdict` lives in its own `util/bot-verdict.ts`, so Greeting can import it statically without pulling the dynamically imported probe module into the initial bundle.
- Audio `sampleRate` and `maxChannelCount` were dropped. Reading them needs a live `AudioContext`, which Chrome warns about without a user gesture.
- There's no separate 1.2s global deadline. The async probes run concurrently, each with a 1s timeout, which bounds the total.
- The deep-scan font list is about 220 names, not 500.
- Manual cross-browser pass (Safari, Firefox, iOS, Android) and the JA4 format check still need a real preview deploy.
- Verified so far: desktop Chrome only. The ID is stable across a reload; the modal groups, server view and verdict (`human-ish`) render; all four deep-scan probes return. Not yet exercised: the `looks automated` path in a real browser, the hidden-tab deferred start, and the Safari `requestIdleCallback` fallback.
- The route-level hostile-UA test mostly passes because `parseUa` drops everything after the version. The real guard is the `terminalSafe` unit test.

## Implementation phases

### Phase 1: Probe foundation
- [x] `util/fingerprint.ts`: `Probe<T>`, the silent probes following the performance rules, both noise checks, `hashId`, and `ID_KEYS`.
- [x] Greeting: lifecycle steps 1–4 and 6, and grouped JSON in `RawDataModal`.
- **Done when:** the ID is identical across 3 reloads in Chrome, including one where the tab is backgrounded straight after reload. Forcing any one probe to throw still renders the greeting and the ID. DevTools shows no long task over 50ms from the probes.

### Phase 2: Server view + bot verdict
- [x] `util/request-signals.ts` (with `clientIp` extracted from `resolveGeo`). `/api/geo` returns `server` and the nosniff header.
- [x] `botVerdict(BotInputs)`; lifecycle step 5; verdict and privacy note appended to the fingerprint line.
- **Done when:** local Chrome shows `human-ish`; Playwright headless shows `looks automated`; iPad Safari and Android Chrome show `human-ish`.

### Phase 3: Curl receipt + terminal hardening
- [x] `terminalSafe` applied to every `VISITOR_*`; `VISITOR_RECEIPT`; env allowlist for `execFileSync`.
- **Done when:** `curl localhost:3000` shows at most 2 new lines inside the info column and all existing curl tests pass.

### Phase 4: Deep scan
- [x] `util/deep-scan.ts`, the button and disclosure note, and the state machine.
- **Done when:** a dismissed or ignored location prompt shows `no answer` within 10s; closing and reopening the modal mid-scan shows the finished results; the ID is unchanged after a scan.

### Phase 5: Tests + verification
- [x] `test/curl-endpoints.test.ts`:
  - hostile UAs (literal `\033[31m` and `\e[2J`, a raw ESC byte, C1 `\u009b`, `‮`) must leave no ESC or C1 byte and no bidi character in the output
  - the same check for hostile wttr.in-style weather text through `terminalSafe`
  - a missing Accept-Language header; `site.title` still renders
- [x] `test/fingerprint.test.ts`: a few asserts on `botVerdict` (strong → automated, weak tells `n/a` off desktop Chromium, null server → mismatch `n/a`), `hashId` stability, and `terminalSafe` keeping "São Paulo" intact.
- [x] `pnpm test` and `pnpm typecheck` (19 passing), plus a manual pass in desktop Chrome.
- [ ] Manual pass in Safari, Firefox, iOS and Android, and a real headless run that shows `looks automated` (the Playwright session reported `webdriver: false`).
- [x] Update the modal disclaimer: browser signals are computed locally; the server looks up your IP's ISP (ipwho.is) and weather (wttr.in) and stores nothing; the deep scan contacts Google STUN.

## Acceptance criteria

- [x] No new dependencies in `package.json`.
- [ ] The greeting text renders before the probes. The ID shows within 1.2s of first paint on a mid-range phone, with no long task over 50ms.
- [ ] The ID is stable across reloads, including backgrounded tabs, in Chrome and Firefox. In Safari 26 and Brave, noised probes are labelled and left out of the ID.
- [x] The deep scan never changes the ID and never prompts without a click. No coordinates appear in the copyable JSON.
- [x] Unsupported APIs show `unsupported`, never an error.
- [x] The curl card grows by at most 2 lines. No `VISITOR_*` value can put an escape sequence into the terminal. Bash receives an env allowlist only.
- [x] Every outbound third party is named in the modal.
- [x] `pnpm test` and `pnpm typecheck` pass.

## Risks

- **JA4 digest format.** It may be a plain hash rather than the readable `t13d…` form. Show it truncated either way, and verify on the first preview deploy.
- **Safari srflx candidates.** Safari may return none without camera permission; then report `unsupported`.
- **The ID changes once for everyone at launch.** Expected; there's nothing stored to migrate.
- **`/api/geo` as a free lookup service.** Anyone can call it, and each call spends ipwho.is and wttr.in quota. That's an existing exposure. If abuse shows up, add a Vercel Firewall rate-limit rule. Not in this PR.

## References

- Current collector: `app/components/greeting.tsx:11` (`collectSignals`), `:35` (`hashSignals`), `:59` (the `setGeo` guard that drops data)
- Sanitizer and IP parsing to refactor: `util/geo.ts` (`stripControlChars`, the IP block in `resolveGeo`)
- Curl env pattern: `app/api/curl/route.ts:31`; `echo -e` and fold: `public/curl/info.sh`
- ASCII filter precedent: `middleware.ts` (404 path echo)
- Vercel request headers: https://vercel.com/docs/headers/request-headers
- Client hints: https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Client_hints
- Audio fingerprinting: https://fingerprint.com/blog/audio-fingerprinting/
- WebKit fonts: https://webkit.org/tracking-prevention/
- `fonts.check` caveat: https://developer.mozilla.org/docs/Web/API/FontFaceSet/check
