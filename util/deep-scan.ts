// Opt-in probes, loaded only when the visitor clicks "deep scan". Results
// are display-only and never feed the device ID.
import { detectFonts } from "@/util/fingerprint";

type ServerView = { ip: string | null; lat: number | null; lon: number | null };

async function webrtc(serverIp: string | null): Promise<unknown> {
  if (typeof RTCPeerConnection === "undefined") return "unsupported";
  const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
  const host = new Set<string>();
  const pub = new Set<string>();
  try {
    pc.createDataChannel("");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 3000);
      pc.onicecandidate = (e) => {
        if (!e.candidate) {
          clearTimeout(timer);
          resolve();
          return;
        }
        // IPv6 srflx can arrive bracketed; x-forwarded-for never is.
        const addr = (e.candidate.address ?? e.candidate.candidate.split(" ")[4])?.replace(/^\[|\]$/g, "");
        if (!addr) return;
        if (e.candidate.type === "srflx") pub.add(addr);
        else if (e.candidate.type === "host") host.add(addr);
      };
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer))
        .catch(() => resolve());
    });
  } finally {
    pc.close();
  }
  const hosts = [...host];
  const publics = [...pub];
  // Dual-stack visitors can reach us over IPv6 and STUN over IPv4: only a
  // same-family address can confirm or contradict the server's view.
  const family = (ip: string) => (ip.includes(":") ? 6 : 4);
  const comparable = serverIp ? publics.filter((p) => family(p) === family(serverIp)) : [];
  return {
    localIp: hosts.length === 0
      ? "not exposed"
      : hosts.every((h) => h.endsWith(".local"))
        ? "masked (mDNS)"
        : hosts,
    publicIp: publics.length ? publics : "not exposed",
    matchesServerIp: serverIp && comparable.length ? comparable.includes(serverIp) : "n/a",
  };
}

const EXTENDED_FONTS = [
  "Abadi MT", "Agency FB", "Aharoni", "Algerian", "Andale Mono", "Apple Chancery",
  "Apple Color Emoji", "Apple SD Gothic Neo", "AppleGothic", "Arial Hebrew", "Arial Rounded MT Bold",
  "Arial Unicode MS", "Avenir Next Condensed", "Bahnschrift", "Bangla Sangam MN", "Baskerville Old Face",
  "Batang", "Bauhaus 93", "Bell MT", "Berlin Sans FB", "Bernard MT Condensed", "Big Caslon",
  "Bitstream Vera Sans", "Bodoni 72", "Bodoni MT", "Book Antiqua", "Bookman Old Style",
  "Bradley Hand", "Britannic Bold", "Broadway", "Brush Script MT", "Calisto MT", "Castellar",
  "Centaur", "Century", "Century Gothic", "Century Schoolbook", "Chalkboard", "Chalkboard SE",
  "Chalkduster", "Charter", "Cochin", "Colonna MT", "Cooper Black", "Copperplate",
  "Copperplate Gothic Light", "Curlz MT", "David", "Devanagari MT", "Droid Sans", "Droid Sans Mono",
  "Droid Serif", "Ebrima", "Edwardian Script ITC", "Elephant", "Engravers MT", "Eras Bold ITC",
  "Euphemia UCAS", "Felix Titling", "Footlight MT Light", "Forte", "FreeMono", "FreeSans", "FreeSerif",
  "Freestyle Script", "French Script MT", "Gadugi", "Garamond", "Gautami", "Geeza Pro", "Gentium",
  "Gigi", "Gill Sans MT", "Gloucester MT Extra Condensed", "Goudy Old Style", "Gujarati Sangam MN",
  "Gulim", "Gurmukhi MN", "Haettenschweiler", "Harlow Solid Italic", "Harrington", "Heiti SC",
  "Herculanum", "High Tower Text", "Hiragino Kaku Gothic ProN", "Hiragino Mincho ProN", "Hiragino Sans",
  "HoloLens MDL2 Assets", "Inconsolata", "Ink Free", "Inter", "Iowan Old Style", "Javanese Text",
  "Jokerman", "Juice ITC", "Kailasa", "Kannada Sangam MN", "Kartika", "Khmer Sangam MN",
  "Kohinoor Devanagari", "Kokonor", "Krungthep", "Kristen ITC", "Kunstler Script", "Lao Sangam MN",
  "Latha", "Leelawadee", "Leelawadee UI", "Lucida Bright", "Lucida Calligraphy", "Lucida Fax",
  "Lucida Grande", "Lucida Handwriting", "Lucida Sans", "Lucida Sans Typewriter", "Magneto",
  "Maiandra GD", "Malayalam Sangam MN", "Malgun Gothic", "Mangal", "Marker Felt", "Marlett",
  "Matura MT Script Capitals", "Meiryo", "Microsoft Himalaya", "Microsoft JhengHei",
  "Microsoft New Tai Lue", "Microsoft PhagsPa", "Microsoft Sans Serif", "Microsoft Tai Le",
  "Microsoft YaHei", "Microsoft Yi Baiti", "MingLiU", "Mistral", "Modern No. 20", "Mongolian Baiti",
  "Monotype Corsiva", "MS Gothic", "MS Mincho", "MS PGothic", "MS Reference Sans Serif",
  "MS Sans Serif", "MS Serif", "MV Boli", "Myanmar Text", "Nirmala UI", "Niagara Engraved",
  "Noteworthy", "Noto Color Emoji", "Noto Serif", "Nyala", "OCR A Extended", "Old English Text MT",
  "Onyx", "Open Sans", "Oriya Sangam MN", "Oswald", "Papyrus", "Parchment", "Perpetua",
  "Phosphate", "Plantagenet Cherokee", "Playbill", "PMingLiU", "Poor Richard", "Pristina",
  "PT Mono", "PT Sans", "PT Serif", "Raavi", "Rage Italic", "Ravie", "Rockwell", "Rockwell Extra Bold",
  "Rockwell Nova", "Rosewood Std", "Savoye LET", "Script MT Bold", "Segoe Fluent Icons",
  "Segoe MDL2 Assets", "Segoe Print", "Segoe Script", "Segoe UI Emoji", "Segoe UI Historic",
  "Segoe UI Symbol", "Showcard Gothic", "Shruti", "SimHei", "Simplified Arabic", "SimSun",
  "Sinhala Sangam MN", "Sitka", "Skia", "Snap ITC", "Snell Roundhand", "Songti SC", "STHeiti",
  "Stencil", "Sylfaen", "Symbol", "Tamil Sangam MN", "Telugu Sangam MN", "Thonburi", "Tunga",
  "Tw Cen MT", "Urdu Typesetting", "Vani", "Vijaya", "Viner Hand ITC", "Vivaldi", "Vladimir Script",
  "Vrinda", "Wide Latin", "Wingdings", "Wingdings 2", "Wingdings 3", "Yu Gothic", "Yu Mincho",
  "Zapf Dingbats", "Zapfino",
];

