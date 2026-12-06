'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';

export default function ChristmasOffer() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} className="christmas-poster" aria-label="Christmas offer">
      <Image src="/images/christmas-offer.webp" width={1254} height={1254} preload
        sizes="(max-width: 460px) 75vw, 340px"
        alt="Christmas at Ozkafe. Get 10% off all menu items, automatically applied in your cart." />
      <form method="dialog"><button aria-label="Close Christmas offer" autoFocus>×</button></form>
    </dialog>
  );
}
