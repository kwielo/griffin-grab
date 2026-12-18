const STORAGE_KEY = "mruByWindow";

export const reconcileWindowOrder = (storedIds = [], openTabs = []) => {
  const byId = new Map();
  let activeId = null;

  for (const tab of openTabs) {
    if (tab?.id == null) continue;
    byId.set(tab.id, tab);
    if (tab.active) activeId = tab.id;
  }

  const seen = new Set();
  const ordered = [];

  const pushIfValid = (id) => {
    if (id == null || seen.has(id) || !byId.has(id)) return;
    seen.add(id);
    ordered.push(id);
  };

  pushIfValid(activeId);

  for (const id of storedIds) {
    pushIfValid(id);
  }

  const remaining = openTabs
    .filter((tab) => tab?.id != null && !seen.has(tab.id))
    .sort((a, b) => {
      const accessDiff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
      if (accessDiff !== 0) return accessDiff;
      return (a.index ?? 0) - (b.index ?? 0);
    });

  for (const tab of remaining) {
    pushIfValid(tab.id);
  }

  return ordered;
};

export const createMruStore = (api = chrome) => {
  let state = null;
  let queue = Promise.resolve();

  const enqueue = (task) => {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  };

  const save = async () => {
    if (!state) return;
    await api.storage.session.set({ [STORAGE_KEY]: state });
  };

  const loadUnlocked = async () => {
    if (state) return state;

    const stored = await api.storage.session.get(STORAGE_KEY);
    const raw = stored?.[STORAGE_KEY];
    const initial = raw && typeof raw === "object" ? raw : {};

    const openTabs = await api.tabs.query({});
    const byWindow = new Map();
    for (const tab of openTabs) {
      if (tab?.windowId == null) continue;
      const list = byWindow.get(tab.windowId) ?? [];
      list.push(tab);
      byWindow.set(tab.windowId, list);
    }

    const reconciled = {};
    for (const [windowId, tabs] of byWindow.entries()) {
      const key = String(windowId);
      const prev = Array.isArray(initial[key]) ? initial[key] : [];
      reconciled[key] = reconcileWindowOrder(prev, tabs);
    }

    state = reconciled;
    await save();
    return state;
  };

  const hydrate = () => enqueue(() => loadUnlocked());

  const touchTab = (windowId, tabId) =>
    enqueue(async () => {
      if (windowId == null || tabId == null) return;
      const data = await loadUnlocked();
      const key = String(windowId);
      const current = Array.isArray(data[key]) ? data[key] : [];
      data[key] = [tabId, ...current.filter((id) => id !== tabId)];
      await save();
    });

  const addTab = (tab) =>
    enqueue(async () => {
      if (tab?.windowId == null || tab?.id == null) return;
      const data = await loadUnlocked();
      const key = String(tab.windowId);
      const current = Array.isArray(data[key]) ? data[key] : [];
      const without = current.filter((id) => id !== tab.id);
      data[key] = tab.active ? [tab.id, ...without] : [...without, tab.id];
      await save();
    });

  const removeTab = (tabId, windowId) =>
    enqueue(async () => {
      if (tabId == null) return;
      const data = await loadUnlocked();
      const keys = windowId != null ? [String(windowId)] : Object.keys(data);
      let changed = false;

      for (const key of keys) {
        const list = data[key];
        if (!Array.isArray(list)) continue;
        const next = list.filter((id) => id !== tabId);
        if (next.length === list.length) continue;
        changed = true;
        if (next.length === 0) {
          delete data[key];
        } else {
          data[key] = next;
        }
      }

      if (changed) await save();
    });

  const detachTab = (tabId, oldWindowId) => removeTab(tabId, oldWindowId);

  const attachTab = (tabId, newWindowId) =>
    enqueue(async () => {
      if (tabId == null || newWindowId == null) return;
      const data = await loadUnlocked();
      let active = false;
      try {
        const tab = await api.tabs.get(tabId);
        active = Boolean(tab?.active);
      } catch {
        return;
      }

      for (const key of Object.keys(data)) {
        if (!Array.isArray(data[key])) continue;
        data[key] = data[key].filter((id) => id !== tabId);
        if (data[key].length === 0) delete data[key];
      }

      const key = String(newWindowId);
      const current = Array.isArray(data[key]) ? data[key] : [];
      data[key] = active ? [tabId, ...current] : [...current, tabId];
      await save();
    });

  const getOrderedTabs = (windowId) =>
    enqueue(async () => {
      const data = await loadUnlocked();
      const openTabs = await api.tabs.query({ windowId });
      const key = String(windowId);
      const orderedIds = reconcileWindowOrder(data[key] ?? [], openTabs);
      data[key] = orderedIds;
      await save();

      const byId = new Map(openTabs.map((tab) => [tab.id, tab]));
      return orderedIds.map((id) => byId.get(id)).filter(Boolean);
    });

  return {
    hydrate,
    touchTab,
    addTab,
    removeTab,
    detachTab,
    attachTab,
    getOrderedTabs,
  };
};