async function fonts(): Promise<unknown> {
  const found: string[] = [];
  // Chunked so a low-end phone gets a frame between batches.
  for (let i = 0; i < EXTENDED_FONTS.length; i += 60) {
    found.push(...detectFonts(EXTENDED_FONTS.slice(i, i + 60)));
    await new Promise((r) => setTimeout(r, 0));
  }
  return { probed: EXTENDED_FONTS.length, count: found.length, detected: found.join(", ") };
}

// Counts only: without a prior grant, browsers expose one placeholder per
// kind. Never calls getUserMedia, so this can't trigger a camera/mic prompt.
async function media(): Promise<unknown> {
  if (!navigator.mediaDevices?.enumerateDevices) return "unsupported";
  const devices = await navigator.mediaDevices.enumerateDevices();
  const kind = (k: MediaDeviceKind) => {
    const of = devices.filter((d) => d.kind === k);
    const labels = of.map((d) => d.label).filter(Boolean);
    return of.length === 0 ? "none reported" : labels.length ? labels : "present";
  };
  return { camera: kind("videoinput"), microphone: kind("audioinput"), speakers: kind("audiooutput") };
}

function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(bLat - aLat) / 2) ** 2 +
    Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLon - aLon) / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(h)));
}

// Distance only, never coordinates: this JSON has a copy button.
function location(server: ServerView | null): Promise<unknown> {
  if (!navigator.geolocation) return Promise.resolve("unsupported");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    // Our own timer: the API's `timeout` only starts once the prompt is
    // answered, so an ignored prompt would otherwise hang forever.
    const timer = setTimeout(() => finish("no answer"), 10_000);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        finish(
          server?.lat != null && server?.lon != null
            ? {
                kmFromIpLocation: km(coords.latitude, coords.longitude, server.lat, server.lon),
                accuracyKm: Math.round(coords.accuracy / 1000),
              }
            : { allowed: true, kmFromIpLocation: "n/a (no IP location)" },
        ),
      (err) => finish(err.code === err.PERMISSION_DENIED ? "denied" : "unavailable"),
      { maximumAge: 600_000 },
    );
  });
}

const settle = (p: Promise<unknown>) => p.catch(() => "error");

export async function deepScan(server: ServerView | null, sample: boolean) {
  // Local dev has no real client IP to compare against.
  const serverIp = sample ? null : (server?.ip ?? null);
  const [webrtcResult, fontResult, mediaResult, locationResult] = await Promise.all([
    settle(webrtc(serverIp)),
    settle(fonts()),
    settle(media()),
    settle(location(server)),
  ]);
  return { webrtc: webrtcResult, fonts: fontResult, media: mediaResult, location: locationResult };
}
