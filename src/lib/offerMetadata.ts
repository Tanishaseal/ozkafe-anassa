// The order-placement RPC persists notes atomically with the charged amounts.
// Keep the campaign snapshot there, including on installations with the older RPC.
const marker = /\[CHRISTMAS:(\d+(?:\.\d+)?)\]/;

export function readOffer(notes: string) {
  const match = notes.match(marker);
  return match ? Number(match[1]) : undefined;
}

export function offerNotes(notes: string, percent?: number) {
  const clean = notes.replace(/\[CHRISTMAS:[^\]]*\]/g, '').trim();
  return [clean, percent === undefined ? '' : `[CHRISTMAS:${percent}]`].filter(Boolean).join('\n');
}
