import { db } from "./db.js";
import { ai, LOCK, AI_ENABLED } from "./ai.js";
import { produce, pickMime, extFor } from "./producer.js";

const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const prefs = {
  get: (k, d) => { const v = localStorage.getItem("hs_" + k); return v === null ? d : JSON.parse(v); },
  set: (k, v) => localStorage.setItem("hs_" + k, JSON.stringify(v)),
};

let toastTimer;
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

// ---------- routing ----------
let cleanup = null;
const actions = {};
async function route() {
  cleanup?.();
  cleanup = null;
  for (const k of Object.keys(actions)) delete actions[k];
  if (AI_ENABLED && !localStorage.getItem("hs_pass")) return lockView();
  if (!AI_ENABLED) await seedDemo();
  const [, view, id] = location.hash.split("/");
  try {
    if (view === "p") await projectView(id);
    else if (view === "i") await itemView(id);
    else if (view === "rec") await recordView(id, Number(location.hash.split("/")[3] || 0));
    else if (view === "make") await makeView(id);
    else await homeView();
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="page"><p class="err">${esc(e.message)}</p><a class="btn" href="#/">Home</a></div>`;
  }
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
window.addEventListener("hashchange", route);
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el, e);
});

// ---------- demo content (builds without AI) ----------
let seeded = false;
async function seedDemo(force) {
  if (seeded && !force) return;
  const { demoRecords, DEMO_VERSION } = await import("./demo-data.js");
  if (force || prefs.get("demo", 0) !== DEMO_VERSION) {
    const { projects, items } = demoRecords();
    for (const p of projects) if (force || !(await db.get("projects", p.id))) await db.put("projects", p);
    for (const it of items) {
      const old = await db.get("items", it.id);
      if (!old) await db.put("items", it);
      else if (force) await db.put("items", { ...it, status: old.status === "scripted" || old.status === "idea" ? "scripted" : old.status });
    }
    prefs.set("demo", DEMO_VERSION);
  }
  seeded = true;
}

// ---------- lock ----------
function lockView() {
  app.innerHTML = `
  <div class="page center">
    <img src="./icon.svg" class="logo" alt="">
    <h1>Hyp Shoot</h1>
    <p class="muted">${LOCK.hint}</p>
    <form id="lock" class="stack">
      <input id="pass" type="password" autocomplete="current-password" placeholder="${LOCK.placeholder}" required>
      <button class="btn primary" type="submit">${LOCK.button}</button>
      <p class="err" id="lockerr"></p>
    </form>
  </div>`;
  document.getElementById("lock").onsubmit = async (e) => {
    e.preventDefault();
    const err = document.getElementById("lockerr");
    err.textContent = "";
    localStorage.setItem("hs_pass", document.getElementById("pass").value);
    try {
      await ai({ mode: "ping" });
      navigator.storage?.persist?.();
      route();
    } catch (ex) {
      localStorage.removeItem("hs_pass");
      err.textContent = ex.message;
    }
  };
}

// ---------- home ----------
const EXAMPLES = [
  "For my personal brand, create 30 days of content, 2 videos per day. I help med spas market themselves on social media.",
  "I'm a UGC creator for Bloom energy drinks. Give me 10 UGC scripts.",
  "5 videos introducing me and my story as a new fitness coach for busy moms.",
];
let creating = false;

async function homeView() {
  const projects = (await db.all("projects")).sort((a, b) => b.createdAt - a.createdAt);
  const items = await db.all("items");
  app.innerHTML = `
  <div class="page">
    <header class="top"><h1>Hyp Shoot</h1>${AI_ENABLED ? `<button class="link" data-act="lock">Lock</button>` : `<em>Demo</em>`}</header>
    ${AI_ENABLED ? "" : `<p class="muted">Pick a content plan, open a video, and tap Start recording. Your script scrolls over the camera while you film.</p>`}
    <section class="card" ${AI_ENABLED ? "" : "hidden"}>
      <h2>What do you want to create?</h2>
      <textarea id="prompt" rows="4" placeholder="Describe your brand or the company you're creating for, and how many videos you want.">${esc(prefs.get("draft", ""))}</textarea>
      <div class="chips">${EXAMPLES.map((x, i) => `<button class="chip" data-act="example" data-i="${i}">${esc(x.length > 48 ? x.slice(0, 46) + "…" : x)}</button>`).join("")}</div>
      <button class="btn primary" data-act="create" ${creating ? "disabled" : ""}>${creating ? "Planning your content…" : "Create content plan"}</button>
    </section>
    <h2 class="sect">${AI_ENABLED ? "Your projects" : "Content plans"}</h2>
    ${projects.length ? projects.map((p) => {
      const mine = items.filter((i) => i.projectId === p.id);
      const done = mine.filter((i) => i.status === "finished").length;
      return `<a class="row" href="#/p/${p.id}"><div><strong>${esc(p.name)}</strong><span class="muted">${mine.length} videos · ${done} finished</span></div><span class="chev">›</span></a>`;
    }).join("") : `<p class="muted">Nothing yet. Describe what you want above and your scripts will appear here.</p>`}
    ${AI_ENABLED ? "" : `<button class="link" data-act="resetdemo">Restore the demo content</button>`}
  </div>`;
  const ta = document.getElementById("prompt");
  ta.oninput = () => prefs.set("draft", ta.value);
  actions.example = (el) => { ta.value = EXAMPLES[el.dataset.i]; prefs.set("draft", ta.value); ta.focus(); };
  actions.resetdemo = async () => { await seedDemo(true); toast("Demo content restored"); homeView(); };
  actions.lock = () => { localStorage.removeItem("hs_pass"); route(); };
  actions.create = async () => {
    const prompt = ta.value.trim();
    if (!prompt) return toast("Describe what you want first.");
    creating = true;
    homeView();
    try {
      const plan = await ai({ mode: "plan", prompt });
      if (!plan.items?.length) throw new Error("The AI didn't return any videos. Try describing it differently.");
      const project = { id: uid(), name: plan.project_name || "Untitled", brief: plan.brief || "", prompt, createdAt: Date.now() };
      await db.put("projects", project);
      let order = 0;
      for (const it of plan.items) {
        await db.put("items", { id: uid(), projectId: project.id, order: order++, day: it.day || 0, title: it.title, format: it.format, hook: it.hook, concept: it.concept, script: null, status: "idea" });
      }
      prefs.set("draft", "");
      creating = false;
      go(`#/p/${project.id}`);
      writeScripts(project.id);
    } catch (e) {
      creating = false;
      if (e.status === 401) { localStorage.removeItem("hs_pass"); return route(); }
      if (!location.hash || location.hash === "#/") homeView();
      toast(e.message);
    }
  };
}

