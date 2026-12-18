const STORAGE_KEY = "thumbCache";
const THUMB_WIDTH = 320;
const THUMB_HEIGHT = 200;
const MAX_CACHED_TABS = 60;
const MIN_CAPTURE_INTERVAL_MS = 600;
const SETTLE_DELAY_MS = 350;

const BLOCKED_WEBSTORE_HOSTS = new Set([
  "chromewebstore.google.com",
]);

export const isCapturableUrl = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol === "file:") return true;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  if (BLOCKED_WEBSTORE_HOSTS.has(parsed.hostname)) return false;
  if (
    parsed.hostname === "chrome.google.com" &&
    parsed.pathname.startsWith("/webstore")
  ) {
    return false;
  }

  return true;
};

export const dataUrlToBlob = (dataUrl) => {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) throw new Error("Invalid data URL");
  const header = dataUrl.slice(0, comma);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mime = mimeMatch ? mimeMatch[1] : "image/jpeg";
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
};

export const blobToDataUrl = async (blob) => {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || "image/webp"};base64,${btoa(binary)}`;
};

export const downscaleDataUrl = async (
  sourceDataUrl,
  targetWidth = THUMB_WIDTH,
  targetHeight = THUMB_HEIGHT,
) => {
  if (
    typeof createImageBitmap !== "function" ||
    typeof OffscreenCanvas !== "function"
  ) {
    return sourceDataUrl;
  }

  const blob = dataUrlToBlob(sourceDataUrl);
  const bitmap = await createImageBitmap(blob);

  try {
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext("2d");
    if (!ctx) return sourceDataUrl;

    const targetAspect = targetWidth / targetHeight;
    const sourceAspect = bitmap.width / bitmap.height;

    let sx = 0;
    let sy = 0;
    let sw = bitmap.width;
    let sh = bitmap.height;

    if (sourceAspect > targetAspect) {
      sw = Math.round(bitmap.height * targetAspect);
      sx = Math.round((bitmap.width - sw) / 2);
    } else {
      sh = Math.round(bitmap.width / targetAspect);
      sy = 0;
    }

    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);

    let outBlob;
    try {
      outBlob = await canvas.convertToBlob({
        type: "image/webp",
        quality: 0.72,
      });
    } catch {
      outBlob = await canvas.convertToBlob({
        type: "image/jpeg",
        quality: 0.72,
      });
    }

    return await blobToDataUrl(outBlob);
  } finally {
    bitmap.close();
  }
};

export const putCacheEntry = (
  cache,
  tabId,
  entry,
  maxEntries = MAX_CACHED_TABS,
) => {
  const key = String(tabId);
  const entries = { ...(cache?.entries ?? {}) };
  const order = Array.isArray(cache?.order)
    ? cache.order.filter((item) => item !== key)
    : [];

  entries[key] = entry;
  order.push(key);

  while (order.length > maxEntries) {
    const evicted = order.shift();
    if (evicted != null) delete entries[evicted];
  }

  return { entries, order };
};

export const removeCacheEntry = (cache, tabId) => {
  const key = String(tabId);
  if (!cache?.entries || !(key in cache.entries)) return cache;
  const entries = { ...cache.entries };
  delete entries[key];
  const order = (cache.order ?? []).filter((item) => item !== key);
  return { entries, order };
};

export const createThumbnailStore = (
  api = chrome,
  {
    maxEntries = MAX_CACHED_TABS,
    minIntervalMs = MIN_CAPTURE_INTERVAL_MS,
    settleDelayMs = SETTLE_DELAY_MS,
    resize = downscaleDataUrl,
    canCapture = () => true,
  } = {},
) => {
  let cache = null;
  let queue = Promise.resolve();
  let lastCaptureAt = 0;
  const timers = new Map();

  const enqueue = (task) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

  const loadUnlocked = async () => {
    if (cache) return cache;
    const stored = await api.storage.session.get(STORAGE_KEY);
    const raw = stored?.[STORAGE_KEY];
    if (raw && typeof raw === "object" && raw.entries && Array.isArray(raw.order)) {
      cache = raw;
    } else {
      cache = { entries: {}, order: [] };
    }
    return cache;
  };

  const saveUnlocked = async () => {
    if (!cache) return;
    await api.storage.session.set({ [STORAGE_KEY]: cache });
  };

  const captureNow = async (windowId, expectedTabId = null, { force = false } = {}) => {
    if (windowId == null) return false;
    const now = Date.now();
    if (!force && now - lastCaptureAt < minIntervalMs) return false;

    let tab;
    try {
      const [active] = await api.tabs.query({ active: true, windowId });
      tab = active;
    } catch {
      return false;
    }

    if (!tab || tab.id == null) return false;
    if (expectedTabId != null && tab.id !== expectedTabId) return false;
    if (!canCapture(tab.id)) return false;
    if (tab.status === "unloaded" || tab.discarded) return false;

    const url = tab.url || tab.pendingUrl || "";
    if (!isCapturableUrl(url)) return false;

    lastCaptureAt = Date.now();
    let rawDataUrl;
    try {
      rawDataUrl = await api.tabs.captureVisibleTab(windowId, {
        format: "jpeg",
        quality: 60,
      });
    } catch {
      return false;
    }

    if (!rawDataUrl) return false;

    let thumbDataUrl = rawDataUrl;
    try {
      thumbDataUrl = await resize(rawDataUrl);
    } catch {
      thumbDataUrl = rawDataUrl;
    }

    await enqueue(async () => {
      const current = await loadUnlocked();
      cache = putCacheEntry(
        current,
        tab.id,
        {
          dataUrl: thumbDataUrl,
          url,
          capturedAt: Date.now(),
        },
        maxEntries,
      );
      await saveUnlocked();
    });

    return true;
  };

  const scheduleCapture = (windowId, tabId = null, delayMs = settleDelayMs) => {
    if (windowId == null) return;
    const prevTimer = timers.get(windowId);
    if (prevTimer != null) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      timers.delete(windowId);
      captureNow(windowId, tabId).catch(() => {});
    }, delayMs);
    timers.set(windowId, timer);
  };

  const removeTab = (tabId) =>
    enqueue(async () => {
      const current = await loadUnlocked();
      const next = removeCacheEntry(current, tabId);
      if (next === current) return;
      cache = next;
      await saveUnlocked();
    });

  const pruneToTabs = (openTabIds) =>
    enqueue(async () => {
      const valid = new Set(openTabIds.map((id) => String(id)));
      const current = await loadUnlocked();
      const nextEntries = {};
      const nextOrder = [];
      let changed = false;

      for (const key of current.order) {
        if (valid.has(key) && current.entries[key]) {
          nextEntries[key] = current.entries[key];
          nextOrder.push(key);
        } else {
          changed = true;
        }
      }

      if (!changed) return;
      cache = { entries: nextEntries, order: nextOrder };
      await saveUnlocked();
    });

  const getMapForTabs = (tabs) =>
    enqueue(async () => {
      const current = await loadUnlocked();
      const map = {};
      for (const tab of tabs) {
        if (tab?.id == null) continue;
        const entry = current.entries[String(tab.id)];
        if (entry?.dataUrl) {
          map[tab.id] = entry.dataUrl;
        }
      }
      return map;
    });

  const hasFreshThumbnail = (tabId, maxAgeMs = 15000) =>
    enqueue(async () => {
      const current = await loadUnlocked();
      const entry = current.entries[String(tabId)];
      if (!entry?.capturedAt) return false;
      return Date.now() - entry.capturedAt < maxAgeMs;
    });

  return {
    captureNow,
    scheduleCapture,
    removeTab,
    pruneToTabs,
    getMapForTabs,
    hasFreshThumbnail,
  };
};
