import makeWASocket, {
  useMultiFileAuthState,
  downloadMediaMessage,
  DisconnectReason,
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode-terminal";
import fs from "fs";
import os from "os";
import path from "path";
import { exec, execSync, execFile } from "child_process";
import { promisify } from "util";

// Admin terdaftar: hanya ID di daftar ini yang boleh memakai fitur admin.
// ID pertama = pemilik bot (satu-satunya yang boleh restart dan terminal).
// Tambah admin lewat Termux: sh ~/botwa/tambah-admin.sh ID@lid
const ADMINS = [
  "ISI_ID_KAMU@lid",
  // "1234567890@lid",
];

const execFileP = promisify(execFile);
const run = (c) => execSync(c, { timeout: 15000 }).toString().trim();
const safe = (fn, fb = "-") => { try { return fn(); } catch { return fb; } };
const isAdminId = (id) => ADMINS.includes(id);
const bare = (j) => (j || "").replace(/:\d+@/, "@");

const BLOCKED = /(rm\s+(-\w+\s+)*(\/|~|\$HOME|\*)(\s|$)|mkfs|\bdd\s+if=|:\(\)\s*\{|botwa\/session)/i;

process.on("unhandledRejection", (e) => console.error("Rejection:", e));
process.on("uncaughtException", (e) => console.error("Exception:", e));

// ---------- Helper pesan ----------
function unwrap(m) {
  let cur = m;
  for (let i = 0; i < 3; i++) {
    const inner =
      cur?.ephemeralMessage?.message ||
      cur?.viewOnceMessage?.message ||
      cur?.viewOnceMessageV2?.message ||
      cur?.documentWithCaptionMessage?.message;
    if (!inner) break;
    cur = inner;
  }
  return cur;
}

// ---------- Status & baterai ----------
function getStatus() {
  // Isi kalau mau nama pasaran chipset, misal "MediaTek Helio G81". Kosong = deteksi otomatis.
  const CHIPSET_NAME = "";

  const props = {};
  safe(() =>
    run("getprop").split("\n").forEach((l) => {
      const m = l.match(/^\[(.+?)\]: \[(.*)\]$/);
      if (m) props[m[1]] = m[2];
    })
  );
  const prop = (k) => props[k] || "";

  const size = (b) =>
    b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + " GB" : (b / 1024 ** 2).toFixed(2) + " MB";
  const dur = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return [d && d + "d", (d || h) && h + "h", (d || h || m) && m + "m", s + "s"]
      .filter(Boolean)
      .join(" ");
  };

  // Device, ROM, chipset, kernel
  const model = prop("ro.product.model") || prop("ro.product.name") || "-";
  const code = prop("ro.product.device");
  const device = model + (code ? ` (${code})` : "");

  const romName =
    ["ro.modversion", "ro.lineage.version", "ro.crdroid.version", "ro.pixelexperience.version",
     "ro.evolution.version", "ro.build.display.id", "ro.build.id"]
      .map(prop).find(Boolean) || "-";
  const android = prop("ro.build.version.release");
  const rom = romName + (android ? ` (Android ${android})` : "");

  const soc = [prop("ro.soc.manufacturer"), prop("ro.soc.model")].filter(Boolean).join(" ");
  const cpuHw = safe(
    () => (fs.readFileSync("/proc/cpuinfo", "utf8").match(/^Hardware\s*:\s*(.+)$/m) || [])[1],
    ""
  );
  const chipset =
    CHIPSET_NAME || soc || cpuHw || prop("ro.board.platform") || prop("ro.hardware") || "-";

  // Memori (RAM dan ZRAM/swap)
  const mi = safe(() => fs.readFileSync("/proc/meminfo", "utf8"), "");
  const mem = (k) => Number((mi.match(new RegExp("^" + k + ":\\s+(\\d+)", "m")) || [])[1] || 0) * 1024;
  const ramTotal = mem("MemTotal");
  const ramUsed = ramTotal - (mem("MemAvailable") || mem("MemFree") + mem("Buffers") + mem("Cached"));
  const zTotal = mem("SwapTotal");
  const zUsed = zTotal - mem("SwapFree");

  // Storage internal dan SD card
  const compact = (b) =>
    b >= 1024 ** 3
      ? (b / 1024 ** 3).toFixed(1).replace(/\.0$/, "") + "G"
      : Math.round(b / 1024 ** 2) + "M";
  const df = (p) => {
    const s = fs.statfsSync(p);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    const used = total - s.bfree * s.bsize;
    return { total: compact(total), used: compact(used), free: compact(free) };
  };
  let st = safe(() => df("/data"), null) || safe(() => df(process.env.HOME), null)
    || { total: "-", used: "-", free: "-" };
  const sdId = safe(
    () => fs.readdirSync("/storage").find((n) => /^[0-9A-F]{4}-[0-9A-F]{4}$/i.test(n)),
    ""
  );
  const sdInfo = sdId ? safe(() => df("/storage/" + sdId), null) : null;
  const sd = sdInfo
    ? `Total : ${sdInfo.total}\nUsed : ${sdInfo.used}\nFree : ${sdInfo.free}`
    : "N/A";

  // Uptime (termasuk tidur) dan deep sleep (selisih waktu boot dengan waktu aktif)
  const boot = Number(
    safe(() => fs.readFileSync("/proc/uptime", "utf8").split(" ")[0], os.uptime())
  );
  const awake = Number(process.hrtime.bigint() / 1000000000n);

  return `💻 *System Info*

📱 Device : ${device}
🎨 ROM : ${rom}
⚙️ Chipset : ${chipset}
🐧 Kernel : ${os.release()}

🧠 *Memory*
RAM : ${size(ramUsed)} / ${size(ramTotal)}
ZRAM : ${zTotal ? `${size(zUsed)} / ${size(zTotal)}` : "N/A"}

💾 *Storage*
Total : ${st.total}
Used : ${st.used}
Free : ${st.free}

💳 *SD Card*
${sd}

⏱️ *Device*
Uptime : ${dur(boot)}
Deep Sleep : ${dur(boot - awake)}`;
}

function getBattery() {
  const b = JSON.parse(run("termux-battery-status"));
  const L = {
    status: {
      CHARGING: "Mengisi daya ⚡",
      DISCHARGING: "Memakai baterai",
      FULL: "Penuh",
      NOT_CHARGING: "Tidak mengisi",
      UNKNOWN: "Tidak diketahui",
    },
    health: {
      GOOD: "Bagus",
      OVERHEAT: "Overheat 🔥",
      DEAD: "Rusak",
      OVER_VOLTAGE: "Tegangan berlebih",
      COLD: "Terlalu dingin 🥶",
      UNSPECIFIED_FAILURE: "Gagal (tidak spesifik)",
      UNKNOWN: "Tidak diketahui",
    },
    plugged: {
      UNPLUGGED: "Tidak dicolok",
      PLUGGED_AC: "Charger (AC)",
      PLUGGED_USB: "USB",
      PLUGGED_WIRELESS: "Wireless",
    },
  };
  const pct = b.percentage ?? 0;
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)));
  const bar = "█".repeat(filled) + "░".repeat(10 - filled);
  const raw = Math.abs(b.current ?? 0);
  const mA = raw > 20000 ? raw / 1000 : raw;
  const volt = (b.voltage ?? 0) / 1000;
  const watt = ((volt * mA) / 1000).toFixed(2);

  return `🔋 *DETAIL BATERAI*

${bar} ${pct}%
⚡ Status: ${L.status[b.status] || b.status}
🔌 Sumber: ${L.plugged[b.plugged] || b.plugged}
❤️ Kesehatan: ${L.health[b.health] || b.health}
🌡️ Suhu: ${b.temperature}°C
🔧 Tegangan: ${volt.toFixed(3)} V
〽️ Arus: ${Math.round(mA)} mA (±${watt} W)
🧪 Teknologi: ${b.technology || "-"}
📊 Level: ${b.level}/${b.scale}`;
}

