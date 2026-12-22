// Keep session-only credentials in memory. Persist only ciphertext and a non-exportable device key.
interface Saved {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}
async function vault() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('aura.identity', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('device');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function load() {
  const db = await vault();
  const saved = await new Promise<Saved | undefined>((resolve, reject) => {
    const r = db.transaction('device').objectStore('device').get('session');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    db.close();
  });
  if (!saved) return '';
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.key, saved.data),
  );
}
let current = load().catch(() => '');
export function sessionToken() {
  return current;
}
export async function saveSession(token = '', remember = false) {
  current = Promise.resolve(token);
  window.dispatchEvent(new Event('aura-session-change'));
  let saved: Saved | undefined;
  if (token && remember) {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(token));
    saved = { key, iv, data };
  }
  const db = await vault();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('device', 'readwrite');
    const store = tx.objectStore('device');
    if (saved) store.put(saved, 'session');
    else store.delete('session');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    db.close();
  });
}
