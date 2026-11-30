// Copies pdf.js's worker next to the app so the browser can load it from /pdf.worker.min.mjs.
import fs from 'node:fs';
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'public/pdf.worker.min.mjs');