// ---------- Stiker ----------
let stickerBusy = false;
async function makeSticker(c) {
  if (stickerBusy) throw new Error("Lagi memproses stiker lain, coba lagi sebentar");
  stickerBusy = true;
  try {
    await makeStickerInner(c);
  } finally {
    stickerBusy = false;
  }
}

async function makeStickerInner({ sock, msg, content, jid }) {
  let target = { key: msg.key, message: content };
  const ctx = content.extendedTextMessage?.contextInfo;
  if (ctx?.quotedMessage) {
    target = {
      key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant },
      message: unwrap(ctx.quotedMessage),
    };
  }
  const m = target.message;
  const isVideo = !!m?.videoMessage;
  const isImage = !!m?.imageMessage;
  if (!isImage && !isVideo) {
    throw new Error("Kirim gambar/video dengan caption !s, atau reply gambar/video dengan !s");
  }

  const size = Number(m.videoMessage?.fileLength || m.imageMessage?.fileLength || 0);
  if (size > 200 * 1024 * 1024) {
    throw new Error("File terlalu besar (maksimal 200 MB)");
  }

  const buf = await downloadMediaMessage(target, "buffer", {}, {
    logger: pino({ level: "silent" }),
    reuploadRequest: sock.updateMediaMessage,
  });

  const id = Date.now() + "-" + Math.random().toString(36).slice(2, 7);
  const inp = path.join(os.tmpdir(), `in-${id}.${isVideo ? "mp4" : "jpg"}`);
  const out = path.join(os.tmpdir(), `out-${id}.webp`);
  const outSound = path.join(os.tmpdir(), `snd-${id}.ogg`);
  fs.writeFileSync(inp, buf);

  try {
    const tiers = isVideo
      ? [
          { fps: 10, dim: 320, q: 40 },
          { fps: 8, dim: 280, q: 30 },
          { fps: 6, dim: 220, q: 20 },
          { fps: 5, dim: 180, q: 15 },
        ]
      : [{ fps: 0, dim: 512, q: 75 }];
    const MAX_BYTES = 980 * 1024;
    let ok = false;

    for (const tier of tiers) {
      const scale = `scale=${tier.dim}:${tier.dim}:force_original_aspect_ratio=decrease,format=rgba,pad=${tier.dim}:${tier.dim}:(ow-iw)/2:(oh-ih)/2:color=#00000000`;
      const args = isVideo
        ? ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inp, "-an", "-vf", `fps=${tier.fps},${scale}`, "-vcodec", "libwebp",
           "-q:v", String(tier.q), "-compression_level", "3", "-loop", "0", out]
        : ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inp, "-an", "-vf", scale, "-vcodec", "libwebp", "-q:v", String(tier.q), "-compression_level", "4", out];
      try {
        await execFileP("ffmpeg", args, { timeout: 600000 });
      } catch (e) {
        console.error("ffmpeg error:", String(e.stderr || e.message).slice(-500));
        if (e.killed) throw new Error("Konversi kelamaan (HP lambat). Coba video yang lebih pendek");
        const detail = String(e.stderr || e.message || "").trim().split("\n").pop();
        throw new Error("Konversi stiker gagal: " + detail.slice(0, 120));
      }
      if (!isVideo || fs.statSync(out).size <= MAX_BYTES) { ok = true; break; }
    }

    if (!ok) throw new Error("Video terlalu panjang/besar sehingga stiker tetap >1MB");

    const msgPayload = { sticker: fs.readFileSync(out) };

    if (isVideo) {
      msgPayload.isAnimated = true;
      try {
        await execFileP(
          "ffmpeg",
          ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inp, "-vn", "-c:a", "libopus", "-b:a", "48k", outSound],
          { timeout: 120000 }
        );
        if (fs.existsSync(outSound) && fs.statSync(outSound).size > 500 && fs.statSync(outSound).size <= 1024 * 1024) {
          msgPayload.sound = fs.readFileSync(outSound);
        }
      } catch {
        // Video tidak memiliki audio / bisu
      }
    }

    await sock.sendMessage(jid, msgPayload, { quoted: msg });
  } finally {
    for (const f of [inp, out, outSound]) fs.rmSync(f, { force: true });
  }
}


