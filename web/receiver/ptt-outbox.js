/* Pending radio reports belong to one invitation. Only the radio's explicit Send path writes here. */
(() => {
  let opened;
  function database() {
    if (!opened) {
      opened = new Promise((resolve, reject) => {
        const request = indexedDB.open('sweep-field-outbox', 1);
        request.onupgradeneeded = () => {
          const store = request.result.createObjectStore('pending', {keyPath: ['scope', 'idem']});
          store.createIndex('scope', 'scope');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Local storage blocked'));
      }).catch(error => { opened = undefined; throw error; });
    }
    return opened;
  }
  async function transaction(mode, operation) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('pending', mode);
      const req = operation(tx.objectStore('pending'));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error || req.error || new Error('Local storage unavailable'));
    });
  }
  const outbox = {
    put(scope, entry) {
      const {id, idem, kind, at, signal, slot, room, roomVia, text, blob, attempts, due, terminal, note} = entry;
      return transaction('readwrite', store => store.put({scope, id, idem, kind, at, signal, slot, room, roomVia, text, blob, attempts, due, terminal, note}));
    },
    load(scope) { return transaction('readonly', store => store.index('scope').getAll(scope)); },
    remove(scope, idem) { return transaction('readwrite', store => store.delete([scope, idem])); },
    retryable(status) { return !status || status === 408 || status === 425 || status === 429 || status >= 500; },
    nextDelay(attempt) { return Math.min(60000, 2000 * 2 ** Math.min(5, Math.max(0, attempt - 1))); },
    doorRoom(hint, approved) {
      if (!hint || !/^[a-f0-9]{64}$/.test(hint.v) || hint.v !== approved.manifest_sha256 || !hint.r) return null;
      const slot = approved.rooms.findIndex(room => room.id === hint.r);
      return slot < 0 ? null : {slot, name: approved.rooms[slot].name};
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = outbox;
  else window.sweepOutbox = outbox;
})();
