import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(currentDir, "..");
const repoRoot = resolve(webRoot, "..");

const candidateNodeModules = [
  resolve(webRoot, "node_modules/@excalidraw/excalidraw/dist"),
  resolve(repoRoot, "node_modules/@excalidraw/excalidraw/dist"),
];

const publicDir = resolve(webRoot, "public");
mkdirSync(publicDir, { recursive: true });

for (const distDir of candidateNodeModules) {
  const prodFontsDir = resolve(distDir, "prod/fonts");
  if (existsSync(prodFontsDir)) {
    const targetFontsDir = resolve(publicDir, "fonts");
    mkdirSync(targetFontsDir, { recursive: true });
    cpSync(prodFontsDir, targetFontsDir, { recursive: true });
    console.log(`[web] Copied self-hosted Excalidraw fonts from ${prodFontsDir}`);
    break;
  }

  const legacyAssetsDir = resolve(distDir, "excalidraw-assets");
  if (existsSync(legacyAssetsDir)) {
    const targetAssetsDir = resolve(publicDir, "excalidraw-assets");
    mkdirSync(targetAssetsDir, { recursive: true });
    cpSync(legacyAssetsDir, targetAssetsDir, { recursive: true });
    console.log(`[web] Copied self-hosted Excalidraw assets from ${legacyAssetsDir}`);
    break;
  }
}

// Copy self-hosted PDF.js worker, CMaps, and standard fonts (CSP-safe, loaded lazily on PDF import only)
const candidatePdfjsRoots = [
  resolve(webRoot, "node_modules/pdfjs-dist"),
  resolve(repoRoot, "node_modules/pdfjs-dist"),
];

for (const pdfjsRoot of candidatePdfjsRoots) {
  const workerSrc = resolve(pdfjsRoot, "build/pdf.worker.min.mjs");
  if (existsSync(workerSrc)) {
    const targetPdfjsDir = resolve(publicDir, "pdfjs");
    mkdirSync(targetPdfjsDir, { recursive: true });
    cpSync(workerSrc, resolve(targetPdfjsDir, "pdf.worker.min.mjs"));

    const cmapsSrc = resolve(pdfjsRoot, "cmaps");
    if (existsSync(cmapsSrc)) {
      cpSync(cmapsSrc, resolve(targetPdfjsDir, "cmaps"), { recursive: true });
    }

    const fontsSrc = resolve(pdfjsRoot, "standard_fonts");
    if (existsSync(fontsSrc)) {
      cpSync(fontsSrc, resolve(targetPdfjsDir, "standard_fonts"), { recursive: true });
    }

    console.log(`[web] Copied self-hosted PDF.js worker & fonts from ${pdfjsRoot}`);
    break;
  }
}
