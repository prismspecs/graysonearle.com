// The archive gives each pass a start time; NOAA gives the shutdown time.
const OFF = Date.UTC(2025, 5, 6, 17, 40);
const PASSES = [
  { id: "barcelona", place: "Barcelona", start: [11, 3], seconds: 658.8, rows: 1317,
    see: "Two pictures side by side: visible light on the left, infrared on the right. Spain, Corsica and Italy show in both.",
    alt: "Two weather satellite pictures side by side, showing Spain, Corsica and Italy" },
  { id: "gilboa", place: "Gilboa, New York", start: [16, 7], seconds: 778.8, rows: 1557,
    see: "The infrared picture is black. Visible light still shows North America, from Canada down to Florida.",
    alt: "North America in visible light on the left, a black picture on the right" },
  { id: "pune", place: "Pune, India", start: [17, 16], seconds: 718.8, rows: 1437,
    see: "It is night in India, so visible light has nothing to show, and infrared is already off. The satellite keeps sending black.",
    alt: "Two black pictures framed by the satellite’s telemetry" },
  { id: "seattle", place: "Seattle", start: [19, 31], seconds: 658.8, rows: 1317,
    see: "The station wakes on schedule and records eleven minutes of static.",
    alt: "Grey static" },
];
const SHORT = 30; // seconds given to each pass in the two-minute version

const $ = (id) => document.getElementById(id);
const sound = $("sound"), stage = $("picture"), ctx = stage.getContext("2d");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let mode = null, index = 0, frame = 0, shown = -1, pos = { i: 0, t: 0 }, pending = null, drag = null, seekToken = 0;

const hhmm = ([h, m]) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
// Minutes until the shutdown, counted from the clock shown under the timeline.
function remaining(clockMin) {
  const min = Math.round((OFF - Date.UTC(2025, 5, 6)) / 60000) - clockMin, a = Math.abs(min);
  const t = [a >= 60 && `${Math.floor(a / 60)} h`, a % 60 && `${a % 60} min`].filter(Boolean).join(" ").replace(/ /g, "\u00a0");
  return min > 0 ? `${t}\u00a0left.` : `${t}\u00a0after.`;
}

PASSES.forEach((p, i) => {
  p.image = new Image();
  p.image.src = `img/${p.id}.webp`;
  if (i === 3) {
    const off = document.createElement("li");
    off.className = "off";
    off.innerHTML = "<span>NOAA switches it off</span><span class='time'>17:40 UTC</span>";
    $("passes").append(off);
  }
  const li = document.createElement("li"), b = document.createElement("button");
  p.thumb = document.createElement("canvas");
  p.thumb.width = 260; p.thumb.height = 195;
  const place = Object.assign(document.createElement("span"), { className: "place", textContent: p.place });
  const time = Object.assign(document.createElement("span"), { className: "time", textContent: `${hhmm(p.start)} UTC` });
  b.append(p.thumb, place, time);
  b.addEventListener("click", () => play(mode || "full", i));
  p.button = b; li.append(b); $("passes").append(li);
  p.image.addEventListener("load", () => { paint(p, p.thumb, mode ? 0 : p.rows); if (i === 0 && !mode) paint(p, stage, p.rows); });
});

function paint(p, canvas, rows) {
  const c = canvas.getContext("2d"), k = canvas.height / 1557, n = Math.max(0, Math.min(p.rows, Math.floor(rows)));
  c.clearRect(0, 0, canvas.width, canvas.height);
  if (!n || !p.image.naturalWidth) return;
  c.drawImage(p.image, 0, 0, 1040, n, 0, 0, canvas.width, n * k);
  if (canvas === stage && n < p.rows) { c.fillStyle = "#fff"; c.fillRect(0, n * k, canvas.width, 2); }
}

const dur = (j) => (mode === "short" ? SHORT : PASSES[j].seconds);
const total = () => PASSES.reduce((a, _, j) => a + dur(j), 0);
const rowsAt = (j, t) => (mode === "short" ? (t / SHORT) * PASSES[j].rows : t * 2);
const srcFor = (m, j) => `audio/${PASSES[j].id}${m === "short" ? "-short" : ""}.mp3`;
const toGlobal = (j, t) => PASSES.reduce((a, _, k) => a + (k < j ? dur(k) : 0), 0) + t;
function fromGlobal(T) {
  let a = 0;
  for (let j = 0; j < PASSES.length; j++) {
    if (T < a + dur(j) || j === PASSES.length - 1) return { i: j, t: Math.max(0, Math.min(dur(j), T - a)) };
    a += dur(j);
  }
}

