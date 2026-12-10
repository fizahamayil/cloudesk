/*
 * The Activity Report PDF of one access session (2.2.1).
 *
 * Input: the session details, the events recorded on the owner's computer (pages, tabs, clicks, typed text, keys,
 * scrolling, pauses) and the screenshots taken during the session. Output: one PDF with a cover summary, the
 * websites visited, everything typed, the full timeline and all screenshots.
 */
const { PdfDoc, textWidth, wrap } = require("./pdf");

const C = { brand: "#4F46E5", brandDark: "#312E81", ink: "#111827", text: "#374151", muted: "#6B7280", line: "#E5E7EB", zebra: "#F9FAFB", head: "#EEF2FF", green: "#059669", red: "#DC2626", amber: "#B45309" };
const M = 40;                       // page margin
const MAX_TIMELINE = 2500;          // rows; a longer session is summarised

function fmt(tz) {
  const shift = ms => new Date(Number(ms) + tz * 60000);
  const pad = n => String(n).padStart(2, "0");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const sign = tz >= 0 ? "+" : "-", a = Math.abs(tz);
  const zone = `UTC${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  return {
    zone,
    time: ms => { if (!ms) return "-"; const d = shift(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; },
    date: ms => { if (!ms) return "-"; const d = shift(ms); return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`; },
    full: ms => { if (!ms) return "-"; const d = shift(ms); return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; }
  };
}
function duration(ms) {
  ms = Math.max(0, Number(ms) || 0);
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${r} s` : `${r} s`;
}
const host = u => { try { return new URL(u).host || u; } catch { return u || ""; } };
const pct = v => Math.round(Math.min(1, Math.max(0, Number(v) || 0)) * 100) + "%";
const BTN = { left: "Left click", right: "Right click", middle: "Middle click", 0: "Left click", 1: "Middle click", 2: "Right click" };

// One line of the timeline for each recorded event.
const tabName = e => (!e.title || e.title === "about:blank" ? (e.url && e.url !== "about:blank" ? "" : "New tab") : e.title) + (e.url && e.url !== "about:blank" ? (e.title && e.title !== "about:blank" ? " - " : "") + e.url : "");
function describe(e, meta) {
  const where = e.where ? ` - on "${e.where}"` : "";
  switch (e.k) {
    case "start": return ["Access started", `${meta.requesterName} started controlling ${meta.ownerName}'s ${meta.mode === "desktop" ? "computer (Desktop Access)" : "Chrome window (Chrome Access)"}`];
    case "page": return ["Page opened", `${e.title ? e.title + " - " : ""}${e.url || ""}`];
    case "tabopen": return ["Tab opened", tabName(e)];
    case "tabclose": return ["Tab closed", tabName(e)];
    case "tabswitch": return ["Switched tab", tabName(e)];
    case "nav": {
      const op = { back: "Went back", forward: "Went forward", reload: "Reloaded the page", go: "Typed in the address bar", newTab: "Opened a new tab", closeTab: "Closed a tab", switchTab: "Chose a tab" }[e.op] || "Navigation";
      return [op, e.q ? `"${e.q}"` : (e.where || "")];
    }
    case "click": return [e.dbl ? "Double-click" : (BTN[e.button] || "Click"), `at ${pct(e.x)} across, ${pct(e.y)} down${where}`];
    case "type": return ["Typed text", `"${e.text}"${e.enter ? "  + Enter" : ""}${where}`];
    case "paste": return ["Pasted / sent text", `"${e.text}"${where}`];
    case "key": return ["Pressed keys", `${e.combo}${where}`];
    case "scroll": return ["Scrolled", `${e.dir === "up" ? "up" : e.dir === "side" ? "sideways" : "down"}${e.n > 1 ? " (" + e.n + " steps)" : ""}${where}`];
    case "pause": return ["Owner took back control", "Remote input was paused by the owner"];
    case "resume": return ["Control given back", "Remote input allowed again"];
    case "shot": return ["Screenshot", `#${e.n}${e.reason ? " - " + e.reason : ""}`];
    case "end": return ["Access ended", e.reason || ""];
    default: return [String(e.k || "Event"), ""];
  }
}

