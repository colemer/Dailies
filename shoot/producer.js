// Assembles recorded scene clips into one vertical video, in the browser.
// Clips are played back onto a canvas (with captions and titles drawn on top)
// while the canvas and the clips' audio are re-recorded as a single file.
// It runs in real time: a 30 second video takes about 30 seconds to make.

export const W = 720;
export const H = 1280;

export function pickMime() {
  const options = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
}

export function extFor(mime) {
  return mime.includes("mp4") ? "mp4" : "webm";
}

// Split spoken lines into short caption chunks.
function captionChunks(text) {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const chunks = [];
  let cur = [];
  for (const w of words) {
    cur.push(w);
    if (cur.length >= 5 || (cur.length >= 3 && /[.!?,;:]$/.test(w))) {
      chunks.push(cur);
      cur = [];
    }
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function drawCaption(ctx, text) {
  ctx.font = "800 54px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  const lines = wrap(ctx, text, W - 120);
  const y0 = H * 0.72 - ((lines.length - 1) * 66) / 2;
  lines.forEach((l, i) => {
    const y = y0 + i * 66;
    ctx.lineWidth = 12;
    ctx.strokeStyle = "rgba(0,0,0,.9)";
    ctx.strokeText(l, W / 2, y);
    ctx.fillStyle = "#fff";
    ctx.fillText(l, W / 2, y);
  });
}

function drawBoxed(ctx, text, centerY, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = "800 46px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const lines = wrap(ctx, text, W - 160);
  const lh = 60;
  const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 56;
  const boxH = lines.length * lh + 32;
  ctx.fillStyle = "rgba(255,255,255,.95)";
  ctx.beginPath();
  ctx.roundRect((W - boxW) / 2, centerY - boxH / 2, boxW, boxH, 22);
  ctx.fill();
  ctx.fillStyle = "#111";
  lines.forEach((l, i) => ctx.fillText(l, W / 2, centerY - ((lines.length - 1) * lh) / 2 + i * lh));
  ctx.restore();
}

function drawCover(ctx, video) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return;
  const scale = Math.max(W / vw, H / vh);
  const dw = vw * scale, dh = vh * scale;
  ctx.drawImage(video, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/**
 * segments: [{ blob, durationMs, lines, onScreenText }]
 * opts: { captions, title (string or ""), overlays }
 * Must be called from a tap so playback and audio are allowed to start.
 */
export async function produce({ segments, opts, canvas, onProgress, signal }) {
  const mime = pickMime();
  if (!mime || !canvas.captureStream) throw new Error("This browser can't assemble video. Use Safari on iPhone or Chrome on Android, fully updated.");

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, W, H);

  const video = document.createElement("video");
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.preload = "auto";
  video.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none";
  document.body.appendChild(video);

  const AC = window.AudioContext || window.webkitAudioContext;
  const audio = new AC();
  await audio.resume();
  const dest = audio.createMediaStreamDestination();
  audio.createMediaElementSource(video).connect(dest);

  const out = canvas.captureStream(30);
  dest.stream.getAudioTracks().forEach((t) => out.addTrack(t));
  const rec = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 128_000 });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const stopped = new Promise((r) => (rec.onstop = r));

  const total = segments.reduce((n, s) => n + s.durationMs, 0) || 1;
  let before = 0;
  let current = null;
  let raf = 0;
  let wake = null;
  try { wake = await navigator.wakeLock?.request("screen"); } catch {}

  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (!current) return;
    const t = video.currentTime;
    const dur = current.durationMs / 1000;
    drawCover(ctx, video);
    if (opts.title && current.index === 0 && t < 3) {
      drawBoxed(ctx, opts.title, H * 0.2, Math.min(1, (3 - t) / 0.3));
    } else if (opts.overlays && current.onScreenText) {
      drawBoxed(ctx, current.onScreenText, H * 0.2, 1);
    }
    if (opts.captions && current.chunks.length) {
      const words = current.chunks.reduce((n, c) => n + c.length, 0);
      const pos = Math.min(0.999, Math.max(0, t / dur)) * words;
      let seen = 0;
      for (const c of current.chunks) {
        seen += c.length;
        if (pos < seen) { drawCaption(ctx, c.join(" ")); break; }
      }
    }
    onProgress?.(Math.min(1, (before + t * 1000) / total));
  };

  try {
    rec.start(1000);
    raf = requestAnimationFrame(frame);
    for (let i = 0; i < segments.length; i++) {
      if (signal?.aborted) throw new Error("Cancelled.");
      const seg = segments[i];
      const url = URL.createObjectURL(seg.blob);
      try {
        await new Promise((resolve, reject) => {
          video.onloadeddata = resolve;
          video.onerror = () => reject(new Error(`Scene ${seg.scene + 1} could not be read. Retake it and try again.`));
          video.src = url;
          video.load();
        });
        current = { ...seg, index: i, chunks: captionChunks(seg.lines || "") };
        const ended = new Promise((resolve, reject) => {
          video.onended = resolve;
          video.onerror = () => reject(new Error(`Scene ${seg.scene + 1} stopped playing.`));
          signal?.addEventListener("abort", () => reject(new Error("Cancelled.")), { once: true });
        });
        await video.play();
        await ended;
        before += seg.durationMs;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    // Hold the last frame briefly so the ending isn't clipped.
    await new Promise((r) => setTimeout(r, 250));
    rec.stop();
    await stopped;
    onProgress?.(1);
    return new Blob(parts, { type: mime.split(";")[0] });
  } finally {
    cancelAnimationFrame(raf);
    if (rec.state !== "inactive") rec.stop();
    out.getTracks().forEach((t) => t.stop());
    video.pause();
    video.remove();
    audio.close().catch(() => {});
    wake?.release().catch(() => {});
  }
}
