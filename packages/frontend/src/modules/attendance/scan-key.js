// This browser's signing key. The private key is created as non-exportable: the browser signs with it,
// but no script (and no student) can read it and copy it to another phone.

const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGNING = { name: 'ECDSA', hash: 'SHA-256' };
const DB_NAME = 'attendly';
const STORE = 'keys';
const KEY_ID = 'scan';

const base64url = (buffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/**
 * Signs a text with this browser's key; the first call creates the key.
 * @param {string} payload
 * @param {{load(): Promise<CryptoKeyPair | undefined>, saveIfAbsent(pair: CryptoKeyPair): Promise<CryptoKeyPair>}} [store]
 * @returns {Promise<{publicKey: string, signature: string}>} both base64url (SPKI key, 64-byte signature)
 */
export async function signWithScanKey(payload, store = indexedDbStore) {
  const { subtle } = crypto; // undefined on plain HTTP (except localhost)
  let pair = await store.load();
  if (!pair) pair = await store.saveIfAbsent(await subtle.generateKey(ALGORITHM, false, ['sign', 'verify']));
  const [publicKey, signature] = await Promise.all([
    subtle.exportKey('spki', pair.publicKey),
    subtle.sign(SIGNING, pair.privateKey, new TextEncoder().encode(payload)),
  ]);
  return { publicKey: base64url(publicKey), signature: base64url(signature) };
}

/** IndexedDB can hold a CryptoKey without exposing its bytes; localStorage (text only) cannot. */
const indexedDbStore = {
  load: () => withStore('readonly', (store) => store.get(KEY_ID)),

  /** Keeps the key that is already there, so two open tabs end up with the same one. */
  async saveIfAbsent(pair) {
    await withStore('readwrite', (store) => {
      const existing = store.get(KEY_ID);
      existing.onsuccess = () => {
        if (!existing.result) store.put(pair, KEY_ID);
      };
      return existing;
    });
    return this.load();
  },
};

/** Runs one transaction and resolves with the request's result once it is committed. */
async function withStore(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
