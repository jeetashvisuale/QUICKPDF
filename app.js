(() => {
  'use strict';

  const pdfLib = window.PDFLib;
  const pdfjsLib = window.pdfjsLib;
  const Tesseract = window.Tesseract;

  if (!pdfLib || !pdfjsLib || !Tesseract) {
    // Minimal fail-fast message if CDN scripts are blocked.
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent =
      'QuickPDF failed to load required libraries (pdf-lib / pdf.js / Tesseract.js). Check your internet connection or any content blockers, then refresh.';
    document.querySelector('main')?.prepend(note);
    return;
  }

  // Configure pdf.js worker from CDN.
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  const { PDFDocument, StandardFonts, rgb } = pdfLib;

  const byId = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing element: ${id}`);
    return el;
  };

  function setStatus(statusEl, message) {
    statusEl.textContent = message;
  }

  function clearDownloads(outputEl) {
    const urls = outputEl._objectUrls;
    if (urls) {
      for (const url of urls) URL.revokeObjectURL(url);
    }
    outputEl._objectUrls = new Set();
    outputEl.textContent = '';
  }

  function addDownloadLink(outputEl, blob, filename, labelText) {
    if (!outputEl._objectUrls) outputEl._objectUrls = new Set();

    const url = URL.createObjectURL(blob);
    outputEl._objectUrls.add(url);

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.textContent = labelText ?? `Download ${filename}`;
    outputEl.appendChild(a);
  }

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function mimeToExtension(mimeType) {
    switch (mimeType) {
      case 'image/png':
        return 'png';
      case 'image/jpeg':
        return 'jpg';
      case 'image/webp':
        return 'webp';
      default:
        return 'bin';
    }
  }

  function stripExtension(filename) {
    return filename.replace(/\.[^./\\]+$/, '');
  }

  function canvasToBlob(canvas, mimeType, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error('Failed to create image blob (unsupported format?).'));
            return;
          }
          resolve(blob);
        },
        mimeType,
        quality,
      );
    });
  }

  function isJpeg(file) {
    const name = file.name.toLowerCase();
    return file.type === 'image/jpeg' || name.endsWith('.jpg') || name.endsWith('.jpeg');
  }

  function isPng(file) {
    const name = file.name.toLowerCase();
    return file.type === 'image/png' || name.endsWith('.png');
  }

  async function loadImageFromFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function fileToPngBytes(file) {
    const img = await loadImageFromFile(file);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context not available.');
    ctx.drawImage(img, 0, 0);

    const blob = await canvasToBlob(canvas, 'image/png');
    return new Uint8Array(await blob.arrayBuffer());
  }

  function parsePageSpec(spec, maxPages) {
    const raw = (spec ?? '').trim();
    if (!raw) return [];

    const pages = new Set();
    const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);

    for (const part of parts) {
      if (part.includes('-')) {
        const [aRaw, bRaw] = part.split('-').map((x) => x.trim());
        const a = Number(aRaw);
        const b = Number(bRaw);
        if (!Number.isInteger(a) || !Number.isInteger(b)) {
          throw new Error(`Invalid page range: "${part}"`);
        }
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        if (start < 1 || end > maxPages) {
          throw new Error(`Page range out of bounds: "${part}" (1-${maxPages})`);
        }
        for (let p = start; p <= end; p++) pages.add(p);
      } else {
        const n = Number(part);
        if (!Number.isInteger(n)) throw new Error(`Invalid page number: "${part}"`);
        if (n < 1 || n > maxPages) {
          throw new Error(`Page out of bounds: ${n} (1-${maxPages})`);
        }
        pages.add(n);
      }
    }

    return Array.from(pages).sort((x, y) => x - y);
  }

  async function renderPdfPageToCanvas(pdf, pageNumber, scale) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context not available.');

    const renderTask = page.render({ canvasContext: ctx, viewport });
    await renderTask.promise;

    return canvas;
  }

  function withBusyButton(formEl, fn) {
    const btn = formEl.querySelector('button[type="submit"]');
    return async (...args) => {
      if (btn) btn.disabled = true;
      try {
        return await fn(...args);
      } finally {
        if (btn) btn.disabled = false;
      }
    };
  }

  // -------------------- PDF -> Images --------------------

  const pdfToImagesForm = byId('pdfToImagesForm');
  const pdfToImagesFile = byId('pdfToImagesFile');
  const pdfToImagesFormat = byId('pdfToImagesFormat');
  const pdfToImagesQuality = byId('pdfToImagesQuality');
  const pdfToImagesScale = byId('pdfToImagesScale');
  const pdfToImagesStatus = byId('pdfToImagesStatus');
  const pdfToImagesOutput = byId('pdfToImagesOutput');

  pdfToImagesForm.addEventListener(
    'submit',
    withBusyButton(pdfToImagesForm, async (e) => {
      e.preventDefault();
      clearDownloads(pdfToImagesOutput);

      const file = pdfToImagesFile.files?.[0];
      if (!file) return;

      const mimeType = pdfToImagesFormat.value;
      const ext = mimeToExtension(mimeType);
      const quality = clampNumber(pdfToImagesQuality.value, 0.1, 1, 0.92);
      const scale = clampNumber(pdfToImagesScale.value, 1, 4, 2);

      setStatus(pdfToImagesStatus, 'Loading PDF…');

      try {
        const bytes = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;

        const base = stripExtension(file.name);
        setStatus(pdfToImagesStatus, `Rendering ${pdf.numPages} page(s)…`);

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
          setStatus(pdfToImagesStatus, `Rendering page ${pageNum}/${pdf.numPages}…`);
          const canvas = await renderPdfPageToCanvas(pdf, pageNum, scale);

          const blob = await canvasToBlob(
            canvas,
            mimeType,
            mimeType === 'image/png' ? undefined : quality,
          );

          const filename = `${base}-page-${pageNum}.${ext}`;
          addDownloadLink(pdfToImagesOutput, blob, filename);
        }

        setStatus(pdfToImagesStatus, 'Done.');
      } catch (err) {
        setStatus(pdfToImagesStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // -------------------- Images -> PDF --------------------

  const imagesToPdfForm = byId('imagesToPdfForm');
  const imagesToPdfFiles = byId('imagesToPdfFiles');
  const imagesToPdfStatus = byId('imagesToPdfStatus');
  const imagesToPdfOutput = byId('imagesToPdfOutput');

  imagesToPdfForm.addEventListener(
    'submit',
    withBusyButton(imagesToPdfForm, async (e) => {
      e.preventDefault();
      clearDownloads(imagesToPdfOutput);

      const files = Array.from(imagesToPdfFiles.files ?? []);
      if (files.length === 0) return;

      setStatus(imagesToPdfStatus, `Loading ${files.length} image(s)…`);

      try {
        const pdfDoc = await PDFDocument.create();

        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          setStatus(imagesToPdfStatus, `Embedding image ${i + 1}/${files.length}…`);

          let embedded;
          if (isJpeg(file)) {
            embedded = await pdfDoc.embedJpg(await file.arrayBuffer());
          } else if (isPng(file)) {
            embedded = await pdfDoc.embedPng(await file.arrayBuffer());
          } else {
            const pngBytes = await fileToPngBytes(file);
            embedded = await pdfDoc.embedPng(pngBytes);
          }

          const page = pdfDoc.addPage([embedded.width, embedded.height]);
          page.drawImage(embedded, {
            x: 0,
            y: 0,
            width: embedded.width,
            height: embedded.height,
          });
        }

        setStatus(imagesToPdfStatus, 'Saving PDF…');
        const outBytes = await pdfDoc.save();
        const blob = new Blob([outBytes], { type: 'application/pdf' });

        addDownloadLink(imagesToPdfOutput, blob, 'quickpdf-images.pdf', 'Download PDF');
        setStatus(imagesToPdfStatus, 'Done.');
      } catch (err) {
        setStatus(imagesToPdfStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // -------------------- Remove Pages --------------------

  const removePagesForm = byId('removePagesForm');
  const removePagesFile = byId('removePagesFile');
  const removePagesRange = byId('removePagesRange');
  const removePagesStatus = byId('removePagesStatus');
  const removePagesOutput = byId('removePagesOutput');

  removePagesForm.addEventListener(
    'submit',
    withBusyButton(removePagesForm, async (e) => {
      e.preventDefault();
      clearDownloads(removePagesOutput);

      const file = removePagesFile.files?.[0];
      if (!file) return;

      setStatus(removePagesStatus, 'Loading PDF…');

      try {
        const bytes = await file.arrayBuffer();
        const src = await PDFDocument.load(bytes);
        const pageCount = src.getPageCount();

        const toRemove1Based = parsePageSpec(removePagesRange.value, pageCount);
        const toRemove = new Set(toRemove1Based.map((p) => p - 1));

        const keep = [];
        for (let i = 0; i < pageCount; i++) {
          if (!toRemove.has(i)) keep.push(i);
        }

        if (keep.length === pageCount) {
          throw new Error('No pages removed (check your page list).');
        }
        if (keep.length === 0) {
          throw new Error('This would remove all pages.');
        }

        const dst = await PDFDocument.create();
        const copied = await dst.copyPages(src, keep);
        for (const p of copied) dst.addPage(p);

        setStatus(removePagesStatus, 'Saving…');
        const outBytes = await dst.save();
        const blob = new Blob([outBytes], { type: 'application/pdf' });

        const base = stripExtension(file.name);
        addDownloadLink(removePagesOutput, blob, `${base}-removed.pdf`, 'Download PDF');
        setStatus(removePagesStatus, 'Done.');
      } catch (err) {
        setStatus(removePagesStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // -------------------- Merge PDFs --------------------

  const mergePdfsForm = byId('mergePdfsForm');
  const mergeBaseFile = byId('mergeBaseFile');
  const mergeAppendFile = byId('mergeAppendFile');
  const mergePdfsStatus = byId('mergePdfsStatus');
  const mergePdfsOutput = byId('mergePdfsOutput');

  mergePdfsForm.addEventListener(
    'submit',
    withBusyButton(mergePdfsForm, async (e) => {
      e.preventDefault();
      clearDownloads(mergePdfsOutput);

      const aFile = mergeBaseFile.files?.[0];
      const bFile = mergeAppendFile.files?.[0];
      if (!aFile || !bFile) return;

      setStatus(mergePdfsStatus, 'Loading PDFs…');

      try {
        const [aBytes, bBytes] = await Promise.all([aFile.arrayBuffer(), bFile.arrayBuffer()]);
        const a = await PDFDocument.load(aBytes);
        const b = await PDFDocument.load(bBytes);

        const out = await PDFDocument.create();

        const aPages = await out.copyPages(a, a.getPageIndices());
        for (const p of aPages) out.addPage(p);

        const bPages = await out.copyPages(b, b.getPageIndices());
        for (const p of bPages) out.addPage(p);

        setStatus(mergePdfsStatus, 'Saving…');
        const outBytes = await out.save();
        const blob = new Blob([outBytes], { type: 'application/pdf' });

        addDownloadLink(mergePdfsOutput, blob, 'quickpdf-merged.pdf', 'Download merged PDF');
        setStatus(mergePdfsStatus, 'Done.');
      } catch (err) {
        setStatus(mergePdfsStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // -------------------- Write / Overwrite Text --------------------

  const writePdfForm = byId('writePdfForm');
  const writePdfFile = byId('writePdfFile');
  const writePdfPage = byId('writePdfPage');
  const writePdfFontSize = byId('writePdfFontSize');
  const writePdfText = byId('writePdfText');
  const writePdfX = byId('writePdfX');
  const writePdfY = byId('writePdfY');
  const writePdfWhiteout = byId('writePdfWhiteout');
  const writePdfWhiteoutW = byId('writePdfWhiteoutW');
  const writePdfWhiteoutH = byId('writePdfWhiteoutH');
  const writePdfStatus = byId('writePdfStatus');
  const writePdfOutput = byId('writePdfOutput');

  writePdfForm.addEventListener(
    'submit',
    withBusyButton(writePdfForm, async (e) => {
      e.preventDefault();
      clearDownloads(writePdfOutput);

      const file = writePdfFile.files?.[0];
      if (!file) return;

      setStatus(writePdfStatus, 'Loading PDF…');

      try {
        const bytes = await file.arrayBuffer();
        const pdfDoc = await PDFDocument.load(bytes);
        const pageCount = pdfDoc.getPageCount();

        const pageNumber = clampNumber(writePdfPage.value, 1, pageCount, 1);
        const pageIndex = Math.floor(pageNumber) - 1;

        const text = String(writePdfText.value ?? '').trim();
        if (!text) throw new Error('Text is required.');

        const x = Number(writePdfX.value);
        const y = Number(writePdfY.value);
        const size = clampNumber(writePdfFontSize.value, 6, 96, 18);

        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          throw new Error('X and Y must be numbers.');
        }

        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
        const page = pdfDoc.getPage(pageIndex);

        if (writePdfWhiteout.checked) {
          const w = clampNumber(writePdfWhiteoutW.value, 0, 2000, 200);
          const h = clampNumber(writePdfWhiteoutH.value, 0, 2000, 28);
          // Approximate baseline coverage: shift the rectangle down slightly.
          page.drawRectangle({
            x,
            y: y - Math.round(size * 0.25),
            width: w,
            height: h,
            color: rgb(1, 1, 1),
            borderColor: rgb(1, 1, 1),
          });
        }

        page.drawText(text, {
          x,
          y,
          size,
          font,
          color: rgb(0, 0, 0),
        });

        setStatus(writePdfStatus, 'Saving…');
        const outBytes = await pdfDoc.save();
        const blob = new Blob([outBytes], { type: 'application/pdf' });

        const base = stripExtension(file.name);
        addDownloadLink(writePdfOutput, blob, `${base}-written.pdf`, 'Download PDF');
        setStatus(writePdfStatus, 'Done.');
      } catch (err) {
        setStatus(writePdfStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );

  // -------------------- OCR (PDF -> Text) --------------------

  const ocrPdfForm = byId('ocrPdfForm');
  const ocrPdfFile = byId('ocrPdfFile');
  const ocrLanguage = byId('ocrLanguage');
  const ocrPages = byId('ocrPages');
  const ocrScale = byId('ocrScale');
  const ocrStatus = byId('ocrStatus');
  const ocrText = byId('ocrText');
  const ocrOutput = byId('ocrOutput');

  ocrPdfForm.addEventListener(
    'submit',
    withBusyButton(ocrPdfForm, async (e) => {
      e.preventDefault();
      clearDownloads(ocrOutput);
      ocrText.value = '';

      const file = ocrPdfFile.files?.[0];
      if (!file) return;

      const scale = clampNumber(ocrScale.value, 1, 4, 2);
      const lang = ocrLanguage.value;

      setStatus(ocrStatus, 'Loading PDF…');

      try {
        const bytes = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;

        const selectedPages = ocrPages.value.trim()
          ? parsePageSpec(ocrPages.value, pdf.numPages)
          : [1];

        let allText = '';

        for (let i = 0; i < selectedPages.length; i++) {
          const pageNum = selectedPages[i];
          setStatus(ocrStatus, `Rendering page ${pageNum}/${pdf.numPages}…`);

          const canvas = await renderPdfPageToCanvas(pdf, pageNum, scale);

          setStatus(ocrStatus, `Running OCR (${i + 1}/${selectedPages.length})…`);

          const result = await Tesseract.recognize(canvas, lang, {
            logger: (m) => {
              if (m.status === 'recognizing text' && typeof m.progress === 'number') {
                const pct = Math.round(m.progress * 100);
                setStatus(ocrStatus, `Running OCR (${i + 1}/${selectedPages.length})… ${pct}%`);
              }
            },
          });

          const pageText = (result?.data?.text ?? '').trim();
          allText += `\n\n--- Page ${pageNum} ---\n\n${pageText}\n`;
          ocrText.value = allText.trimStart();
        }

        const txtBlob = new Blob([ocrText.value], { type: 'text/plain;charset=utf-8' });
        addDownloadLink(ocrOutput, txtBlob, 'quickpdf-ocr.txt', 'Download .txt');

        setStatus(ocrStatus, 'Done.');
      } catch (err) {
        setStatus(ocrStatus, err instanceof Error ? err.message : String(err));
      }
    }),
  );
})();