// ---------- Custom Suara Stiker ----------
async function makeCustomSoundSticker({ sock, msg, content, jid }) {
  if (stickerBusy) throw new Error("Lagi memproses stiker lain, coba lagi sebentar");
  stickerBusy = true;
  try {
    const ctx = content.extendedTextMessage?.contextInfo;
    const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
    const qTarget = quoted
      ? { key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, message: quoted }
      : null;

    let visualTarget = null;
    let audioTarget = null;

    if (content.imageMessage || content.videoMessage) {
      visualTarget = { key: msg.key, message: content };
      if (quoted?.audioMessage || quoted?.videoMessage) audioTarget = qTarget;
    } else if (content.audioMessage) {
      audioTarget = { key: msg.key, message: content };
      if (quoted?.imageMessage || quoted?.videoMessage || quoted?.stickerMessage) visualTarget = qTarget;
    } else if (quoted) {
      if (quoted.imageMessage || quoted.videoMessage || quoted.stickerMessage) visualTarget = qTarget;
      if (quoted.audioMessage) audioTarget = qTarget;
    }

    if (!visualTarget || !audioTarget) {
      throw new Error("Kirim gambar/video dengan caption !ssound sambil reply audio/VN (atau kirim audio/VN caption !ssound sambil reply gambar/video/stiker)");
    }

    const vm = visualTarget.message;
    const am = audioTarget.message;
    const vSize = Number(vm.videoMessage?.fileLength || vm.imageMessage?.fileLength || vm.stickerMessage?.fileLength || 0);
    const aSize = Number(am.audioMessage?.fileLength || am.videoMessage?.fileLength || 0);
    if (vSize > 200 * 1024 * 1024 || aSize > 200 * 1024 * 1024) {
      throw new Error("File terlalu besar (maksimal 200 MB)");
    }

    const isVideo = !!vm.videoMessage;
    const isSticker = !!vm.stickerMessage;
    const vBuf = await downloadMediaMessage(visualTarget, "buffer", {}, {
      logger: pino({ level: "silent" }),
      reuploadRequest: sock.updateMediaMessage,
    });
    const aBuf = await downloadMediaMessage(audioTarget, "buffer", {}, {
      logger: pino({ level: "silent" }),
      reuploadRequest: sock.updateMediaMessage,
    });

    const id = Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const ext = isSticker ? "webp" : isVideo ? "mp4" : "jpg";
    const inVis = path.join(os.tmpdir(), `cvis-${id}.${ext}`);
    const inAud = path.join(os.tmpdir(), `caud-${id}.bin`);
    const out = path.join(os.tmpdir(), `cout-${id}.webp`);
    const outSound = path.join(os.tmpdir(), `csnd-${id}.ogg`);
    fs.writeFileSync(inVis, vBuf);
    fs.writeFileSync(inAud, aBuf);

    try {
      await execFileP(
        "ffmpeg",
        ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inAud,
         "-vn", "-c:a", "libopus", "-ar", "48000", "-ac", "1", "-b:a", "32k", outSound],
        { timeout: 600000 }
      );
      if (!fs.existsSync(outSound) || fs.statSync(outSound).size <= 500 || fs.statSync(outSound).size > 1024 * 1024) {
        throw new Error("Gagal memproses file audio atau ukuran audio > 1 MB");
      }

      const msgPayload = { sound: fs.readFileSync(outSound) };
      if (isSticker) {
        msgPayload.sticker = vBuf;
        if (vm.stickerMessage?.isAnimated) msgPayload.isAnimated = true;
      } else {
        const tiers = isVideo
          ? [
              { fps: 10, dim: 320, q: 40 },
              { fps: 8, dim: 280, q: 30 },
              { fps: 6, dim: 220, q: 20 },
              { fps: 5, dim: 180, q: 15 },
            ]
          : [{ fps: 0, dim: 512, q: 75 }];
        const MAX_BYTES = 980 * 1024;
        let ok = false;

        for (const tier of tiers) {
          const scale = `scale=${tier.dim}:${tier.dim}:force_original_aspect_ratio=decrease,format=rgba,pad=${tier.dim}:${tier.dim}:(ow-iw)/2:(oh-ih)/2:color=#00000000`;
          const args = isVideo
            ? ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inVis,
               "-an", "-vf", `fps=${tier.fps},${scale}`, "-vcodec", "libwebp",
               "-q:v", String(tier.q), "-compression_level", "3", "-loop", "0", out]
            : ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", inVis, "-an",
               "-vf", scale, "-vcodec", "libwebp", "-q:v", String(tier.q), "-compression_level", "4", out];
          await execFileP("ffmpeg", args, { timeout: 600000 });
          if (!isVideo || fs.statSync(out).size <= MAX_BYTES) { ok = true; break; }
        }
        if (!ok) throw new Error("Video terlalu panjang/besar sehingga stiker tetap >1MB");
        msgPayload.sticker = fs.readFileSync(out);
        if (isVideo) msgPayload.isAnimated = true;
      }

      await sock.sendMessage(jid, msgPayload, { quoted: msg });
    } finally {
      for (const f of [inVis, inAud, out, outSound]) fs.rmSync(f, { force: true });
    }
  } finally {
    stickerBusy = false;
  }
}

