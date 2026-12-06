# Fingerprint Collector Expansion — Brainstorm

**Date:** 2026-12-07
**Status:** Ready for planning
**Touches:** `app/components/greeting.tsx`, `app/api/geo/route.ts`, `app/api/curl/route.ts`, `public/curl/info.sh`, new `util/fingerprint.ts` + a shared server-side header reader in `util/`

## What We're Building

A much richer **device receipt** on the homepage greeting. Today it shows 8 signals, an 8-character hash and a "view raw data" modal. The point is to show visitors how much any site can learn about them without asking: it's a showcase, not tracking.

Four parts:

1. **Silent probes.** About 30–40 signals in groups, collected on page load with built-in browser APIs only. No prompts, no new network calls, well under a second.
2. **Bot check.** A short verdict on the greeting line (`human-ish` / `suspicious` / `looks automated`). The modal lists the tells that fired.
3. **Opt-in deep scan.** A button in the modal that runs the slow probes and the ones that need a permission prompt.
4. **Curl receipt.** One or two lines on the curl card showing what the server can see from headers alone, plus the curl-side bot verdict.

### Signal inventory

**Silent set** (feeds the ID):
- **device:** screen and available size, pixelRatio, colorDepth, cores, deviceMemory, maxTouchPoints, platform, GPU vendor and renderer
- **browser:** userAgent, parsed `userAgentData` (brands, mobile, platform, plus high-entropy hints where offered: platformVersion, architecture, bitness, model, fullVersionList), languages, timezone and offset, cookies, DNT/GPC, pdfViewer, plugin and mimeType counts
- **preferences:** color scheme, reduced motion, contrast, forced colors, color gamut, HDR, pointer/hover
- **rendering:** canvas 2D hash, WebGL parameter/extension hash, Intl number/date/calendar defaults
- **audio:** OfflineAudioContext render hash, sampleRate, channel count
- **fonts:** about 50 common fonts probed by text measurement → count and list
- **storage/network:** local/session/IndexedDB available, `navigator.connection` (type, rtt, downlink, saveData)
- **server view:** what `/api/geo` saw: UA, accept-language, accept-encoding, `sec-ch-ua*`

**Deep scan** (button, never feeds the ID): WebRTC local and public IPs (mDNS masking shown as its own finding; public IP needs one STUN request, see Key Decisions), about 500 fonts, media device counts (labels if permission is granted), precise geolocation compared with the IP-based city.

### Bot tells

- **Strong:** `navigator.webdriver`, HeadlessChrome UA, UA vs `userAgentData` mismatch, client UA vs server-seen UA mismatch.
- **Weak:** a Chrome UA without `window.chrome`, zero plugins on desktop Chrome, a 0×0 outer window, empty `languages`, a Notification permission inconsistency.

**Verdict rule:** any strong tell → `looks automated`; one or more weak tells → `suspicious`; none → `human-ish`.

## Why This Approach

**Shared modules.** All browser probes move into a single `util/fingerprint.ts`. One server-side header reader feeds both `/api/geo` (so the browser receipt also shows the server's view) and the curl route. That keeps bot and header logic in one place, so it isn't written twice, and stops `greeting.tsx` from growing to about 500 lines.

Rejected:
- **Inline in `greeting.tsx`:** the file gets too big, and the curl logic would be duplicated.
- **A dedicated `/receipt` page:** one more route to maintain, with no real gain.

## Key Decisions

- **Purpose is showcase.** Pick signals for wow factor and coverage. A stable ID is a bonus.
- **No new dependencies, no external services, nothing stored or sent off-device.** The client/server UA comparison runs in the browser, so the modal's "nothing touched a server to get stored" disclaimer stays true.
- **Grouped JSON modal.** Nested by group (device, browser, preferences, rendering, audio, fonts, network, server, bot, deep scan). Same raw look; the copy button stays.
- **The ID comes from the silent set only,** so running the deep scan never changes it. The ID **will change once for everyone** when the new signals ship. That's acceptable.
- **Privacy-browser behaviour is not a bot tell.** Masked GPU, missing `userAgentData`, canvas/audio noise, and Brave/Firefox/Tor resistance are reported as "privacy protections detected", not counted as automation. A timezone vs IP-country mismatch is informational only (VPNs).
- **Curl stays the centerpiece.** At most one or two new lines in `info.sh`, wrapped at the existing 62-char width. The existing layout is untouched and nothing is removed. Signals come from headers only (UA → tool and version, Accept, Accept-Language, IP-derived data already present). The verdict is playful, e.g. "bot check: curl/8.7.1 — automated, and proud of it."
- **Deep scan is opt-in only.** Every prompt is triggered by an explicit click, and each probe fails silently if denied.
- **The one exception to "no external services": a single STUN request during deep scan,** used to show the public IP the way WebRTC leak tests do. It only runs after the click, and the modal says so.

## Resolved Questions

- Goal → show-off receipt (not cross-visit tracking).
- Bot output → verdict plus the tells that fired.
- Scope → every silent signal available from built-in APIs, plus a deep scan behind a button.
- Curl → included, limited to what headers allow.
- Deep scan contents → WebRTC IPs, big font list, media devices, precise geolocation.
- Deep scan and the ID → the ID is not affected.
- WebRTC public IP → allowed through one STUN request, deep scan only, disclosed.
- Verdict rule → strong/weak tells (see Bot tells).

## To Verify During Planning (technical, not product)

- Which headers Vercel actually forwards to functions. In particular, whether any TLS/HTTP-version or JA4-style header exists. Add it only if confirmed.
- `/api/geo` currently declares `runtime = "edge"`, which is deprecated. If the route is touched anyway, decide whether to drop that line.
- The timing budget for the silent set. Audio and canvas probes should run without blocking the greeting's first render.
- Production curl mode returns 200 as of 2026-12-07, so the earlier 500 is resolved and there's no prerequisite.

## Open Questions

None.
