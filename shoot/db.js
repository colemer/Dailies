// Everything the app stores lives in this browser's IndexedDB.
let opening;
function open() {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("hypshoot", 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore("projects", { keyPath: "id" });
      d.createObjectStore("items", { keyPath: "id" }).createIndex("projectId", "projectId");
      d.createObjectStore("clips", { keyPath: "key" }).createIndex("itemId", "itemId");
      d.createObjectStore("videos", { keyPath: "itemId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const rq = fn(t.objectStore(store));
    t.oncomplete = () => resolve(rq?.result);
    t.onerror = t.onabort = () => reject(t.error);
  });
}
export const db = {
  get: (s, k) => tx(s, "readonly", (o) => o.get(k)),
  all: (s) => tx(s, "readonly", (o) => o.getAll()),
  by: (s, idx, v) => tx(s, "readonly", (o) => o.index(idx).getAll(v)),
  put: (s, v) => tx(s, "readwrite", (o) => o.put(v)),
  del: (s, k) => tx(s, "readwrite", (o) => o.delete(k)),
};