// ---------- Terminal owner ----------
async function runTerminal({ reply, react }, command) {
  if (BLOCKED.test(command)) {
    await react("🚫");
    return reply("⛔ Command diblokir demi keamanan.");
  }
  await react("🕒");
  exec(
    command,
    { cwd: process.env.HOME, timeout: 30000, maxBuffer: 1024 * 1024 },
    async (err, stdout, stderr) => {
      let out = ((stdout || "") + (stderr || "")).trim() || "(tanpa output)";
      if (out.length > 3500) out = out.slice(0, 3500) + "\n...[dipotong]";
      const note = err?.killed
        ? "\n⏱️ Timeout 30 detik, dihentikan."
        : err
        ? `\n❌ Exit code: ${err.code}`
        : "";
      await reply("```" + out + "```" + note);
      await react(err ? "❌" : "👍");
    }
  );
}

// ---------- Video downloader (yt-dlp) ----------
// DL_PUBLIC = false -> hanya admin terdaftar. true -> semua orang boleh pakai !dl
const DL_PUBLIC = true;
const DL_HOSTS = ["youtube.com", "youtu.be", "tiktok.com"]; // termasuk subdomain
const MAX_DL_MB = 60;
let dlBusy = false;

function pickUrl(s) {
  const m = (s || "").match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  let u;
  try { u = new URL(m[0]); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  return DL_HOSTS.some((h) => host === h || host.endsWith("." + h)) ? u : null;
}

async function downloadVideo(c) {
  const q = c.content.extendedTextMessage?.contextInfo?.quotedMessage;
  const quotedText = q?.conversation || q?.extendedTextMessage?.text || "";
  const u = pickUrl(c.args) || pickUrl(quotedText);
  if (!u) {
    throw new Error("Kirim link YouTube atau TikTok. Contoh: !dl https://vt.tiktok.com/xxxx");
  }
  if (dlBusy) throw new Error("Lagi ada download lain, coba lagi sebentar");
  dlBusy = true;

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-"));
  try {
    const isTikTok = u.hostname.toLowerCase().endsWith("tiktok.com");
    // TikTok: hindari format "download" (itu yang ada watermark-nya)
    const fmt = isTikTok
      ? "best[format_id!=download]/best"
      : "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/b[height<=720]/b";
    const args = [
      "--no-playlist", "--no-warnings", "--restrict-filenames",
      "--socket-timeout", "20", "--retries", "3",
      "--max-filesize", `${MAX_DL_MB}M`,
      "--js-runtimes", "node",
      "-f", fmt,
      "--merge-output-format", "mp4",
      "-o", path.join(dir, "%(id)s.%(ext)s"),
      u.href,
    ];
    try {
      await execFileP("yt-dlp", args, { timeout: 600000, maxBuffer: 5 * 1024 * 1024 });
    } catch (e) {
      const err = String(e.stderr || e.message || "").trim();
      console.error("yt-dlp error:", err.slice(-600));
      if (e.code === "ENOENT") throw new Error("yt-dlp belum terpasang di Termux");
      if (/larger than max-filesize|File is larger/i.test(err)) {
        throw new Error(`Videonya lebih dari ${MAX_DL_MB} MB`);
      }
      if (/private|login|sign in|age/i.test(err)) {
        throw new Error("Videonya privat atau butuh login");
      }
      throw new Error("Download gagal. Coba lagi, atau update yt-dlp di Termux");
    }

    const file = fs.readdirSync(dir).find((f) => /\.(mp4|mkv|webm|mov)$/i.test(f));
    if (!file) throw new Error("File hasil download nggak ketemu");
    const full = path.join(dir, file);
    const sizeMb = fs.statSync(full).size / 1024 / 1024;
    if (sizeMb > MAX_DL_MB) throw new Error(`Videonya lebih dari ${MAX_DL_MB} MB`);

    const media = /\.mp4$/i.test(file)
      ? { video: { url: full }, mimetype: "video/mp4", caption: "✅ Berhasil" }
      : { document: { url: full }, mimetype: "video/" + path.extname(file).slice(1), fileName: file };
    await c.sock.sendMessage(c.jid, media, { quoted: c.msg });
  } finally {
    dlBusy = false;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}


let mp3Busy = false;
function pickAnyUrl(t) {
  const m = (t || "").match(/https?:\/\/[^\s<>"']+/i);
  if (!m) return null;
  try { const u = new URL(m[0]); return (u.protocol === "https:" || u.protocol === "http:") ? u : null; } catch { return null; }
}
async function downloadAudio(c) {
  const ctx = c.content.extendedTextMessage?.contextInfo;
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  const quotedText = quoted?.conversation || quoted?.extendedTextMessage?.text || "";
  const mediaMsg = (c.content.videoMessage || c.content.documentMessage)
    ? { key: c.msg.key, message: c.content }
    : (quoted?.videoMessage || quoted?.audioMessage || quoted?.documentMessage)
      ? { key: { remoteJid: c.jid, id: ctx.stanzaId, participant: ctx.participant }, message: quoted }
      : null;
  const url = pickAnyUrl(c.args) || pickAnyUrl(quotedText);
  if (!mediaMsg && !url) throw new Error("Kirim/reply video dengan !mp3, atau ketik !mp3 <link>");
  if (mp3Busy) throw new Error("Lagi ada proses audio lain, coba lagi sebentar");
  mp3Busy = true;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mp3-"));
  try {
    let mp3Path = "", title = "audio";
    if (mediaMsg) {
      const m = mediaMsg.message;
      const size = Number(m.videoMessage?.fileLength || m.audioMessage?.fileLength || m.documentMessage?.fileLength || 0);
      if (size > MAX_DL_MB * 1024 * 1024) throw new Error("File terlalu besar (maks " + MAX_DL_MB + " MB)");
      const buf = await downloadMediaMessage(mediaMsg, "buffer", {}, { logger: pino({ level: "silent" }), reuploadRequest: c.sock.updateMediaMessage });
      const inp = path.join(dir, "in.bin");
      mp3Path = path.join(dir, "out.mp3");
      fs.writeFileSync(inp, buf);
      await execFileP("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-t", "30", "-i", inp, "-vn", "-acodec", "libmp3lame", "-b:a", "128k", mp3Path], { timeout: 600000 });
      title = "converted-audio";
    } else {
      const args = ["--no-playlist", "--no-warnings", "--restrict-filenames", "--socket-timeout", "20", "--retries", "3", "--max-filesize", MAX_DL_MB + "M", "--js-runtimes", "node", "-x", "--audio-format", "mp3", "--audio-quality", "128K", "-o", path.join(dir, "%(title).60s-%(id)s.%(ext)s"), url.href];
      await execFileP("yt-dlp", args, { timeout: 600000, maxBuffer: 5 * 1024 * 1024 });
      const file = fs.readdirSync(dir).find((f) => /\.mp3$/i.test(f));
      if (!file) throw new Error("File MP3 hasil convert tidak ketemu");
      mp3Path = path.join(dir, file);
      title = path.parse(file).name;
    }
    await c.sock.sendMessage(c.jid, { audio: { url: mp3Path }, mimetype: "audio/mpeg", fileName: title + ".mp3", ptt: false }, { quoted: c.msg });
  } finally {
    mp3Busy = false;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- Daftar command ----------
const COMMANDS = [
  {
    names: ["ping"],
    desc: "tes bot hidup",
    run: (c) => c.reply("pong!"),
  },
  {
    names: ["!menu", "!help"],
    desc: "tampilkan menu",
    run: (c) => {
      const bannerPath = path.join(process.cwd(), "banner-midori.jpg");
      if (fs.existsSync(bannerPath)) {
        return c.sock.sendMessage(
          c.jid,
          { image: fs.readFileSync(bannerPath), caption: buildMenu() },
          { quoted: c.msg }
        );
      }
      return c.reply(buildMenu());
    },
  },
  {
    names: ["!waktu"],
    desc: "jam dan tanggal",
    run: (c) => {
      const now = new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
      return c.reply("🕒 " + now + " WIB");
    },
  },
  {
    names: ["!dl", "!download"],
    label: "!dl <link>",
    args: true,
    adminOnly: !DL_PUBLIC,
    cooldown: 60000,
    desc: "download video YouTube/TikTok (TikTok tanpa watermark)",
    run: (c) => downloadVideo(c),
  },
  { names: ["!mp3", "!audio", "!tomp3"], label: "!mp3 <link/reply>", args: true, adminOnly: !DL_PUBLIC, cooldown: 30000, desc: "convert video/link ke audio MP3", run: (c) => downloadAudio(c) },
  {
    names: ["!s", "!stiker", "!sticker"],
    cooldown: 15000,
    desc: "buat stiker (kirim/reply gambar atau video)",
    run: (c) => makeSticker(c),
  },
  {
    names: ["!ssound", "!stikersuara"],
    cooldown: 15000,
    desc: "buat stiker dengan custom suara (kirim gambar/video + reply audio/VN)",
    run: (c) => makeCustomSoundSticker(c),
  },
  {
    names: ["!adminm"],
    label: "!adminM",
    owner: true,
    desc: "tampilkan panel ini",
    run: (c) => c.reply(buildAdminMenu()),
  },
  {
    names: ["!status"],
    owner: true,
    desc: "info sistem perangkat (device, RAM, storage, uptime)",
    run: (c) => c.reply(getStatus()),
  },
  {
    names: ["!baterai"],
    owner: true,
    desc: "detail baterai lengkap",
    run: (c) => c.reply(getBattery()),
  },
  {
    names: ["!ip"],
    owner: true,
    desc: "IP lokal HP",
    run: (c) => {
      const w = JSON.parse(run("termux-wifi-connectioninfo"));
      return c.reply("🌐 " + (w.ip || "-"));
    },
  },
  {
    names: ["!restart"],
    owner: true,
    main: true,
    desc: "restart bot",
    run: async (c) => {
      await c.reply("♻️ Restart bot...");
      setTimeout(() => process.exit(0), 1000);
    },
  },
];

const lineOf = (x) => `• ${x.label || x.names[0]} : ${x.desc}`;

function buildMenu() {
  return [
    "╭─〔 *BOT MIDORI* 〕─╮\n│ • ping : tes bot\n│ • !menu : daftar menu\n│ • !waktu : jam & tanggal\n╰───────────────────╯",
    "┌─「 *STICKER* 」\n│ • !s : stiker gambar/video\n│ • !ssound : custom suara stiker\n└───────────────────",
    "┌─「 *DOWNLOADER* 」\n│ • !dl <link> : video YT/TikTok\n│ • !mp3 <link> : convert ke MP3\n└───────────────────",
    "┌─「 *ADMIN* 」\n│ 🔒 _Ketik !adminM (menu admin)_\n└───────────────────",
  ].join("\n\n");
}

function buildAdminMenu() {
  return [
    "╭─〔 *PANEL OWNER* 〕─╮\n│ 🔒 _Khusus admin terdaftar_\n│ 📩 _Hasil dikirim ke chat pribadi_\n╰────────────────────╯",
    "┌─「 *SYSTEM & DEVICE* 」\n│ • !status : info HP, RAM & storage\n│ • !baterai : detail baterai HP\n│ • !ip : cek IP lokal WiFi\n└────────────────────",
    "┌─「 *CONTROL & TERMINAL* 」\n│ • !adminM : tampilkan panel ini\n│ • !restart : restart bot\n│ • $ <cmd> : terminal owner\n└────────────────────",
  ].join("\n\n");
}

// ---------- Koneksi ----------
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState("session");
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: "silent" }),
  });

  sock.ev.on("creds.update", saveCreds);

  // Pairing code (opsional): PAIR_NUMBER=628xxx node index.mjs
  if (!state.creds.registered && process.env.PAIR_NUMBER) {
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(process.env.PAIR_NUMBER);
        console.log("Kode pairing:", code);
      } catch (e) {
        console.error("Gagal minta kode pairing:", e.message);
      }
    }, 3000);
  }

  sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
    if (qr) qrcode.generate(qr, { small: !process.env.QR_BIG });
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log("Koneksi putus, kode:", code, lastDisconnect?.error?.message);
      if (code !== DisconnectReason.loggedOut) setTimeout(start, 5000);
      else console.log("Logged out. Hapus folder session lalu scan ulang.");
    } else if (connection === "open") {
      console.log("Bot nyambung! Akun:", sock.user?.id);
    }
  });

  const cooldowns = new Map();

  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    const msg = messages[0];
    if (!msg?.message) return;

    // abaikan pesan lama
    const ts =
      typeof msg.messageTimestamp === "number"
        ? msg.messageTimestamp
        : msg.messageTimestamp?.toNumber?.() ?? 0;
    if (ts && Date.now() / 1000 - ts > 120) return;

    const content = unwrap(msg.message);
    if (!content) return;
    const jid = msg.key.remoteJid;
    if (!jid || jid === "status@broadcast" || jid.endsWith("@newsletter")) return;

    const fromMe = !!msg.key.fromMe;
    // Pesan dari akun sendiri (fromMe) = pemilik bot (ADMINS[0]).
    const sender = fromMe ? ADMINS[0] : msg.key.participant || jid;
    const isAdmin = isAdminId(sender);
    const isMain = sender === ADMINS[0];
    const isGroup = jid.endsWith("@g.us");

    const text =
      content.conversation ||
      content.extendedTextMessage?.text ||
      content.imageMessage?.caption ||
      content.videoMessage?.caption ||
      "";
    const raw = text.trim();
    if (!raw) return;

    // Terminal: "$ perintah" atau "!sh perintah" (hanya pemilik bot)
    const sh = raw.match(/^(?:\$|!sh)\s+([\s\S]+)$/i);
    if (sh && !isMain) return; // selain pemilik: diabaikan diam-diam
    const first = raw.split(/\s+/)[0].toLowerCase();
    const entry = sh
      ? null
      : COMMANDS.find(
          (x) => x.names.includes(raw.toLowerCase()) || (x.args && x.names.includes(first))
        );
    if (!sh && !entry) return;
    const args = entry?.args ? raw.slice(first.length).trim() : "";

    const react = (emoji) =>
      sock
        .sendMessage(jid, { react: { text: emoji, key: msg.key } })
        .catch(() => {});
    const replyTo = (to, t) =>
      sock.sendMessage(to, { text: t }, to === jid ? { quoted: msg } : undefined);

    // Anti-spam untuk pengguna biasa (admin bebas)
    if (!isAdmin) {
      const now = Date.now();
      const last = cooldowns.get(sender) || 0;
      if (now - last < (entry?.cooldown ?? 4000)) return;
      cooldowns.set(sender, now);
      if (cooldowns.size > 500) cooldowns.clear();
    }

    // Cek hak akses
    const needAdmin = !!sh || !!entry.owner || !!entry.adminOnly;
    const needMain = !!sh || !!entry.main;
    if (needAdmin && !isAdmin) {
      console.log("Ditolak (bukan admin):", sender, "|", raw.slice(0, 30));
      await react("🚫");
      return replyTo(jid, "🔒 Fitur ini khusus admin terdaftar.");
    }
    if (needMain && !isMain) {
      console.log("Ditolak (bukan pemilik):", sender, "|", raw.slice(0, 30));
      await react("🚫");
      return replyTo(jid, "🔒 Fitur ini khusus pemilik bot.");
    }

    // Fitur admin: hasil tidak boleh bocor ke orang lain.
    // Pemilik di chat orang lain -> hasil ke chat sendiri.
    // Admin lain di grup -> hasil lewat chat pribadi.
    const sensitive = !!sh || !!entry.owner;
    const selfJid = bare(sock.user?.id) || ADMINS[0];
    const selfIds = [ADMINS[0], selfJid, bare(sock.user?.lid)].filter(Boolean);
    const isSelf = selfIds.includes(bare(jid));
    let outJid = jid;
    if (sensitive) {
      if (fromMe) outJid = isSelf ? jid : selfJid;
      else if (isGroup) outJid = sender;
    }
    const reply = (t) => replyTo(outJid, t);
    const c = { sock, msg, content, jid, sender, text, args, reply, react };

    console.log("Command:", raw.slice(0, 60), "| dari:", sender, "| chat:", jid, "| hasil ke:", outJid);

    if (sh) {
      await runTerminal(c, sh[1].trim());
      return;
    }

    await react("🕒");
    try {
      await entry.run(c);
      await react("👍");
    } catch (e) {
      console.error("Error command:", e);
      await react("❌");
      await reply("Gagal: " + e.message);
    }
  });
}

start();
