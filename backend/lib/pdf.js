/*
 * A small PDF writer without dependencies (2.2.1, activity reports).
 *
 * Pages are A4 (595 x 842 pt). The drawing calls use a TOP-LEFT origin (y grows downwards), like a web page; the
 * writer converts to PDF coordinates. Text uses the PDF standard fonts Helvetica / Helvetica-Bold (WinAnsi), so no
 * font file is embedded; characters outside Windows-1252 are written as "?". Pictures are JPEG files embedded as they
 * are (DCTDecode), so screenshots keep their quality and the file stays small.
 */
const PAGE_W = 595.28, PAGE_H = 841.89;

// Advance widths (1/1000 em) of Windows-1252 characters 32..255 (Helvetica metrics).
const W_R = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,537,333,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,549,611,556,556,556,556,500,556,500];
const W_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,0,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,552,400,549,333,333,333,576,556,333,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,549,611,611,611,611,611,556,611,556];

// Unicode -> Windows-1252 byte (the 0x80..0x9F range differs from Latin-1).
const CP1252 = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
function toBytes(str) {
  const out = [];
  for (const ch of String(str)) {
    const c = ch.codePointAt(0);
    if (c === 9) { out.push(32, 32); continue; }
    if (c < 32) continue;
    if (c < 128 || (c >= 0xA0 && c <= 0xFF)) out.push(c);
    else if (CP1252[c]) out.push(CP1252[c]);
    else out.push(63);                                    // "?"
  }
  return out;
}
function textWidth(str, size, bold) {
  const w = bold ? W_B : W_R;
  let sum = 0;
  for (const b of toBytes(str)) sum += w[b - 32] || 556;
  return sum * size / 1000;
}
// Breaks text into lines that fit `maxW`; very long words (addresses) are broken by characters.
function wrap(text, maxW, size, bold, maxLines = 0) {
  const lines = [];
  for (const para of String(text == null ? "" : text).replace(/\r/g, "").split("\n")) {
    let line = "";
    const words = para.split(/(\s+)/).filter(s => s.length);
    for (let word of words) {
      const test = line + word;
      if (textWidth(test, size, bold) <= maxW) { line = test; continue; }
      if (line.trim()) { lines.push(line.replace(/\s+$/, "")); line = ""; }
      if (/^\s+$/.test(word)) continue;
      while (textWidth(word, size, bold) > maxW) {   // a single word wider than the line
        let n = word.length;
        while (n > 1 && textWidth(word.slice(0, n), size, bold) > maxW) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      line = word;
    }
    lines.push(line.replace(/\s+$/, ""));
  }
  if (maxLines && lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    let last = cut[maxLines - 1];
    while (last && textWidth(last + "...", size, bold) > maxW) last = last.slice(0, -1);
    cut[maxLines - 1] = last + "...";
    return cut;
  }
  return lines;
}

function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), comps: buf[i + 9] };
    }
    i += 2 + len;
  }
  return null;
}

const rgb = hex => {
  const h = String(hex || "#000").replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map(c => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => (v / 255).toFixed(3)).join(" ");
};
const f = n => (Math.round(n * 100) / 100).toString();
const hex = bytes => Buffer.from(bytes).toString("hex");

