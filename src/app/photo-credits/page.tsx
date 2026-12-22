import photos from '@/data/menu-photo-credits.json';
import Link from 'next/link';

export const metadata = { title: 'Menu photo credits | OZKAFE ANASSA' };

export default function PhotoCredits() {
  return (
    <main style={{ maxWidth: 900, margin: '0 auto', padding: '32px 20px', lineHeight: 1.7 }}>
      <Link href="/">Back to menu</Link>
      <h1>Menu photo credits</h1>
      <p>Our menu includes photographs and AI-generated illustrations. Actual presentation may vary.</p>
      <ul style={{ paddingLeft: 20 }}>
        {photos.map(photo => !photo.title ? (
          <li key={photo.id} style={{ marginBottom: 20 }}>
            <strong>{photo.name}</strong> — AI-generated image
          </li>
        ) : (
          <li key={photo.id} style={{ marginBottom: 20, overflowWrap: 'anywhere' }}>
            <strong>{photo.name}</strong> — <a href={photo.source}>{photo.title.replace(/^File:/, '')}</a>
            {' '}by {photo.author}.{' '}
            <a href={photo.licenseUrl}>{photo.license}</a>.
          </li>
        ))}
      </ul>
    </main>
  );
}
