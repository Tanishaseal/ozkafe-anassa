'use client';

import Image from 'next/image';
import { useState } from 'react';

const qr = '/images/ozkafe-menu-qr.png';

export default function MenuQR() {
  const [ready, setReady] = useState(false);
  return (
    <section className="admin-card menu-qr">
      <Image className="menu-qr-art" src={qr} alt="OZKAFE main menu QR code" width={1476} height={1476}
        unoptimized loading="eager" onLoad={() => setReady(true)} />
      <div className="menu-qr-tools">
        <h3>Main menu QR</h3>
        <p>This code opens the main menu. Menu changes don’t require a new print.</p>
        <a className="admin-alert-action-btn" href={qr} download="OZKAFE-Menu-QR.png">Download QR image</a>
        <button type="button" className="admin-btn-primary" disabled={!ready} onClick={() => window.print()}>Print QR code</button>
      </div>
    </section>
  );
}