// ---------- script writing (background) ----------
const writing = {}; // projectId -> { left, error }
const inFlight = new Set(); // item ids

async function writeScripts(projectId, onlyIds, instruction) {
  const project = await db.get("projects", projectId);
  let todo = (await db.by("items", "projectId", projectId)).sort((a, b) => a.order - b.order);
  todo = onlyIds ? todo.filter((i) => onlyIds.includes(i.id)) : todo.filter((i) => !i.script);
  todo = todo.filter((i) => !inFlight.has(i.id));
  if (!todo.length) return;
  todo.forEach((i) => inFlight.add(i.id));
  const state = (writing[projectId] ??= { left: 0, error: "" });
  state.left += todo.length;
  state.error = "";
  refresh(projectId);
  const batches = [];
  for (let i = 0; i < todo.length; i += 4) batches.push(todo.slice(i, i + 4));
  const worker = async () => {
    while (batches.length) {
      const batch = batches.shift();
      try {
        const out = await ai({ mode: "scripts", brief: project.brief, prompt: project.prompt, instruction, items: batch });
        for (const s of out.scripts || []) {
          const item = batch.find((b) => b.id === s.id);
          if (!item || !s.scenes?.length) continue;
          const fresh = await db.get("items", item.id);
          if (!fresh) continue;
          fresh.hook = s.hook || fresh.hook;
          fresh.script = { caption: s.caption, hashtags: s.hashtags || [], scenes: s.scenes };
          if (fresh.status === "idea") fresh.status = "scripted";
          await db.put("items", fresh);
        }
      } catch (e) {
        state.error = e.message;
      }
      batch.forEach((b) => inFlight.delete(b.id));
      state.left -= batch.length;
      refresh(projectId, batch.map((b) => b.id));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

function refresh(projectId, itemIds = []) {
  const [, view, id] = location.hash.split("/");
  if ((view === "p" && id === projectId) || (view === "i" && (itemIds.includes(id) || inFlight.has(id)))) route();
}

// ---------- project ----------
const STATUS = { idea: "No script yet", scripted: "Ready to record", recorded: "Recorded", finished: "Finished" };

async function projectView(id) {
  const project = await db.get("projects", id);
  if (!project) return go("#/");
  const items = (await db.by("items", "projectId", id)).sort((a, b) => a.order - b.order);
  const state = writing[id];
  const missing = items.filter((i) => !i.script).length;
  let lastDay = null;
  app.innerHTML = `
  <div class="page">
    <header class="top"><a class="back" href="#/">‹</a><h1>${esc(project.name)}</h1><button class="link danger" data-act="delproject">Delete</button></header>
    <p class="muted small">${esc(project.prompt)}</p>
    ${state?.left ? `<div class="banner"><span class="spin"></span> Writing scripts… ${items.length - missing} of ${items.length} done</div>`
      : missing ? `<div class="banner">${state?.error ? `<span class="err">${esc(state.error)}</span><br>` : ""}${missing} video${missing > 1 ? "s" : ""} still need a script. <button class="link" data-act="writeall">Write them now</button></div>` : ""}
    ${items.map((it) => {
      const head = it.day && it.day !== lastDay ? `<h2 class="sect">Day ${it.day}</h2>` : "";
      lastDay = it.day;
      return `${head}<a class="row" href="#/i/${it.id}"><div><strong>${esc(it.title)}</strong><span class="muted">${esc(it.hook)}</span><span class="tags"><em>${esc(it.format)}</em><em class="s-${it.status}">${inFlight.has(it.id) ? "Writing…" : STATUS[it.status]}</em></span></div><span class="chev">›</span></a>`;
    }).join("")}
  </div>`;
  actions.writeall = () => writeScripts(id);
  actions.delproject = async (el) => {
    if (el.dataset.sure !== "1") { el.dataset.sure = "1"; el.textContent = "Tap again to delete"; return; }
    for (const it of items) await deleteItemData(it.id);
    await db.del("projects", id);
    go("#/");
  };
}

async function deleteItemData(itemId) {
  for (const c of await db.by("clips", "itemId", itemId)) await db.del("clips", c.key);
  await db.del("videos", itemId);
  await db.del("items", itemId);
}

// ---------- item (script) ----------
async function itemView(id) {
  const item = await db.get("items", id);
  if (!item) return go("#/");
  const clips = await db.by("clips", "itemId", id);
  const video = await db.get("videos", id);
  const has = (i) => clips.some((c) => c.scene === i);
  const busy = inFlight.has(id);
  const s = item.script;
  let videoUrl = null;
  app.innerHTML = `
  <div class="page">
    <header class="top"><a class="back" href="#/p/${item.projectId}">‹</a><h1>${esc(item.title)}</h1></header>
    <p class="tags"><em>${esc(item.format)}</em><em class="s-${item.status}">${STATUS[item.status]}</em></p>
    <p class="hook">“${esc(item.hook)}”</p>
    <p class="muted">${esc(item.concept)}</p>
    ${busy ? `<div class="banner"><span class="spin"></span> Writing this script…</div>` : ""}
    ${!s && !busy && AI_ENABLED ? `<button class="btn primary" data-act="write">Write the script</button>` : ""}
    ${s ? `
      ${video ? `<section class="card"><h2>Finished video</h2><video id="final" controls playsinline></video>
        <div class="two"><button class="btn primary" data-act="share">Save / share</button><a class="btn" href="#/make/${id}">Remake</a></div></section>` : ""}
      <div class="two sticky">
        <a class="btn primary" href="#/rec/${id}/${Math.max(0, s.scenes.findIndex((_, i) => !has(i)))}">${clips.length ? "Continue recording" : "Start recording"}</a>
        ${clips.length ? `<a class="btn" href="#/make/${id}">Make video (${clips.length}/${s.scenes.length})</a>` : ""}
      </div>
      <h2 class="sect">Scenes</h2>
      ${s.scenes.map((sc, i) => `
        <section class="card scene">
          <div class="scene-h"><strong>Scene ${i + 1}</strong><em>${sc.type === "broll" ? "B-roll" : "To camera"}</em><span class="muted">~${sc.seconds || "?"}s</span>${has(i) ? `<em class="s-finished">Recorded</em>` : ""}</div>
          <dl><dt>Shot</dt><dd>${esc(sc.shot)}</dd><dt>Angle</dt><dd>${esc(sc.angle)}</dd><dt>Do</dt><dd>${esc(sc.direction)}</dd>${sc.on_screen_text ? `<dt>Text</dt><dd>${esc(sc.on_screen_text)}</dd>` : ""}</dl>
          <label class="muted small">${sc.type === "broll" ? "Voiceover (optional)" : "Say"}</label>
          <textarea data-scene="${i}" rows="${Math.max(2, Math.ceil((sc.lines || "").length / 38))}">${esc(sc.lines)}</textarea>
          <a class="link" href="#/rec/${id}/${i}">${has(i) ? "Retake this scene" : "Record this scene"}</a>
        </section>`).join("")}
      <section class="card"><h2>Caption</h2><p id="cap">${esc(s.caption)}</p><p class="muted">${s.hashtags.map((h) => "#" + esc(String(h).replace(/^#/, ""))).join(" ")}</p><button class="btn" data-act="copycap">Copy caption</button></section>
      <section class="card" ${AI_ENABLED ? "" : "hidden"}><h2>Rewrite with AI</h2><input id="tweak" placeholder="Optional: funnier, shorter, mention the sale…"><button class="btn" data-act="write" ${busy ? "disabled" : ""}>Rewrite script</button></section>
    ` : ""}
    <button class="link danger" data-act="delitem">Delete this video</button>
  </div>`;
  if (video) {
    videoUrl = URL.createObjectURL(video.blob);
    document.getElementById("final").src = videoUrl;
  }
  cleanup = () => videoUrl && URL.revokeObjectURL(videoUrl);
  app.querySelectorAll("textarea[data-scene]").forEach((ta) => {
    ta.onchange = async () => {
      const fresh = await db.get("items", id);
      fresh.script.scenes[Number(ta.dataset.scene)].lines = ta.value;
      await db.put("items", fresh);
      toast("Saved");
    };
  });
  actions.write = () => {
    const instruction = document.getElementById("tweak")?.value.trim() || undefined;
    writeScripts(item.projectId, [id], instruction).then(() => {
      const err = writing[item.projectId]?.error;
      if (err) toast(err);
    });
  };
  actions.copycap = async () => {
    const text = `${s.caption}\n\n${s.hashtags.map((h) => "#" + String(h).replace(/^#/, "")).join(" ")}`;
    try { await navigator.clipboard.writeText(text); toast("Caption copied"); } catch { toast("Couldn't copy. Select the text instead."); }
  };
  actions.share = () => shareVideo(video.blob, item.title);
  actions.delitem = async (el) => {
    if (el.dataset.sure !== "1") { el.dataset.sure = "1"; el.textContent = "Tap again to delete"; return; }
    await deleteItemData(id);
    go(`#/p/${item.projectId}`);
  };
}

async function shareVideo(blob, title) {
  const name = `${(title || "video").replace(/[^\w\- ]+/g, "").trim().slice(0, 50) || "video"}.${extFor(blob.type)}`;
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- record ----------
async function recordView(id, index) {
  const item = await db.get("items", id);
  if (!item?.script) return go(`#/i/${id}`);
  const scenes = item.script.scenes;
  index = Math.min(Math.max(0, index), scenes.length - 1);
  const scene = scenes[index];
  const clips = await db.by("clips", "itemId", id);
  const has = (i) => clips.some((c) => c.scene === i);
  let facing = prefs.get("facing", scene.type === "broll" ? "environment" : "user");
  let size = prefs.get("size", 30);
  let wpm = prefs.get("wpm", 150);

  app.innerHTML = `
  <div class="rec">
    <video id="cam" autoplay playsinline muted></video>
    <div class="rec-top">
      <a class="round" href="#/i/${id}" aria-label="Close">✕</a>
      <div class="dots">${scenes.map((_, i) => `<a href="#/rec/${id}/${i}" class="${i === index ? "on" : ""} ${has(i) ? "done" : ""}">${i + 1}</a>`).join("")}</div>
      <button class="round" data-act="flip" aria-label="Flip camera">⟲</button>
    </div>
    <div class="rec-stack">
    <div class="shot" id="shot" data-act="shot">
      <strong>Scene ${index + 1} of ${scenes.length} · ${sceneKind(scene)}</strong>
      <div class="shot-more"><p><b>Shot</b> ${esc(scene.shot)}</p><p><b>Angle</b> ${esc(scene.angle)}</p><p><b>Do</b> ${esc(scene.direction)}</p></div>
    </div>
    ${scene.lines?.trim() ? `<div class="prompter" id="prompter" data-act="pause"><div id="ptext">${esc(scene.lines)}</div></div>` : `<div class="noprompt">No lines for this scene. Film the shot.</div>`}
    </div>
    <div class="count" id="count" hidden></div>
    <p class="camerr" id="camerr" hidden></p>
    <div class="rec-bottom">
      <div class="tune">
        <span>Speed</span><button data-act="slower">−</button><b id="wpm">${wpm}</b><button data-act="faster">+</button>
        <span>Text</span><button data-act="smaller">−</button><button data-act="bigger">+</button>
      </div>
      <div class="shutter-row">
        <label class="side">Upload<input type="file" id="upload" accept="video/*" hidden></label>
        <button class="shutter" id="shutter" data-act="shutter" aria-label="Record"><i></i></button>
        <span class="side" id="timer">0:00</span>
      </div>
    </div>
    <div class="review" id="review" hidden>
      <video id="take" controls playsinline></video>
      <div class="two"><button class="btn" data-act="retake">Retake</button><button class="btn primary" data-act="keep">${index < scenes.length - 1 ? "Keep · next scene" : "Keep · finish"}</button></div>
    </div>
  </div>`;

  const cam = document.getElementById("cam");
  const ptext = document.getElementById("ptext");
  const prompter = document.getElementById("prompter");
  const shutter = document.getElementById("shutter");
  const timerEl = document.getElementById("timer");
  const review = document.getElementById("review");
  const take = document.getElementById("take");
  let stream = null, recorder = null, chunks = [], startedAt = 0, pending = null, takeUrl = null;
  let state = "idle"; // idle | counting | recording | review
  let scrollY = 0, paused = false, raf = 0, last = 0, countTimer = 0, tick = 0, wake = null, gone = false;

  const applySize = () => { if (ptext) { ptext.style.fontSize = size + "px"; ptext.style.paddingTop = prompter.clientHeight * 0.25 + "px"; layoutPrompt(); } };
  const layoutPrompt = () => { if (ptext) ptext.style.transform = `translateY(${-scrollY}px)`; };
  const resetPrompt = () => { scrollY = 0; paused = false; layoutPrompt(); };
  applySize();

  async function startCamera() {
    stream?.getTracks().forEach((t) => t.stop());
    const errEl = document.getElementById("camerr");
    errEl.hidden = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("insecure");
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (gone) return stream.getTracks().forEach((t) => t.stop());
      cam.srcObject = stream;
      cam.classList.toggle("mirror", facing === "user");
    } catch (e) {
      stream = null;
      errEl.hidden = false;
      errEl.textContent = e.message === "insecure"
        ? "The camera only works over a secure (https) connection."
        : e.name === "NotAllowedError"
          ? "Camera and microphone access is blocked. Allow it in your browser's site settings, then reload."
          : "Couldn't start the camera. Close other apps using it and reload. You can also upload a clip.";
    }
  }

  function scrollLoop(now) {
    raf = requestAnimationFrame(scrollLoop);
    const dt = (now - last) / 1000;
    last = now;
    if (!ptext || paused || state !== "recording") return;
    const words = scene.lines.trim().split(/\s+/).length;
    // The line being read stays a quarter of the way down the box.
    const cs = getComputedStyle(ptext);
    const textH = ptext.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const pxPerSec = textH / Math.max(1, (words / wpm) * 60);
    scrollY = Math.min(textH, scrollY + pxPerSec * dt);
    layoutPrompt();
  }

  function begin() {
    if (!stream) return toast("The camera isn't running.");
    const mime = pickMime();
    if (!mime) return toast("This browser can't record video.");
    state = "counting";
    resetPrompt();
    document.querySelector(".rec").classList.add("live");
    const countEl = document.getElementById("count");
    let n = 3;
    countEl.hidden = false;
    countEl.textContent = n;
    countTimer = setInterval(() => {
      n--;
      if (n > 0) return (countEl.textContent = n);
      clearInterval(countTimer);
      countEl.hidden = true;
      chunks = [];
      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = () => {
        pending = { blob: new Blob(chunks, { type: mime.split(";")[0] }), durationMs: Date.now() - startedAt };
        showReview();
      };
      recorder.start(1000);
      startedAt = Date.now();
      state = "recording";
      shutter.classList.add("on");
      last = performance.now();
      tick = setInterval(() => {
        const sec = Math.floor((Date.now() - startedAt) / 1000);
        timerEl.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
      }, 250);
    }, 1000);
  }

  function stopCountdown() {
    clearInterval(countTimer);
    document.getElementById("count").hidden = true;
    document.querySelector(".rec").classList.remove("live");
    state = "idle";
  }

  function showReview() {
    clearInterval(tick);
    shutter.classList.remove("on");
    state = "review";
    takeUrl && URL.revokeObjectURL(takeUrl);
    takeUrl = URL.createObjectURL(pending.blob);
    take.src = takeUrl;
    review.hidden = false;
  }

  actions.shutter = () => {
    if (state === "idle") begin();
    else if (state === "counting") stopCountdown();
    else if (state === "recording") recorder.stop();
  };
  actions.retake = () => {
    take.pause();
    review.hidden = true;
    pending = null;
    state = "idle";
    timerEl.textContent = "0:00";
    document.querySelector(".rec").classList.remove("live");
    resetPrompt();
  };
  actions.keep = async () => {
    take.pause();
    await db.put("clips", { key: `${id}:${index}`, itemId: id, scene: index, blob: pending.blob, durationMs: pending.durationMs });
    const fresh = await db.get("items", id);
    if (fresh.status !== "finished") { fresh.status = "recorded"; await db.put("items", fresh); }
    go(index < scenes.length - 1 ? `#/rec/${id}/${index + 1}` : `#/make/${id}`);
  };
  actions.flip = async () => {
    if (state !== "idle") return;
    facing = facing === "user" ? "environment" : "user";
    prefs.set("facing", facing);
    await startCamera();
  };
  actions.pause = () => { if (state === "recording") paused = !paused; };
  actions.shot = () => document.getElementById("shot").classList.toggle("closed");
  actions.slower = () => { wpm = Math.max(80, wpm - 10); prefs.set("wpm", wpm); document.getElementById("wpm").textContent = wpm; };
  actions.faster = () => { wpm = Math.min(260, wpm + 10); prefs.set("wpm", wpm); document.getElementById("wpm").textContent = wpm; };
  actions.smaller = () => { size = Math.max(18, size - 2); prefs.set("size", size); applySize(); };
  actions.bigger = () => { size = Math.min(56, size + 2); prefs.set("size", size); applySize(); };

  document.getElementById("upload").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const probe = document.createElement("video");
    probe.preload = "metadata";
    const url = URL.createObjectURL(file);
    const durationMs = await new Promise((r) => {
      probe.onloadedmetadata = () => r(Number.isFinite(probe.duration) ? probe.duration * 1000 : 5000);
      probe.onerror = () => r(0);
      probe.src = url;
    });
    URL.revokeObjectURL(url);
    if (!durationMs) return toast("That file isn't a video this browser can play.");
    pending = { blob: file, durationMs };
    showReview();
  };

  try { wake = await navigator.wakeLock?.request("screen"); } catch {}
  raf = requestAnimationFrame(scrollLoop);
  cleanup = () => {
    gone = true;
    cancelAnimationFrame(raf);
    clearInterval(countTimer);
    clearInterval(tick);
    if (recorder?.state === "recording") { recorder.onstop = null; recorder.stop(); }
    stream?.getTracks().forEach((t) => t.stop());
    takeUrl && URL.revokeObjectURL(takeUrl);
    wake?.release().catch(() => {});
  };
  await startCamera();
}

const sceneKind = (sc) => (sc.type === "broll" ? "B-roll" : "To camera");

// ---------- make video ----------
async function makeView(id) {
  const item = await db.get("items", id);
  if (!item?.script) return go(`#/i/${id}`);
  const scenes = item.script.scenes;
  const clips = (await db.by("clips", "itemId", id)).filter((c) => scenes[c.scene]).sort((a, b) => a.scene - b.scene);
  const missing = scenes.length - clips.length;
  const opt = prefs.get("make", { captions: true, title: true, overlays: true });
  let abort = null, url = null;
  app.innerHTML = `
  <div class="page">
    <header class="top"><a class="back" href="#/i/${id}">‹</a><h1>Make video</h1></header>
    ${!clips.length ? `<p class="muted">Record at least one scene first.</p><a class="btn primary" href="#/rec/${id}/0">Start recording</a>` : `
    <p class="muted">${clips.length} of ${scenes.length} scenes recorded${missing ? `. The ${missing} missing scene${missing > 1 ? "s" : ""} will be left out.` : "."}</p>
    <section class="card" id="opts">
      <label class="check"><input type="checkbox" id="o-captions" ${opt.captions ? "checked" : ""}> Captions from your script</label>
      <label class="check"><input type="checkbox" id="o-title" ${opt.title ? "checked" : ""}> Hook title for the first 3 seconds</label>
      <label class="check"><input type="checkbox" id="o-overlays" ${opt.overlays ? "checked" : ""}> On-screen text from the script</label>
      <button class="btn primary" data-act="make">Create video</button>
    </section>
    <section class="card" id="work" hidden>
      <canvas id="stage"></canvas>
      <div class="bar"><i id="bar"></i></div>
      <p class="muted" id="worktext">Assembling… keep this screen open.</p>
      <button class="btn" data-act="cancel">Cancel</button>
    </section>
    <section class="card" id="done" hidden>
      <video id="result" controls playsinline></video>
      <div class="two"><button class="btn primary" data-act="share">Save / share</button><a class="btn" href="#/i/${id}">Done</a></div>
    </section>`}
  </div>`;
  cleanup = () => { abort?.abort(); url && URL.revokeObjectURL(url); };
  let blob = null;
  actions.make = async () => {
    const opts = { captions: document.getElementById("o-captions").checked, title: document.getElementById("o-title").checked, overlays: document.getElementById("o-overlays").checked };
    prefs.set("make", opts);
    document.getElementById("opts").hidden = true;
    document.getElementById("done").hidden = true;
    document.getElementById("work").hidden = false;
    abort = new AbortController();
    try {
      blob = await produce({
        segments: clips.map((c) => ({ blob: c.blob, durationMs: c.durationMs, scene: c.scene, lines: scenes[c.scene].lines, onScreenText: scenes[c.scene].on_screen_text })),
        opts: { captions: opts.captions, overlays: opts.overlays, title: opts.title ? item.hook : "" },
        canvas: document.getElementById("stage"),
        onProgress: (p) => (document.getElementById("bar").style.width = `${Math.round(p * 100)}%`),
        signal: abort.signal,
      });
      await db.put("videos", { itemId: id, blob, createdAt: Date.now() });
      const fresh = await db.get("items", id);
      fresh.status = "finished";
      await db.put("items", fresh);
      url && URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      document.getElementById("result").src = url;
      document.getElementById("work").hidden = true;
      document.getElementById("done").hidden = false;
    } catch (e) {
      if (!document.getElementById("opts")) return;
      document.getElementById("work").hidden = true;
      document.getElementById("opts").hidden = false;
      toast(e.message);
    }
  };
  actions.cancel = () => abort?.abort();
  actions.share = () => blob && shareVideo(blob, item.title);
}

route();