const timeline = $("timeline"), clock = $("clock"), tick_ = document.createElement("span");
tick_.className = "tick";
const segs = PASSES.map((p, j) => {
  const seg = document.createElement("span"), fill = document.createElement("span");
  seg.className = "seg"; fill.className = "fill"; seg.append(fill);
  if (j === 3) {
    const cut = document.createElement("span");
    cut.className = "cut"; cut.title = "NOAA switches the satellite off, 17:40 UTC";
    cut.innerHTML = "<span class='sr'>NOAA switches the satellite off, 17:40 UTC</span>";
    timeline.append(cut);
  }
  timeline.append(seg);
  return { seg, fill };
});
timeline.append(tick_);

// Minutes since midnight UTC for a row of pass j: the logged start plus two rows a second.
function minuteAt(j, rows) {
  const p = PASSES[j];
  return Math.floor((p.start[0] * 3600 + p.start[1] * 60 + Math.floor(Math.min(p.rows, Math.max(0, rows)) / 2)) / 60);
}
const count = Object.assign(document.createElement("span"), { ariaHidden: "true" });

function layoutTimeline() {
  segs.forEach((s, j) => { s.seg.style.flexGrow = dur(j); });
  timeline.setAttribute("aria-valuemax", Math.round(total()));
}

function updateTimeline() {
  const { i, t } = pos, rows = rowsAt(i, t), m = minuteAt(i, rows), hm = `${hhmm([Math.floor(m / 60) % 24, m % 60])} UTC`, left = remaining(m);
  if (count.textContent !== left) count.textContent = left;
  segs.forEach((s, j) => { s.fill.style.width = `${j < i ? 100 : j > i ? 0 : Math.min(100, (t / dur(j)) * 100)}%`; });
  const el = segs[i].seg, x = el.offsetLeft + Math.min(1, t / dur(i)) * el.offsetWidth;
  tick_.style.transform = `translateX(${(x - 1).toFixed(1)}px)`;
  timeline.setAttribute("aria-valuenow", Math.round(toGlobal(i, t)));
  timeline.setAttribute("aria-valuetext", `${PASSES[i].place}, ${hm}, ${left.replace(/\u00a0/g, " ").slice(0, -1)}`);
  clock.textContent = hm;
}

function setPass(i) {
  shown = index = i;
  const p = PASSES[i];
  PASSES.forEach((q, j) => {
    paint(q, q.thumb, j < i ? q.rows : 0);
    j === i ? q.button.setAttribute("aria-current", "true") : q.button.removeAttribute("aria-current");
  });
  $("left").replaceChildren(`${p.place}.`, document.createElement("br"), count);
  $("see").textContent = p.see;
  stage.setAttribute("aria-label", p.alt);
}

// Draw everything for position (i, t) without touching the audio.
function show(i, t) {
  if (i !== shown) setPass(i);
  pos = { i, t };
  const p = PASSES[i], rows = rowsAt(i, t);
  paint(p, stage, calm && mode === "short" ? p.rows : rows); paint(p, p.thumb, rows);
  updateTimeline();
}

function tick() {
  show(index, pending ? pending.t : sound.currentTime);
  if (!sound.paused) frame = requestAnimationFrame(tick);
}

// Move to time t in pass i. The source changes only when the pass differs from the one loaded.
function seek(i, t, resume) {
  t = Math.max(0, Math.min(dur(i), t));
  const src = srcFor(mode, i), token = ++seekToken;
  cancelAnimationFrame(frame);
  $("pause").hidden = false;
  $("pause").textContent = resume ? "Pause" : "Play";
  show(i, t);
  const play_ = () => sound.play().catch(() => { $("pause").textContent = "Play"; });
  if (sound.getAttribute("src") !== src) {
    pending = { t };
    sound.preload = "metadata";
    sound.src = src;
    sound.volume = 0.5;
    sound.addEventListener("loadedmetadata", () => {
      if (token !== seekToken) return;
      pending = null;
      if (t > 0) sound.currentTime = t;
    }, { once: true });
    sound.load();
    if (resume) play_();
  } else {
    pending = null;
    sound.currentTime = t;
    if (resume) play_(); else sound.pause();
  }
}

function next() {
  cancelAnimationFrame(frame);
  paint(PASSES[index], PASSES[index].thumb, PASSES[index].rows);
  if (index < PASSES.length - 1) return seek(index + 1, 0, true);
  sound.pause();
  shown = -1;
  $("pause").hidden = true;
  $("left").textContent = "This should have been live, for everyone.";
  $("see").textContent = "";
}

function play(m, i) {
  mode = m;
  document.body.classList.add("live");
  $("intro").hidden = $("short").hidden = $("full").hidden = true;
  $("now").hidden = $("scrub").hidden = $("restart").hidden = false;
  layoutTimeline();
  seek(i, 0, true);
}

