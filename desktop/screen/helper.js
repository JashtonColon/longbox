/* A hidden, sandboxed page that draws PDF pages (pdf.js) and shrinks pictures for covers: whatever is
   inside a downloaded file is only ever opened here, away from the rest of the app. */
window.requestAnimationFrame = f => setTimeout(() => f(performance.now()), 0);        // hidden pages get no frames
import * as pdfjs from '/pdfjs/build/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.mjs';

const jpeg = async (cv, q) => new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer());
async function shrink({ bytes, width }) {
  let b; try { b = await createImageBitmap(new Blob([bytes])); } catch { return null; }
  const w = Math.min(width, b.width), h = Math.max(1, Math.round(b.height * w / b.width));
  if (w < b.width) { const s = await createImageBitmap(b, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); b.close(); b = s; }
  const cv = new OffscreenCanvas(w, h), x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(b, 0, 0); b.close();
  return jpeg(cv, .85);
}
const docs = new Map();
function pdf({ key, size }) {
  let d = docs.get(key); docs.delete(key);
  if (!d) {
    const CH = 1 << 20, range = new pdfjs.PDFDataRangeTransport(size, null);
    range.requestDataRange = async (a, b) => range.onDataRange(a, await Main.read(key, a, b));
    const task = pdfjs.getDocument({ range, rangeChunkSize: CH, disableAutoFetch: true, disableStream: true, isEvalSupported: false, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/' });
    d = task.promise; d.task = task; d.catch(() => docs.delete(key));
  }
  docs.set(key, d); while (docs.size > 3) { const [k, o] = docs.entries().next().value; docs.delete(k); o.task.destroy(); }
  return d;
}
async function pdfPage(a) {
  const p = await (await pdf(a)).getPage(a.n + 1), one = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: Math.min(a.width / one.width, a.width * 4 / one.height) });
  const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(v.width)); cv.height = Math.max(1, Math.round(v.height));
  await p.render({ canvas: cv, viewport: v, background: '#fff' }).promise; p.cleanup();
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .9)); cv.width = cv.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}
const OPS = { shrink, pdfPage, pdfPages: async a => (await pdf(a)).numPages };
Main.jobs(async (id, op, arg) => { try { Main.done(id, true, await OPS[op](arg)); } catch (e) { Main.done(id, false, String(e && e.message || e)); } });
