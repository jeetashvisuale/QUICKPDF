# QuickPDF

A simple, privacy-friendly, in-browser (static) PDF toolbox inspired by iLovePDF.

QuickPDF runs **entirely in the browser** (no backend). This makes it perfect for **GitHub Pages** hosting and sharing.

## Features (current)

- PDF → Images (PNG / JPG / WebP)
- Images → PDF
- Remove pages from a PDF (by page numbers)
- Add pages by merging PDFs (append)
- Write / overwrite text on a PDF page (basic)
- OCR a PDF to text (English, via Tesseract.js)

## Run locally

Because this app uses web workers (pdf.js / Tesseract), you should open it via a local web server (not `file://`).

### Option A: Python (recommended)

```bash
python -m http.server 8000
```

Then open:

- http://localhost:8000/

### Option B: Node

```bash
npx serve
```

## Deploy on GitHub Pages

1. Create a GitHub repository (e.g. `QuickPDF`).
2. Add these files to the repo root:
   - `index.html`
   - `styles.css`
   - `app.js`
3. Push to `main`.
4. In GitHub: **Settings → Pages**
   - **Source**: `Deploy from a branch`
   - **Branch**: `main` / `(root)`
5. Your site will be available at:

`https://<your-username>.github.io/<repo-name>/`

## Notes / Limitations

- OCR is CPU-heavy and can be slow on large PDFs.
- Text placement uses PDF coordinates (origin is bottom-left). You may need to adjust `X`/`Y`.
- Some images (e.g., GIF/WebP) may be re-encoded to PNG before embedding into a PDF.

## Tech

- pdf-lib (PDF creation/editing)
- pdf.js (PDF rendering)
- Tesseract.js (OCR)