class PdfDoc {
  constructor(info = {}) { this.pages = []; this.images = []; this.info = info; this.page = null; }
  get W() { return PAGE_W; }
  get H() { return PAGE_H; }
  addPage() { this.page = { ops: [] }; this.pages.push(this.page); return this.page; }
  op(s) { this.page.ops.push(s); }
  rect(x, y, w, h, { fill, stroke, lw = 0.6, r = 0 } = {}) {
    const Y = PAGE_H - y - h;
    let path;
    if (r > 0) {
      const k = 0.5523 * r, x2 = x + w, y2 = Y + h;
      path = `${f(x + r)} ${f(Y)} m ${f(x2 - r)} ${f(Y)} l ${f(x2 - r + k)} ${f(Y)} ${f(x2)} ${f(Y + r - k)} ${f(x2)} ${f(Y + r)} c ` +
        `${f(x2)} ${f(y2 - r)} l ${f(x2)} ${f(y2 - r + k)} ${f(x2 - r + k)} ${f(y2)} ${f(x2 - r)} ${f(y2)} c ` +
        `${f(x + r)} ${f(y2)} l ${f(x + r - k)} ${f(y2)} ${f(x)} ${f(y2 - r + k)} ${f(x)} ${f(y2 - r)} c ` +
        `${f(x)} ${f(Y + r)} l ${f(x)} ${f(Y + r - k)} ${f(x + r - k)} ${f(Y)} ${f(x + r)} ${f(Y)} c h`;
    } else path = `${f(x)} ${f(Y)} ${f(w)} ${f(h)} re`;
    let s = "q ";
    if (fill) s += `${rgb(fill)} rg `;
    if (stroke) s += `${rgb(stroke)} RG ${f(lw)} w `;
    s += path + (fill && stroke ? " B" : fill ? " f" : " S") + " Q";
    this.op(s);
  }
  line(x1, y1, x2, y2, color = "#E5E7EB", lw = 0.6) {
    this.op(`q ${rgb(color)} RG ${f(lw)} w ${f(x1)} ${f(PAGE_H - y1)} m ${f(x2)} ${f(PAGE_H - y2)} l S Q`);
  }
  // y is the BASELINE position from the top
  text(x, y, str, { size = 10, bold = false, color = "#111827", align = "left", maxW = 0 } = {}) {
    let s = String(str == null ? "" : str);
    if (maxW) { while (s.length > 1 && textWidth(s, size, bold) > maxW) s = s.slice(0, -2) + "…"; }
    const w = textWidth(s, size, bold);
    const X = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
    this.op(`BT /${bold ? "F2" : "F1"} ${f(size)} Tf ${rgb(color)} rg ${f(X)} ${f(PAGE_H - y)} Td <${hex(toBytes(s))}> Tj ET`);
    return w;
  }
  addJpeg(buf) {
    const sz = jpegSize(buf);
    if (!sz || !sz.w || !sz.h) return null;
    const img = { id: this.images.length + 1, buf, w: sz.w, h: sz.h, gray: sz.comps === 1, cmyk: sz.comps === 4 };
    this.images.push(img);
    return img;
  }
  image(img, x, y, w, h) {
    this.op(`q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(PAGE_H - y - h)} cm /Im${img.id} Do Q`);
  }
  toBuffer() {
    const objs = [];                                    // index = object number - 1
    const add = body => { objs.push(body); return objs.length; };
    const catalog = add(null), pagesObj = add(null);
    const font1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const font2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const imgObj = new Map();
    for (const im of this.images) {
      const cs = im.gray ? "/DeviceGray" : im.cmyk ? "/DeviceCMYK" : "/DeviceRGB";
      imgObj.set(im.id, add({ head: `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${im.cmyk ? " /Decode [1 0 1 0 1 0 1 0]" : ""} /Length ${im.buf.length} >>`, data: im.buf }));
    }
    const xobj = this.images.length ? `/XObject << ${this.images.map(im => `/Im${im.id} ${imgObj.get(im.id)} 0 R`).join(" ")} >>` : "";
    const pageIds = [];
    for (const p of this.pages) {
      const content = Buffer.from(p.ops.join("\n"), "latin1");
      const c = add({ head: `<< /Length ${content.length} >>`, data: content });
      pageIds.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> ${xobj} >> /Contents ${c} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${pageIds.map(i => i + " 0 R").join(" ")}] /Count ${pageIds.length} >>`;
    const pdfStr = s => "<" + hex([0xFE, 0xFF, ...Buffer.from(String(s), "utf16le").swap16()]) + ">";
    const d = new Date(), pad = n => String(n).padStart(2, "0");
    const when = `D:${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
    const info = add(`<< /Title ${pdfStr(this.info.title || "CloudDesk Activity Report")} /Author ${pdfStr(this.info.author || "CloudDesk")} /Subject ${pdfStr(this.info.subject || "")} /Creator (CloudDesk) /Producer (CloudDesk) /CreationDate (${when}) >>`);

    const chunks = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
    let pos = chunks[0].length;
    const offsets = [];
    objs.forEach((o, i) => {
      offsets.push(pos);
      let b;
      if (typeof o === "string") b = Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, "latin1");
      else b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${o.head}\nstream\n`, "latin1"), o.data, Buffer.from("\nendstream\nendobj\n", "latin1")]);
      chunks.push(b); pos += b.length;
    });
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n")].join("");
    chunks.push(Buffer.from(xref + `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`, "latin1"));
    return Buffer.concat(chunks);
  }
}

module.exports = { PdfDoc, textWidth, wrap, jpegSize, PAGE_W, PAGE_H };