function buildReportPdf({ meta, events = [], shots = [] }) {
  const tz = Number.isFinite(meta.tz) ? Math.max(-840, Math.min(840, meta.tz)) : 0;
  const T = fmt(tz);
  const isDesk = meta.mode === "desktop";
  const modeName = isDesk ? "Desktop Access" : "Chrome Access";
  const doc = new PdfDoc({ title: `CloudDesk Activity Report - ${meta.meetingName || meta.code}`, subject: `${modeName} session ${meta.id}` });
  const W = doc.W, H = doc.H, CW = W - 2 * M;
  let y = 0;

  const evs = events.slice().sort((a, b) => a.t - b.t);
  const count = k => evs.filter(e => e.k === k).length;
  const pages = new Map();                       // url -> { first, title }
  for (const e of evs) {
    if ((e.k === "page" || e.k === "tabopen" || e.k === "tabswitch") && e.url && !/^about:blank$/.test(e.url)) {
      const p = pages.get(e.url);
      if (!p) pages.set(e.url, { first: e.t, title: e.title || "", visits: e.k === "page" ? 1 : 0 });
      else { if (e.title) p.title = e.title; if (e.k === "page") p.visits++; }
    }
  }
  const typed = evs.filter(e => e.k === "type" || e.k === "paste");
  const clicks = count("click");
  const keys = count("key");
  const tabsOpened = count("tabopen");

  // ---------------------------------------------------------------- page furniture
  function contHeader() {
    doc.rect(0, 0, W, 6, { fill: C.brand });
    doc.text(M, 30, "CloudDesk  Activity Report", { size: 9, bold: true, color: C.brandDark });
    doc.text(W - M, 30, `${meta.meetingName || "Meeting"} (${meta.code})  -  ${modeName}`, { size: 8.5, color: C.muted, align: "right", maxW: 330 });
    doc.line(M, 40, W - M, 40, C.line);
    y = 62;
  }
  function newPage() { doc.addPage(); contHeader(); }
  function need(h) { if (y + h > H - 56) { newPage(); return true; } return false; }
  function section(title, sub) {
    need(sub ? 70 : 54);
    y += 8;
    doc.rect(M, y - 11, 4, 16, { fill: C.brand });
    doc.text(M + 12, y + 2, title, { size: 13.5, bold: true, color: C.ink });
    if (sub) { y += 16; doc.text(M + 12, y + 1, sub, { size: 8.8, color: C.muted, maxW: CW - 12 }); }
    y += 16;
  }
  // table: cols [{ title, w, bold, color }], rows [[cell, ...]]
  function table(cols, rows, { size = 8.6, emptyText = "Nothing recorded." } = {}) {
    const lh = size * 1.32, padX = 6, padY = 5;
    const drawHead = () => {
      doc.rect(M, y, CW, lh + padY * 2, { fill: C.head });
      let x = M;
      for (const c of cols) { doc.text(x + padX, y + padY + size, c.title, { size: size - 0.4, bold: true, color: C.brandDark }); x += c.w; }
      y += lh + padY * 2;
    };
    need(lh * 3 + padY * 4);
    drawHead();
    if (!rows.length) {
      doc.text(M + padX, y + padY + size, emptyText, { size, color: C.muted });
      y += lh + padY * 2 + 6;
      return;
    }
    rows.forEach((r, i) => {
      const cells = cols.map((c, j) => wrap(r[j] == null ? "" : String(r[j]), c.w - padX * 2, size, !!c.bold, 8));
      const h = Math.max(...cells.map(l => l.length)) * lh + padY * 2;
      if (need(h)) drawHead();
      if (i % 2 === 1) doc.rect(M, y, CW, h, { fill: C.zebra });
      let x = M;
      cols.forEach((c, j) => {
        cells[j].forEach((ln, k) => doc.text(x + padX, y + padY + size + k * lh, ln, { size, bold: !!c.bold, color: (typeof c.color === "function" ? c.color(r) : c.color) || C.text }));
        x += c.w;
      });
      doc.line(M, y + h, M + CW, y + h, C.line, 0.4);
      y += h;
    });
    y += 10;
  }

  // ---------------------------------------------------------------- cover
  doc.addPage();
  doc.rect(0, 0, W, 132, { fill: C.brandDark });
  doc.rect(0, 132, W, 4, { fill: C.brand });
  doc.rect(M, 30, 26, 26, { fill: "#FFFFFF", r: 7 });
  doc.text(M + 13, 48, "CD", { size: 10.5, bold: true, color: C.brandDark, align: "center" });
  doc.text(M + 36, 47, "CloudDesk", { size: 12, bold: true, color: "#FFFFFF" });
  doc.text(W - M, 47, "CONFIDENTIAL", { size: 8.5, bold: true, color: "#C7D2FE", align: "right" });
  doc.text(M, 88, "Activity Report", { size: 26, bold: true, color: "#FFFFFF" });
  doc.text(M, 112, `${modeName} session  -  ${meta.meetingName || "Meeting"} (${meta.code})`, { size: 11, color: "#E0E7FF", maxW: CW });
  y = 160;

  // session details
  const startedAt = meta.startedAt || (evs[0] && evs[0].t) || meta.endedAt;
  const endedAt = meta.endedAt || (evs.length ? evs[evs.length - 1].t : startedAt);
  const endedBy = { owner: `${meta.ownerName} (owner)`, requester: `${meta.requesterName} (in control)`, server: "CloudDesk (automatic)" }[meta.endedBy] || "-";
  const details = [
    ["Meeting", `${meta.meetingName || "Meeting"}  (code ${meta.code})`],
    ["Access type", isDesk ? "Desktop Access - whole screen, mouse and keyboard" : "Chrome Access - tabs of one Chrome window"],
    [isDesk ? "Computer of (owner)" : "Chrome of (owner)", `${meta.ownerName}${meta.ownerEmail ? "  <" + meta.ownerEmail + ">" : ""}`],
    ["Controlled by", `${meta.requesterName}${meta.requesterEmail ? "  <" + meta.requesterEmail + ">" : ""}`],
    ["Access started", T.full(startedAt)],
    ["Access ended", T.full(endedAt)],
    ["Duration", duration(endedAt - startedAt)],
    ["Ended by", `${endedBy}${meta.endReason ? "  -  " + meta.endReason : ""}`],
    ["Times shown in", T.zone + " (time zone of the owner's computer)"],
    ["Report ID", String(meta.id)]
  ];
  const boxTop = y, rowH = 19;
  const lines = details.map(([, v]) => wrap(v, CW - 150, 9.2, false, 2));
  const boxH = lines.reduce((s, l) => s + Math.max(rowH, l.length * 12 + 7), 0) + 12;
  doc.rect(M, boxTop, CW, boxH, { fill: "#FFFFFF", stroke: C.line, r: 8 });
  y = boxTop + 6;
  details.forEach(([k], i) => {
    const h = Math.max(rowH, lines[i].length * 12 + 7);
    doc.text(M + 14, y + 13, k, { size: 8.8, bold: true, color: C.muted });
    lines[i].forEach((ln, j) => doc.text(M + 150, y + 13 + j * 12, ln, { size: 9.2, color: C.ink, bold: i === 0 }));
    if (i < details.length - 1) doc.line(M + 14, y + h, M + CW - 14, y + h, "#F3F4F6", 0.5);
    y += h;
  });
  y = boxTop + boxH + 18;

  // summary tiles
  const tiles = isDesk
    ? [["Clicks", clicks], ["Text entries", typed.length], ["Key shortcuts", keys], ["Scrolls", count("scroll")], ["Screenshots", shots.length]]
    : [["Pages visited", pages.size], ["Tabs opened", tabsOpened], ["Clicks", clicks], ["Text entries", typed.length], ["Screenshots", shots.length]];
  const gap = 8, tw = (CW - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, n], i) => {
    const x = M + i * (tw + gap);
    doc.rect(x, y, tw, 58, { fill: C.head, r: 8 });
    doc.text(x + tw / 2, y + 30, String(n), { size: 20, bold: true, color: C.brand, align: "center" });
    doc.text(x + tw / 2, y + 46, label, { size: 8.3, color: C.text, align: "center" });
  });
  y += 76;

  // short summary sentence
  const summary = isDesk
    ? `${meta.requesterName} controlled ${meta.ownerName}'s computer for ${duration(endedAt - startedAt)}: ${clicks} click${clicks === 1 ? "" : "s"}, ${typed.length} text entr${typed.length === 1 ? "y" : "ies"} and ${keys} key shortcut${keys === 1 ? "" : "s"}. Every screen they looked at is in the screenshots at the end of this report.`
    : `${meta.requesterName} controlled ${meta.ownerName}'s Chrome window for ${duration(endedAt - startedAt)}: ${pages.size} page${pages.size === 1 ? "" : "s"} visited, ${tabsOpened} new tab${tabsOpened === 1 ? "" : "s"}, ${clicks} click${clicks === 1 ? "" : "s"} and ${typed.length} text entr${typed.length === 1 ? "y" : "ies"}. The screens they opened are in the screenshots at the end of this report.`;
  for (const ln of wrap(summary, CW, 9.6)) { doc.text(M, y, ln, { size: 9.6, color: C.text }); y += 13.5; }
  y += 6;
  const note = isDesk
    ? "Recorded on the owner's computer: every click, key, shortcut, typed or sent text and scroll that reached it, plus screenshots of the whole screen."
    : "Recorded on the owner's computer: every page, tab, click, key, typed or pasted text and scroll that reached the shared Chrome window, plus screenshots.";
  for (const ln of wrap(note, CW, 8.4)) { doc.text(M, y, ln, { size: 8.4, color: C.muted }); y += 11.5; }
  y += 8;

  // ---------------------------------------------------------------- websites (Chrome Access)
  if (!isDesk) {
    section("Websites and pages visited", "Every address opened in the shared Chrome window, in order.");
    const rows = [...pages.entries()].sort((a, b) => a[1].first - b[1].first).map(([url, p], i) => [String(i + 1), T.time(p.first), p.title || host(url), url]);
    table([{ title: "#", w: 24 }, { title: "First opened", w: 62 }, { title: "Page title", w: 170, bold: true, color: C.ink }, { title: "Address", w: CW - 256 }], rows, { emptyText: "No web page was opened during this session." });
  }

  // ---------------------------------------------------------------- typed text
  section("Everything typed", isDesk ? "Text typed on the keyboard or sent with \"Send text\", grouped into words and lines." : "Text typed or pasted into the shared Chrome window, with the page it was typed on.");
  table(isDesk
    ? [{ title: "Time", w: 58 }, { title: "How", w: 70 }, { title: "Text", w: CW - 128, bold: true, color: C.ink }]
    : [{ title: "Time", w: 54 }, { title: "How", w: 74 }, { title: "Text", w: 222, bold: true, color: C.ink }, { title: "On page", w: CW - 350 }],
    typed.map(e => isDesk
      ? [T.time(e.t), e.k === "paste" ? "Sent / pasted" : e.enter ? "Typed + Enter" : "Typed", e.text]
      : [T.time(e.t), e.k === "paste" ? "Pasted" : e.enter ? "Typed + Enter" : "Typed", e.text, e.where || ""]),
    { emptyText: "Nothing was typed during this session." });

  // ---------------------------------------------------------------- timeline
  const tl = evs;
  section("Full activity timeline", `Everything in the order it happened (${tl.length} event${tl.length === 1 ? "" : "s"}).`);
  const shown = tl.length > MAX_TIMELINE ? tl.slice(0, MAX_TIMELINE) : tl;
  const actColor = r => /ended|took back/i.test(r[1]) ? C.red : /started|given back/i.test(r[1]) ? C.green : /Typed|Pasted/.test(r[1]) ? C.brandDark : C.ink;
  table([{ title: "Time", w: 58 }, { title: "Action", w: 118, bold: true, color: actColor }, { title: "Details", w: CW - 176 }],
    shown.map(e => { const [a, d] = describe(e, meta); return [T.time(e.t), a, d]; }),
    { emptyText: "No activity was recorded." });
  if (tl.length > shown.length) { need(20); doc.text(M, y, `... and ${tl.length - shown.length} more events (the timeline is limited to ${MAX_TIMELINE} rows).`, { size: 8.6, color: C.muted }); y += 18; }

  // ---------------------------------------------------------------- screenshots
  if (shots.length) {
    newPage();
    section("Screens opened (screenshots)", `${shots.length} screenshot${shots.length === 1 ? "" : "s"} of the shared ${isDesk ? "screen" : "Chrome tab"}, taken when pages changed, after clicks and keys, and regularly during the session.`);
    let n = 0;
    for (const s of shots) {
      const img = doc.addJpeg(s.buf);
      if (!img) continue;
      n++;
      const maxH = 288;
      let w = CW, h = w * img.h / img.w;
      if (h > maxH) { h = maxH; w = h * img.w / img.h; }
      need(h + 44);
      const x = M + (CW - w) / 2;
      doc.rect(M, y, CW, 22, { fill: C.head, r: 5 });
      doc.text(M + 8, y + 15, `#${s.n || n}   ${T.time(s.t)}`, { size: 9, bold: true, color: C.brandDark });
      doc.text(M + 92, y + 15, [s.reason, s.where].filter(Boolean).join("  -  "), { size: 8.6, color: C.text, maxW: CW - 100 });
      y += 28;
      doc.image(img, x, y, w, h);
      doc.rect(x, y, w, h, { stroke: C.line, lw: 0.8 });
      y += h + 18;
    }
  }

  // ---------------------------------------------------------------- footers
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    doc.page = p;
    doc.line(M, H - 38, W - M, H - 38, C.line, 0.5);
    doc.text(M, H - 24, "Created automatically by CloudDesk for both participants of this session. Keep it private.", { size: 7.6, color: C.muted, maxW: CW - 80 });
    doc.text(W - M, H - 24, `Page ${i + 1} of ${total}`, { size: 7.6, bold: true, color: C.muted, align: "right" });
  });
  return { buffer: doc.toBuffer(), pages: total, counts: { pages: pages.size, tabs: tabsOpened, clicks, typed: typed.length, keys, screenshots: shots.length, events: evs.length } };
}

module.exports = { buildReportPdf, textWidth };
