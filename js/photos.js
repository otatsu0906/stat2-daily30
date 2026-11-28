// 過去問の写真を、この端末の中（IndexedDB）にだけ保存する。どこにも送信しない。
// 取り込むときに長辺1600pxのJPEGに縮め、一覧用の小さな画像（長辺360px）も作る。

const Photos = (() => {
  "use strict";
  const DB_NAME = "stat2-photos";
  const STORE = "images";
  let dbPromise = null;

  const supported = typeof indexedDB !== "undefined";

  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function put(key, rec) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, "readwrite");
      t.objectStore(STORE).put(rec, key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  async function get(key) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const r = d.transaction(STORE, "readonly").objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  }
  async function del(key) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, "readwrite");
      t.objectStore(STORE).delete(key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }
  async function allKeys() {
    const d = await db();
    return new Promise((resolve, reject) => {
      const r = d.transaction(STORE, "readonly").objectStore(STORE).getAllKeys();
      r.onsuccess = () => resolve(r.result || []);
      r.onerror = () => reject(r.error);
    });
  }

  // 表示用のURL（同じ写真を何度も読み込まないよう覚えておく。古いものから解放する）
  const urls = new Map();
  async function url(key) {
    if (urls.has(key)) {
      const u = urls.get(key);
      urls.delete(key);
      urls.set(key, u);
      return u;
    }
    const rec = await get(key).catch(() => null);
    if (!rec) return null;
    const u = URL.createObjectURL(new Blob([rec.data], { type: rec.type }));
    urls.set(key, u);
    while (urls.size > 80) {
      const [oldKey, oldUrl] = urls.entries().next().value;
      URL.revokeObjectURL(oldUrl);
      urls.delete(oldKey);
    }
    return u;
  }
  function forget(key) {
    if (urls.has(key)) { URL.revokeObjectURL(urls.get(key)); urls.delete(key); }
  }

  const toArrayBuffer = (blob) => (blob.arrayBuffer
    ? blob.arrayBuffer()
    : new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error);
        fr.readAsArrayBuffer(blob);
      }));

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const u = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, u });
      img.onerror = () => { URL.revokeObjectURL(u); reject(new Error("この写真は読み込めませんでした")); };
      img.src = u;
    });
  }
  // 長辺 max px の JPEG にする（白地に描くので透過PNGでも黒くならない）
  function shrink(img, max, quality) {
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return new Promise((resolve, reject) => {
      c.toBlob((blob) => {
        c.width = 0; // iPhone でメモリをすぐ返す
        c.height = 0;
        if (blob) resolve({ blob, w, h }); else reject(new Error("写真を変換できませんでした"));
      }, "image/jpeg", quality);
    });
  }
  const newKey = () => "img_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // 写真ファイルを1枚取り込み、保存したキーを返す
  async function importFile(file) {
    const { img, u } = await loadImage(file);
    try {
      const full = await shrink(img, 1600, 0.82);
      const thumb = await shrink(img, 360, 0.7);
      const key = newKey();
      await put(key, { type: "image/jpeg", data: await toArrayBuffer(full.blob), w: full.w, h: full.h });
      await put("thumb_" + key, { type: "image/jpeg", data: await toArrayBuffer(thumb.blob), w: thumb.w, h: thumb.h });
      return key;
    } finally {
      URL.revokeObjectURL(u);
    }
  }
  async function remove(key) {
    forget(key);
    forget("thumb_" + key);
    await del(key).catch(() => {});
    await del("thumb_" + key).catch(() => {});
  }

  // バックアップ用：写真を文字（data URL）にする／戻す
  const blobToDataURL = (blob) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
  function dataURLToRecord(dataURL, w, h) {
    const m = /^data:([^;,]+);base64,(.*)$/.exec(dataURL || "");
    if (!m) return null;
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { type: m[1], data: bytes.buffer, w: w || 0, h: h || 0 };
  }
  async function exportKeys(keys) {
    const out = {};
    for (const key of keys) {
      for (const k of [key, "thumb_" + key]) {
        const rec = await get(k).catch(() => null);
        if (rec) out[k] = { w: rec.w, h: rec.h, src: await blobToDataURL(new Blob([rec.data], { type: rec.type })) };
      }
    }
    return out;
  }
  async function importAll(map) {
    let n = 0;
    for (const [k, v] of Object.entries(map || {})) {
      const rec = v && dataURLToRecord(v.src, v.w, v.h);
      if (!rec) continue;
      await put(k, rec);
      forget(k);
      n++;
    }
    return n;
  }
  async function estimate() {
    try { return navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null; }
    catch (e) { return null; }
  }

  return { supported, importFile, url, remove, allKeys, exportKeys, importAll, estimate };
})();
