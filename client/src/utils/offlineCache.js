const DB_NAME = 'krikbuzz_offline_db';
const STORE_NAME = 'match_cache';
const LS_FALLBACK_KEY = 'krikbuzz_offline_snapshot';

function openIDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineSnapshot(matchId, snapshot) {
  try {
    localStorage.setItem(`${LS_FALLBACK_KEY}_${matchId}`, JSON.stringify(snapshot));
  } catch {
    // ignore quota errors
  }

  try {
    const db = await openIDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(snapshot, matchId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // localStorage fallback already saved
  }
}

export async function loadOfflineSnapshot(matchId) {
  try {
    const db = await openIDB();
    const data = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(matchId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (data) return data;
  } catch {
    // fallback to localStorage
  }

  try {
    const raw = localStorage.getItem(`${LS_FALLBACK_KEY}_${matchId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
