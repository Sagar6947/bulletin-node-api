import ffmpeg from "fluent-ffmpeg";
import path from "path";
import fs from "fs";
import os from "os";
import { createCanvas, loadImage, registerFont } from "canvas";
import { fileURLToPath } from "url";

// ─── __dirname for ES Modules ─────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

// ─── FFmpeg binary ────────────────────────────────────────────────────────────
ffmpeg.setFfmpegPath(
  process.env.FFMPEG_PATH ||
  (process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg")
);

// ─── Font paths ───────────────────────────────────────────────────────────────
const FONTS_DIR = path.join(__dirname, "fonts");

const FONT_HINDI_PATH = fs.existsSync(path.join(FONTS_DIR, "NotoSansDevanagari-Bold.ttf"))
  ? path.join(FONTS_DIR, "NotoSansDevanagari-Bold.ttf")
  : process.platform === "win32"
    ? "C:/Windows/Fonts/mangal.ttf"
    : "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf";

const FONT_LATIN_PATH = fs.existsSync(path.join(FONTS_DIR, "NotoSans-Bold.ttf"))
  ? path.join(FONTS_DIR, "NotoSans-Bold.ttf")
  : process.platform === "win32"
    ? "C:/Windows/Fonts/arialbd.ttf"
    : "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf";

console.log("🔤 HINDI FONT :", FONT_HINDI_PATH);
console.log("🔤 LATIN FONT :", FONT_LATIN_PATH);

// ─── Register fonts for Canvas (used for overlay only, not ticker) ────────────
let _fontsRegistered = false;
function ensureFontsRegistered() {
  if (_fontsRegistered) return;
  try {
    if (fs.existsSync(FONT_HINDI_PATH)) {
      registerFont(FONT_HINDI_PATH, { family: "HindiFont", weight: "bold" });
      console.log("✅ HindiFont registered");
    }
  } catch (e) { console.warn("⚠️  HindiFont register failed:", e.message); }
  try {
    if (fs.existsSync(FONT_LATIN_PATH)) {
      registerFont(FONT_LATIN_PATH, { family: "LatinFont", weight: "bold" });
      console.log("✅ LatinFont registered");
    }
  } catch (e) { console.warn("⚠️  LatinFont register failed:", e.message); }
  _fontsRegistered = true;
}

// ─── PARALLEL CONCURRENCY LIMIT ──────────────────────────────────────────────
const CPU_CORES    = os.cpus().length;
const MAX_PARALLEL = Math.max(2, Math.ceil(CPU_CORES / 2));
console.log(`💻 CPU Cores: ${CPU_CORES} → Max parallel segments: ${MAX_PARALLEL}`);

// ─── Utilities ────────────────────────────────────────────────────────────────
function formatDate(raw) {
  try {
    const d = raw ? new Date(raw) : new Date();
    if (isNaN(d.getTime())) throw new Error("invalid");
    const dd = String(d.getDate()).padStart(2, "0");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const yy = String(d.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  } catch {
    const n = new Date();
    return `${String(n.getDate()).padStart(2,"0")}/${String(n.getMonth()+1).padStart(2,"0")}/${String(n.getFullYear()).slice(-2)}`;
  }
}

function getAudioDuration(filePath) {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err || !meta?.format?.duration) return resolve(8);
      resolve(Math.max(2, parseFloat(meta.format.duration) + 0.3));
    });
  });
}

function hasAudioStream(filePath) {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, meta) => {
      if (err || !meta?.streams) return resolve(false);
      resolve(meta.streams.some(s => s.codec_type === "audio"));
    });
  });
}

function makeBlackFrame() {
  const c = createCanvas(2, 2);
  const x = c.getContext("2d");
  x.fillStyle = "black";
  x.fillRect(0, 0, 2, 2);
  const b = c.toBuffer("image/png");
  x.clearRect(0, 0, 2, 2);
  return b;
}

