// Minimal dependency-free PDF generator used by tests and the e2e script.
// Usage: node scripts/make-pdf.mjs out.pdf [pages]

/** @param {number} pages */
export function makePdf(pages = 3, title = "Time-Locked Sample") {
  const objects = [];
  const pageIds = [];
  const fontId = 3;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>";
  let next = 4;
  for (let i = 1; i <= pages; i++) {
    const pageId = next++;
    const contentId = next++;
    pageIds.push(pageId);
    const lines = [
      `BT /F1 36 Tf 72 700 Td (${title}) Tj ET`,
      `BT /F1 96 Tf 230 420 Td (${i}) Tj ET`,
      `BT /F1 18 Tf 72 120 Td (Page ${i} of ${pages} - confidential sample content) Tj ET`,
      `0.2 0.3 0.8 RG 6 w 50 50 512 692 re S`,
    ].join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(lines)} >>\nstream\n${lines}\nendstream`;
  }
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages} >>`;

  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(out, "latin1");
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

if (process.argv[1] && process.argv[1].endsWith("make-pdf.mjs") && process.argv[2]) {
  const { writeFileSync } = await import("node:fs");
  writeFileSync(process.argv[2], makePdf(Number(process.argv[3] ?? 3)));
  console.log(`Wrote ${process.argv[2]}`);
}
