'use client';

import { useEffect, useRef, useState } from 'react';

export default function MenuScanner() {
  const video = useRef<HTMLVideoElement>(null);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!scanning) return;
    const preview = video.current!;
    let camera: MediaStream | undefined;
    let stopped = false;
    let timer: number;
    function stop() {
      stopped = true;
      window.clearTimeout(timer);
      camera?.getTracks().forEach(track => track.stop());
      preview.srcObject = null;
    }
    function cancel() {
      stop();
      setScanning(false);
    }
    function onVisibility() {
      if (document.hidden) cancel();
    }
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera unavailable');
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 960 } },
        });
        if (stopped) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        camera = stream;
        preview.srcObject = stream;
        const [{ default: decode }] = await Promise.all([import('jsqr'), preview.play()]);
        if (stopped) return;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw Error('No canvas');
        function scan() {
          if (stopped || !ctx) return;
          if (preview.readyState >= 2 && preview.videoWidth && preview.videoHeight) {
            const scale = Math.min(1, 800 / Math.max(preview.videoWidth, preview.videoHeight));
            const w = Math.round(preview.videoWidth * scale);
            const h = Math.round(preview.videoHeight * scale);
            if (canvas.width !== w || canvas.height !== h) {
              canvas.width = w;
              canvas.height = h;
            }
            ctx.drawImage(preview, 0, 0, w, h);
            const code = decode(ctx.getImageData(0, 0, w, h).data, w, h);
            if (code?.data) {
              setResult(code.data);
              cancel();
              return;
            }
          }
          timer = window.setTimeout(scan, 220);
        }
        scan();
      } catch (err) {
        if (stopped) return;
        setError(err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access in your browser and try again.'
          : 'Cannot start the scanner. Check that a camera is available and try again.');
        cancel();
      }
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', cancel);
    void start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', cancel);
      stop();
    };
  }, [scanning]);

  return (
    <section className="admin-card" style={{ display: 'grid', gap: 16, minWidth: 0 }}>
      <h3 style={{ margin: 0 }}>Main menu</h3>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <a href="/" target="_blank" rel="noopener noreferrer" className="admin-alert-action-btn">Test Scan Link</a>
        <button type="button" className="admin-btn-primary" onClick={() => {
          setError('');
          setResult('');
          setScanning(!scanning);
        }}>{scanning ? 'Stop camera' : 'Scan QR code'}</button>
      </div>
      {scanning && <>
        <p role="status">Point the camera at a QR code.</p>
        <video ref={video} playsInline muted aria-label="QR scanner camera"
          style={{ width: '100%', maxWidth: 480, maxHeight: '52dvh', background: '#201914', borderRadius: 12 }} />
      </>}
      {error && <p role="alert">{error}</p>}
      {result && <div role="status" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
        <strong>Scanned QR code</strong>
        <p>{result}</p>
        {result === window.location.origin + '/' || result === window.location.origin
          ? 'Matches the main menu.' : 'This code differs from the main menu link.'}
      </div>}
    </section>
  );
}
