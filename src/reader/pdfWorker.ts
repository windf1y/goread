// Load runtime polyfills before PDF.js worker initializes on older WebViews (Chromium 70-74).
import '../lib/polyfills';
import 'pdfjs-dist/legacy/build/pdf.worker.min.js';