const playing = () => !sound.paused && !sound.ended;
function grab(e, el) {
  el.setPointerCapture(e.pointerId);
  drag = { id: e.pointerId, was: playing() };
  sound.pause();
}
function release() {
  const d = drag; drag = null;
  seek(pos.i, pos.t, d.was);
}

// Timeline: pointer
function atX(x) {
  let k = segs.length - 1;
  for (let j = 0; j < segs.length; j++) if (x < segs[j].seg.getBoundingClientRect().right + 1.5) { k = j; break; }
  const r = segs[k].seg.getBoundingClientRect();
  return [k, Math.max(0, Math.min(1, (x - r.left) / r.width)) * dur(k)];
}
timeline.addEventListener("pointerdown", (e) => {
  if (!mode || e.button !== 0) return;
  grab(e, timeline);
  show(...atX(e.clientX));
});
timeline.addEventListener("pointermove", (e) => { if (drag && drag.id === e.pointerId) show(...atX(e.clientX)); });
const endTimeline = (e) => { if (drag && drag.id === e.pointerId) release(); };
timeline.addEventListener("pointerup", endTimeline);
timeline.addEventListener("pointercancel", endTimeline);

// Timeline: keyboard
timeline.addEventListener("keydown", (e) => {
  if (!mode) return;
  const step = mode === "short" ? 2 : 10, { i, t } = pos;
  let target;
  if (e.key === "ArrowLeft" || e.key === "ArrowDown") target = fromGlobal(Math.max(0, toGlobal(i, t) - step));
  else if (e.key === "ArrowRight" || e.key === "ArrowUp") target = fromGlobal(Math.min(total(), toGlobal(i, t) + step));
  else if (e.key === "PageDown") target = i < PASSES.length - 1 ? { i: i + 1, t: 0 } : { i, t: dur(i) };
  else if (e.key === "PageUp") target = t > 2 || i === 0 ? { i, t: 0 } : { i: i - 1, t: 0 };
  else if (e.key === "Home") target = { i: 0, t: 0 };
  else if (e.key === "End") target = { i: PASSES.length - 1, t: dur(PASSES.length - 1) };
  else return;
  e.preventDefault();
  seek(target.i, target.t, playing());
});

// Picture: vertical position is a row of the current pass.
function atY(e) {
  const r = stage.getBoundingClientRect(), p = PASSES[index];
  const rows = Math.max(0, Math.min(p.rows, ((e.clientY - r.top) / r.height) * 1557));
  return [index, mode === "short" ? (rows / p.rows) * SHORT : rows / 2];
}
let tap = null;
stage.addEventListener("pointerdown", (e) => {
  if (!mode || e.button !== 0) return;
  if (e.pointerType === "touch") { tap = { id: e.pointerId, x: e.clientX, y: e.clientY }; return; }
  grab(e, stage);
  show(...atY(e));
});
stage.addEventListener("pointermove", (e) => { if (drag && drag.id === e.pointerId) show(...atY(e)); });
stage.addEventListener("pointerup", (e) => {
  if (drag && drag.id === e.pointerId) return release();
  if (tap && tap.id === e.pointerId) {
    const moved = Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 10;
    tap = null;
    if (!moved) { const [i, t] = atY(e); seek(i, t, playing()); }
  }
});
stage.addEventListener("pointercancel", (e) => {
  tap = null;
  if (drag && drag.id === e.pointerId) release();
});

window.addEventListener("resize", () => { if (mode) updateTimeline(); });
sound.addEventListener("playing", () => { cancelAnimationFrame(frame); tick(); });
sound.addEventListener("ended", next);
sound.addEventListener("error", () => { if (mode) $("see").textContent = "The sound did not load. Check the connection, then choose a pass to try again."; });
$("short").addEventListener("click", () => play("short", 0));
$("full").addEventListener("click", () => play("full", 0));
$("pause").addEventListener("click", () => {
  if (sound.paused) { sound.play(); $("pause").textContent = "Pause"; } else { sound.pause(); $("pause").textContent = "Play"; }
});
$("restart").addEventListener("click", () => {
  sound.pause(); cancelAnimationFrame(frame); mode = null; index = 0; shown = -1; pending = null; seekToken++;
  document.body.classList.remove("live");
  $("intro").hidden = $("short").hidden = $("full").hidden = false;
  $("now").hidden = $("scrub").hidden = $("pause").hidden = $("restart").hidden = true;
  PASSES.forEach((p) => { paint(p, p.thumb, p.rows); p.button.removeAttribute("aria-current"); });
  paint(PASSES[0], stage, PASSES[0].rows);
});
