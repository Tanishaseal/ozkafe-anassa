'use client';

import Image from 'next/image';
import { useState } from 'react';

const poster = '/images/ozkafe-menu-poster.png';
const qr = '/images/ozkafe-menu-qr.png';

export default function MenuPoster() {
  const [ready, setReady] = useState(false);
  return (
    <section className="admin-card menu-poster">
      <Image className="menu-poster-art" src={poster} alt="No Scan, No Food! Scan to view the OZKAFE menu and order"
        width={2480} height={3508} unoptimized loading="eager" onLoad={() => setReady(true)} />
      <div className="menu-poster-tools">
        <h3>Main menu QR</h3>
        <p>Scan to open the customer menu.</p>
        <Image src={qr} width={164} height={164} unoptimized alt="OZKAFE main menu QR code" />
        <a className="admin-alert-action-btn" href={qr} download="OZKAFE-Menu-QR.png">Download QR image</a>
        <a className="admin-alert-action-btn" href={poster} download="OZKAFE-Menu-Poster.png">Download poster</a>
        <button type="button" className="admin-btn-primary" disabled={!ready} onClick={() => window.print()}>Print poster</button>
      </div>
    </section>
  );
}