function getAllAudioDurations(segments, uploadsDir) {
  return Promise.all(segments.map((seg) => {
    if (!seg.audioFile) return Promise.resolve(8);
    const audioPath = path.join(uploadsDir, path.basename(seg.audioFile));
    if (!fs.existsSync(audioPath)) return Promise.resolve(8);
    return getAudioDuration(audioPath);
  }));
}

// ─── XML escape for SVG ───────────────────────────────────────────────────────
function escXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ─── Overlay PNG (Top bar + Desk label + Website) ────────────────────────────
let _overlayCache    = null;
let _overlayCacheKey = "";

async function generateOverlayPNG({ channelLogo, deskLabel, dateLocation, website }) {
  const cacheKey = `${channelLogo}|${deskLabel}|${dateLocation}|${website}`;
  if (_overlayCache && _overlayCacheKey === cacheKey) {
    console.log("⚡ Overlay PNG cache hit — skipping redraw");
    return _overlayCache;
  }

  ensureFontsRegistered();

  const W = 1280, H = 720, TICKER_H = 56, TOP_BAR_H = 52;
  const canvas = createCanvas(W, H);
  const ctx    = canvas.getContext("2d");
  ctx.clearRect(0, 0, W, H);

  // ── Top bar: NO black background — date/logo directly on video ──────────
  // Sirf text shadow dete hain readability ke liye
  ctx.shadowColor   = "rgba(0,0,0,0.85)";
  ctx.shadowBlur    = 6;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 1;

  ctx.fillStyle    = "#ffffff";
  ctx.font         = "bold 17px LatinFont, Arial";
  ctx.textAlign    = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(formatDate(dateLocation), 16, TOP_BAR_H / 2);
  ctx.shadowColor = "transparent"; // reset shadow

  if (channelLogo && fs.existsSync(channelLogo)) {
    try {
      const img = await loadImage(channelLogo);
      const maxLogoH = 40, maxLogoW = 160;
      let logoH = maxLogoH;
      let logoW = Math.round(img.width * (logoH / img.height));
      if (logoW > maxLogoW) { logoW = maxLogoW; logoH = Math.round(img.height * (logoW / img.width)); }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.shadowColor   = "rgba(0,0,0,0.6)";
      ctx.shadowBlur    = 8;
      ctx.drawImage(img, W - logoW - 14, Math.round((TOP_BAR_H - logoH) / 2), logoW, logoH);
      ctx.shadowColor = "transparent";
    } catch (_) {}
  }

  if (deskLabel) {
    const text   = deskLabel.toUpperCase();
    ctx.font     = "bold 30px LatinFont, Arial";
    const labelW = ctx.measureText(text).width + 36;
    const labelH = 44;
    const labelY = H - TICKER_H - labelH - 10;
    ctx.fillStyle = "rgba(8,12,20,0.90)";
    ctx.fillRect(16, labelY, labelW, labelH);
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(16, labelY, 5, labelH);
    ctx.fillStyle    = "#ffffff";
    ctx.textAlign    = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 30, labelY + labelH / 2);
  }

  if (website) {
    ctx.font         = "14px LatinFont, Arial";
    ctx.textAlign    = "right";
    ctx.textBaseline = "bottom";
    ctx.fillStyle    = "rgba(255,255,255,0.50)";
    ctx.fillText(website, W - 14, H - TICKER_H - 8);
  }

  // ── Static BREAKING badge (left side of ticker, never scrolls) ────────────
  const BADGE_W = 125;
  const BADGE_Y = H - TICKER_H;
  // Dark red background
  ctx.fillStyle = "#b91c1c";
  ctx.fillRect(0, BADGE_Y, BADGE_W, TICKER_H);
  // Divider line
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.fillRect(BADGE_W - 2, BADGE_Y + 8, 2, TICKER_H - 16);
  // BREAKING text
  ctx.font         = "bold 19px LatinFont, Arial";
  ctx.fillStyle    = "#ffffff";
  ctx.textAlign    = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("BREAKING", BADGE_W / 2, BADGE_Y + TICKER_H / 2);

  const buf = canvas.toBuffer("image/png");
  ctx.clearRect(0, 0, W, H);
  _overlayCache    = buf;
  _overlayCacheKey = cacheKey;
  return buf;
}

