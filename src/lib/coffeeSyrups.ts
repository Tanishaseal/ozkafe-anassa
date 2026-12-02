export function syrupPrice(id: string): number {
  if (id === 'cb-1') return 20;
  return /^hc-([1-9]|1[0-4])$/.test(id) ? 19 : 0;
}
export const coffeeSyrups = [
  { id: 'ad-1', name: 'Caramel' },
  { id: 'ad-2', name: 'Hazelnut' },
  { id: 'ad-3', name: 'Vanilla' },
];
export function allowsCoffeeSyrups(id: string): boolean {
  return syrupPrice(id) > 0;
}
