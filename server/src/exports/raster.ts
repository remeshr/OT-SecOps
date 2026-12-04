import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * SVG → PNG rasterisation for formats that cannot embed SVG reliably (Word).
 * Uses resvg compiled to WebAssembly: no native binaries, no system fonts, no network or file access
 * beyond the bundled Roboto fonts (the same ones the PDF renderer uses).
 */
const require = createRequire(import.meta.url);
const fontDir = path.join(path.dirname(require.resolve('pdfmake/package.json')), 'build/fonts/Roboto');

let ready: Promise<{ Resvg: any; fonts: Uint8Array[] }> | null = null;

function init() {
  if (!ready) {
    ready = (async () => {
      const mod = require('@resvg/resvg-wasm');
      await mod.initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
      const fonts = ['Roboto-Regular.ttf', 'Roboto-Medium.ttf'].map((f) => new Uint8Array(fs.readFileSync(path.join(fontDir, f))));
      return { Resvg: mod.Resvg, fonts };
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/** Read the intrinsic size of an SVG produced by chartSvg (width/height attributes on the root). */
export function svgSize(svg: string): { width: number; height: number } {
  const head = svg.slice(0, 300);
  const w = Number(/\bwidth="([\d.]+)"/.exec(head)?.[1] ?? 500);
  const h = Number(/\bheight="([\d.]+)"/.exec(head)?.[1] ?? 210);
  return { width: w, height: h };
}

/** Rasterise at `scale`× for crisp output when the image is shown at its intrinsic size. */
export async function svgToPng(svg: string, scale = 2): Promise<Buffer> {
  const { Resvg, fonts } = await init();
  const r = new Resvg(svg, {
    font: { fontBuffers: fonts, defaultFontFamily: 'Roboto', sansSerifFamily: 'Roboto', loadSystemFonts: false },
    fitTo: { mode: 'zoom', value: scale },
    background: '#FFFFFF',
  });
  const png = r.render().asPng();
  r.free?.();
  return Buffer.from(png);
}