// ─── SVG + Sharp based Hindi Ticker Strip ─────────────────────────────────────
//
//  WHY SVG + Sharp?
//  ─────────────────
//  node-canvas registerFont() Windows pe Devanagari ko properly shape nahi karta
//  because it lacks HarfBuzz text shaping for complex scripts.
//
//  Sharp (libvips + librsvg) internally uses Pango + HarfBuzz for SVG text,
//  which gives PERFECT Hindi/Devanagari rendering.
//
//  Font ko base64 mein SVG ke andar embed karte hain — koi system font
//  dependency nahi, aapke project ke fonts/ folder ka font direct use hoga.
//
async function generateTickerStrip(tickerText, tmpDir, segIndex) {
  const TICKER_H  = 56;
  const BADGE_W   = 125;
  const FONT_SIZE = 21;
  const SEP       = "   •   ";
  const REPEATS   = 6;

  // Ticker strip mein SIRF scrolling text — BREAKING badge overlay mein static hai
  const AVG_CHAR_W = FONT_SIZE * 0.85;
  const textW      = Math.ceil((tickerText.length * AVG_CHAR_W) + (SEP.length * FONT_SIZE * 0.5));
  const unitW      = Math.max(textW, 300);
  const STRIP_W    = unitW * REPEATS + 200;  // NO BADGE_W — badge is in overlay

  // Build repeated text
  const fullText = Array(REPEATS).fill(tickerText).join(SEP);

  const stripPath = path.join(tmpDir, `ticker_${segIndex}.png`);

  // ── Try Sharp + SVG ───────────────────────────────────────────────────────
  let sharpAvailable = false;
  try {
    const { default: sharp } = await import("sharp");
    sharpAvailable = true;

    if (!fs.existsSync(FONT_HINDI_PATH)) {
      throw new Error(`Font not found: ${FONT_HINDI_PATH}`);
    }

    const fontB64  = fs.readFileSync(FONT_HINDI_PATH).toString("base64");
    const textY    = Math.round(TICKER_H * 0.67);

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${STRIP_W}" height="${TICKER_H}">
  <defs>
    <style>
      @font-face {
        font-family: 'HindiTicker';
        src: url('data:font/truetype;base64,${fontB64}') format('truetype');
        font-weight: bold;
      }
    </style>
  </defs>

  <!-- Red ticker background (full width, no badge area) -->
  <rect width="${STRIP_W}" height="${TICKER_H}" fill="#dc2626"/>

  <!-- Hindi scrolling text starts from x=12 (no badge offset needed) -->
  <text
    x="12"
    y="${textY}"
    font-family="HindiTicker, Noto Sans Devanagari, sans-serif"
    font-size="${FONT_SIZE}"
    font-weight="bold"
    fill="#ffffff"
  >${escXml(fullText)}</text>
</svg>`;

    await sharp(Buffer.from(svg)).png().toFile(stripPath);
    console.log(`🎞️  [SVG+Sharp] Ticker [${segIndex}] → W=${STRIP_W} unitW=${unitW}`);

  } catch (err) {
    console.warn(`⚠️  Sharp/SVG failed (${err.message}), using canvas fallback`);
    ensureFontsRegistered();

    const canvas = createCanvas(STRIP_W, TICKER_H);
    const ctx    = canvas.getContext("2d");

    // Only red background + scrolling text (no badge)
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(0, 0, STRIP_W, TICKER_H);

    ctx.font         = `bold ${FONT_SIZE}px HindiFont, Arial`;
    ctx.fillStyle    = "#ffffff";
    ctx.textAlign    = "left";
    ctx.textBaseline = "middle";

    let x = 12;
    for (let r = 0; r < REPEATS; r++) {
      ctx.fillText(tickerText, x, TICKER_H / 2);
      const tw = ctx.measureText(tickerText).width;
      x += Math.ceil(tw);
      ctx.fillText(SEP, x, TICKER_H / 2);
      x += Math.ceil(ctx.measureText(SEP).width);
    }

    fs.writeFileSync(stripPath, canvas.toBuffer("image/png"));
    console.log(`🎞️  [Canvas] Ticker [${segIndex}] → W=${STRIP_W} unitW=${unitW}`);
  }

  return { stripPath, stripWidth: STRIP_W, unitWidth: unitW };
}

// ─── Universal clip normalizer ────────────────────────────────────────────────
async function normalizeClip(srcPath, outPath, label) {
  console.log(`⚡ Normalizing ${label}...`);
  const srcHasAudio = await hasAudioStream(srcPath);
  console.log(`   ${label} audio stream: ${srcHasAudio}`);

  await new Promise((resolve, reject) => {
    const cmd = ffmpeg(srcPath);

    if (srcHasAudio) {
      cmd.outputOptions([
        "-vf",     "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30",
        "-c:v",    "libx264",
        "-preset", "ultrafast",
        "-crf",    "20",
        "-pix_fmt","yuv420p",
        "-r",      "30",
        "-c:a",    "aac",
        "-ar",     "44100",
        "-ac",     "2",
        "-b:a",    "128k",
      ]);
    } else {
      cmd
        .complexFilter(["aevalsrc=0:channel_layout=stereo:sample_rate=44100[aout]"])
        .outputOptions([
          "-map",    "0:v",
          "-map",    "[aout]",
          "-vf",     "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30",
          "-c:v",    "libx264",
          "-preset", "ultrafast",
          "-crf",    "20",
          "-pix_fmt","yuv420p",
          "-r",      "30",
          "-c:a",    "aac",
          "-ar",     "44100",
          "-ac",     "2",
          "-b:a",    "128k",
          "-shortest",
        ]);
    }

    cmd
      .output(outPath)
      .on("end",   () => { console.log(`✅ ${label} ready`); resolve(); })
      .on("error", (e) => { console.error(`❌ ${label} failed:`, e.message); reject(e); })
      .run();
  });

  return outPath;
}

// ─── Single Segment Encoder ───────────────────────────────────────────────────
async function encodeSegment({
  i, seg, segDuration, overlayPath,
  uploadsDir, tmpDir,
}) {
  const segOut    = path.join(tmpDir, `seg_${i}.mp4`);
  const mediaPath = seg.mediaFile ? path.join(uploadsDir, path.basename(seg.mediaFile)) : null;
  const audioPath = seg.audioFile ? path.join(uploadsDir, path.basename(seg.audioFile)) : null;
  const hasMedia  = !!(mediaPath && fs.existsSync(mediaPath));
  const hasAudio  = !!(audioPath && fs.existsSync(audioPath));

  let inputPath     = mediaPath;
  let isStaticImage = false;

  if (!hasMedia) {
    inputPath     = path.join(tmpDir, `black_${i}.png`);
    isStaticImage = true;
    fs.writeFileSync(inputPath, makeBlackFrame());
  } else {
    const ext = path.extname(inputPath).toLowerCase();
    isStaticImage = [".jpg",".jpeg",".png",".webp",".gif",".bmp"].includes(ext);
  }

  // ── Generate SVG-based Hindi ticker strip ─────────────────────────────────
  const { stripPath, stripWidth, unitWidth } = await generateTickerStrip(
    seg.tickerText || "BREAKING NEWS  •  STAY TUNED",
    tmpDir,
    i
  );

  const TICKER_H      = 56;
  const TICKER_Y      = 720 - TICKER_H;  // 664
  const SCROLL_SPEED  = 130;
  const BADGE_W       = 125;
  // Give each segment ALL available threads since runParallel handles concurrency
  const threadsPerSeg = Math.max(2, Math.floor(CPU_CORES / MAX_PARALLEL));

  await new Promise((resolve, reject) => {
    const cmd = ffmpeg();

    // 0: main media
    if (isStaticImage) {
      cmd.input(inputPath).inputOptions(["-loop","1","-framerate","30","-t",String(segDuration)]);
    } else {
      cmd.input(inputPath).inputOptions(["-stream_loop","-1","-fflags","discardcorrupt"]);
    }

    // 1: overlay PNG
    cmd.input(overlayPath).inputOptions(["-loop","1","-framerate","30"]);

    // 2: ticker strip PNG
    cmd.input(stripPath).inputOptions(["-loop","1","-framerate","30"]);

    // 3: audio (optional)
    if (hasAudio) cmd.input(audioPath);

    // Visible ticker area width (from badge end to right edge)
    const TICKER_VISIBLE_W = 1280 - BADGE_W;

    // 1 second pause at start, then smooth scroll
    const scrollExpr = `mod(max(0\\,t-1)*${SCROLL_SPEED}\\,${unitWidth})`;

    const filterChain = [
      `[0:v]scale=1280:720:force_original_aspect_ratio=decrease,` +
      `pad=1280:720:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30[base]`,

      `[base][1:v]overlay=0:0[ov]`,

      `[2:v]scale=${stripWidth}:${TICKER_H}[tickerraw]`,

      `[tickerraw]crop=${TICKER_VISIBLE_W}:${TICKER_H}:${scrollExpr}:0[tickercropped]`,

      `[ov][tickercropped]overlay=x=${BADGE_W}:y=${TICKER_Y}:shortest=1[out]`,
    ];

    if (!hasAudio) {
      filterChain.push(
        `aevalsrc=0:channel_layout=stereo:sample_rate=44100:duration=${segDuration}[aout]`
      );
    }

    cmd.complexFilter(filterChain);

    const outOpts = [
      "-map",     "[out]",
      "-c:v",     "libx264",
      "-preset",  "ultrafast",
      "-crf",     "20",
      "-pix_fmt", "yuv420p",
      "-r",       "30",
      "-g",       "60",
      "-threads", String(threadsPerSeg),
      "-movflags","+faststart",
      "-t",       String(segDuration),
    ];

    if (hasAudio) {
      outOpts.push("-map","3:a","-c:a","aac","-ar","44100","-ac","2","-b:a","128k");
    } else {
      outOpts.push("-map","[aout]","-c:a","aac","-ar","44100","-ac","2","-b:a","128k");
    }

    cmd
      .outputOptions(outOpts)
      .output(segOut)
      .on("start", () => console.log(`[seg ${i}] ▶ started  dur=${segDuration.toFixed(1)}s  audio=${hasAudio}`))
      .on("end",   () => {
        console.log(`[seg ${i}] ✅ done`);
        if (!hasMedia) try { fs.unlinkSync(inputPath); } catch (_) {}
        try { fs.unlinkSync(stripPath); } catch (_) {}
        resolve();
      })
      .on("error", (err) => {
        console.error(`[seg ${i}] ❌ ${err.message}`);
        reject(new Error(`Segment ${i + 1} failed: ${err.message}`));
      })
      .run();
  });

  return segOut;
}

// ─── Parallel Batch Runner ────────────────────────────────────────────────────
async function runParallel(tasks, concurrency) {
  const results = new Array(tasks.length);
  let   cursor  = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const i    = cursor++;
      results[i] = await tasks[i]();
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, worker)
  );
  return results;
}

// ─── Main render export ───────────────────────────────────────────────────────
export async function renderVideo({
  jobId,
  channelLogo,
  dateLocation,
  deskLabel,
  website,
  introFile,
  outroFile,
  transitionFile,
  segments,
  uploadsDir,
  outputDir,
}) {
  const outputPath = path.join(outputDir, `${jobId}.mp4`);
  const tmpDir     = path.join(outputDir, `tmp_${jobId}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  ensureFontsRegistered();
  const startTime = Date.now();

  try {
    console.log("⚡ [1/5] Fetching all audio durations...");
    const allDurations = await getAllAudioDurations(segments, uploadsDir);
    console.log("✅ Durations:", allDurations.map(d => `${d.toFixed(1)}s`).join(" | "));

    console.log("⚡ [2/5] Generating overlay PNG...");
    const logoPath = channelLogo
      ? path.join(uploadsDir, path.basename(channelLogo))
      : null;
    const overlayBuf = await generateOverlayPNG({
      channelLogo: (logoPath && fs.existsSync(logoPath)) ? logoPath : null,
      deskLabel, dateLocation, website,
    });
    const overlayPath = path.join(tmpDir, "overlay_shared.png");
    fs.writeFileSync(overlayPath, overlayBuf);
    console.log("✅ Overlay PNG ready");

    console.log("⚡ [3/5] Preparing intro / outro / transition...");
    let introPath = null, outroPath = null, transitionPath = null;

    if (introFile) {
      const src = path.join(uploadsDir, path.basename(introFile));
      if (fs.existsSync(src)) introPath = await normalizeClip(src, path.join(tmpDir, "intro_final.mp4"), "Intro");
      else console.warn("⚠️  Intro not found:", src);
    }
    if (outroFile) {
      const src = path.join(uploadsDir, path.basename(outroFile));
      if (fs.existsSync(src)) outroPath = await normalizeClip(src, path.join(tmpDir, "outro_final.mp4"), "Outro");
      else console.warn("⚠️  Outro not found:", src);
    }
    if (transitionFile) {
      const src = path.join(uploadsDir, path.basename(transitionFile));
      if (fs.existsSync(src)) transitionPath = await normalizeClip(src, path.join(tmpDir, "transition_final.mp4"), "Transition");
      else console.warn("⚠️  Transition not found:", src);
    }

    console.log(`⚡ [4/5] Encoding ${segments.length} segments — ${MAX_PARALLEL} at a time...`);
    const tasks    = segments.map((seg, i) => () =>
      encodeSegment({ i, seg, segDuration: allDurations[i], overlayPath, uploadsDir, tmpDir })
    );
    const segPaths = await runParallel(tasks, MAX_PARALLEL);
    console.log(`✅ All ${segments.length} segments done`);
    try { fs.unlinkSync(overlayPath); } catch (_) {}

    console.log("⚡ [5/5] Joining all clips...");
    const finalOrder = [];
    if (introPath) finalOrder.push(introPath);
    for (let i = 0; i < segPaths.length; i++) {
      finalOrder.push(segPaths[i]);
      if (transitionPath && i < segPaths.length - 1) finalOrder.push(transitionPath);
    }
    if (outroPath) finalOrder.push(outroPath);

    console.log(`📋 Clip order (${finalOrder.length} total):`);
    finalOrder.forEach((p, idx) => console.log(`   ${idx + 1}. ${path.basename(p)}`));

    if (finalOrder.length === 1) {
      fs.renameSync(finalOrder[0], outputPath);
    } else {
      const listFile = path.join(tmpDir, "concat.txt");
      fs.writeFileSync(listFile, finalOrder.map(p => `file '${p}'`).join("\n"));
      await new Promise((resolve, reject) => {
        ffmpeg()
          .input(listFile)
          .inputOptions(["-f","concat","-safe","0"])
          .outputOptions(["-c","copy"])
          .output(outputPath)
          .on("end",   resolve)
          .on("error", reject)
          .run();
      });
    }

    fs.rmSync(tmpDir, { recursive: true, force: true });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`🎉 Video ready in ${elapsed}s → ${outputPath}`);
    return outputPath;

  } catch (err) {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    throw err;
  }
}