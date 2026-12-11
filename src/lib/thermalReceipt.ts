export const receiptFooter = 'Thank You For Visiting OZKAFE ANASSA!';

const rawbtPackage = 'ru.a402d.rawbtprinter';
const rawbtStore = 'https://play.google.com/store/apps/details?id=' + rawbtPackage;

// Posiflow Wireless: use a 72 mm printable area on the 80 mm roll profile (8 dots/mm).
const dots = 576;
export function thermalReceiptIntent(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context || canvas.width !== dots || !canvas.height) throw new Error('Invalid receipt image');
  const chunks = ['\x1b@'];
  const stride = dots / 8;
  for (let top = 0; top < canvas.height; top += 128) {
    const rows = Math.min(128, canvas.height - top);
    const pixels = context.getImageData(0, top, dots, rows).data;
    const bytes = new Uint8Array(stride * rows);
    for (let pixel = 0; pixel < dots * rows; pixel++) {
      const offset = pixel * 4;
      const gray = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114;
      if (gray < 174) bytes[pixel >> 3] |= 128 >> (pixel % 8);
    }
    chunks.push('\x1dv0\x00', String.fromCharCode(stride, 0, rows, 0), String.fromCharCode(...bytes));
  }
  // Print the entire footer using the printer's own font after the receipt image.
  chunks.push('\x1ba\x01', '\x1bE\x01', receiptFooter, '\n', '\x1bE\x00', '\x1ba\x00');
  // Advance past the tear bar after the footer (ESC J, 144 feed units).
  chunks.push('\x1bJ\x90');
  const data = btoa(chunks.join(''));
  if (data.length > 650000) throw new Error('Receipt exceeds the Android handoff size');
  return 'intent:base64,' + data + '#Intent;scheme=rawbt;package=' + rawbtPackage +
    ';S.browser_fallback_url=' + encodeURIComponent(rawbtStore) + ';end;';
}

export async function receiptPrinterIntent(element: HTMLElement) {
  const [{ default: render }] = await Promise.all([
    import('html2canvas'),
    ...Array.from(element.querySelectorAll('img'), img => img.decode()),
  ]);
  const width = parseFloat(getComputedStyle(element).width);
  const image = await render(element, {
    scale: dots / width,
    backgroundColor: '#fff',
    logging: false,
    // Skip the board, order history and modal controls when cloning the page.
    ignoreElements: node => document.body.contains(node) && !node.contains(element) && !element.contains(node),
    onclone(doc, receipt) {
      // A scrolled modal would clip the raster. Capture the receipt at its preview width.
      doc.body.append(receipt);
      receipt.querySelector('[data-receipt-footer-text]')?.remove();
      receipt.style.cssText += ';position:absolute;top:0;left:0;margin:0;width:' + width + 'px';
    },
  });
  // html2canvas rounds fractional CSS widths down. Normalize to whole printer bytes.
  const canvas = document.createElement('canvas');
  canvas.width = dots;
  canvas.height = image.height;
  canvas.getContext('2d')!.drawImage(image, 0, 0, dots, image.height);
  return thermalReceiptIntent(canvas);
}
