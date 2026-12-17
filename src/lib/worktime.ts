// Virallinen työajan kirjaus (esim. työaikajärjestelmä) avataan uuteen välilehteen.
// Kutsuttava suoraan napin painalluksesta, jotta selain sallii uuden ikkunan.
export function openWorkTime(url: string): void {
  if (url.trim()) window.open(url.trim(), '_blank', 'noopener');
}
