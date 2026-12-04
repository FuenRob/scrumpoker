/** Copia texto al portapapeles; rechaza si la API no existe (p. ej. contexto no seguro) o falla. */
export function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return Promise.reject(new Error('Clipboard API no disponible'));
  }
  return navigator.clipboard.writeText(text);
}
