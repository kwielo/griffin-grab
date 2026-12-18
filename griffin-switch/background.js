import { createMruStore } from "./mru.js";
import { createThumbnailStore, isCapturableUrl } from "./thumbnails.js";

const CMD_NEXT = "cycle-next";
const CMD_PREV = "cycle-prev";
const PENDING_POPUP_TTL_MS = 2500;

let popupPort = null;
let overlayTabId = null;
let pendingPopup = null;

const mru = createMruStore();
const thumbnails = createThumbnailStore(chrome, {
  canCapture: (tabId) => overlayTabId !== tabId,
});

export const parseHoldModifiers = (shortcut) => {
  if (!shortcut || typeof shortcut !== "string") return [];
  const mods = new Set();

  if (shortcut.includes("⌥")) mods.add("Alt");
  if (shortcut.includes("⌃")) mods.add("Control");
  if (shortcut.includes("⌘")) mods.add("Meta");

  const tokens = shortcut.split("+").map((part) => part.trim().toLowerCase());
  for (const token of tokens) {
    if (token === "alt" || token === "option") mods.add("Alt");
    if (token === "ctrl" || token === "control" || token === "macctrl") {
      mods.add("Control");
    }
    if (token === "command" || token === "cmd" || token === "meta") {
      mods.add("Meta");
    }
  }

  return [...mods];
};

const getShortcutMetadata = async () => {
  try {
    const commands = await chrome.commands.getAll();
    const byName = new Map(commands.map((cmd) => [cmd.name, cmd.shortcut || ""]));
    const next = byName.get(CMD_NEXT) || "Alt+Q";
    const prev = byName.get(CMD_PREV) || "Alt+Shift+Q";
    return {
      shortcuts: { next, prev },
      modifiersByCommand: {
        [CMD_NEXT]: parseHoldModifiers(next),
        [CMD_PREV]: parseHoldModifiers(prev),
      },
    };
  } catch {
    return {
      shortcuts: { next: "Alt+Q", prev: "Alt+Shift+Q" },
      modifiersByCommand: {
        [CMD_NEXT]: ["Alt"],
        [CMD_PREV]: ["Alt"],
      },
    };
  }
};

const buildTabItems = async (windowId) => {
  const orderedTabs = await mru.getOrderedTabs(windowId);
  const thumbMap = await thumbnails.getMapForTabs(orderedTabs);

  return orderedTabs.map((tab) => ({
    id: tab.id,
    windowId: tab.windowId,
    title: tab.title || tab.url || "Untitled tab",
    url: tab.url || tab.pendingUrl || "",
    favIconUrl:
      typeof tab.favIconUrl === "string" &&
      tab.favIconUrl.startsWith("data:image/")
        ? tab.favIconUrl
        : "",
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    pinned: Boolean(tab.pinned),
    discarded: Boolean(tab.discarded),
    thumbnail: thumbMap[tab.id] || "",
  }));
};

const activateTab = async (tabId) => {
  if (tabId == null) return;
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab?.windowId != null) {
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }
  } catch {
    // Tab may have been closed before selection committed.
  }
};

const isConnectionError = (error) => {
  const message = String(error?.message ?? error);
  return (
    message.includes("Receiving end does not exist") ||
    message.includes("Could not establish connection")
  );
};

const sendCommandToTab = async (tabId, payload) => {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["switcher-ui.js", "content.js"],
    });
    return await chrome.tabs.sendMessage(tabId, payload);
  }
};

const openPopupFallback = async (windowId, direction, expectedModifiers) => {
  pendingPopup = {
    windowId,
    direction,
    expectedModifiers,
    createdAt: Date.now(),
  };

  try {
    await chrome.action.openPopup({ windowId });
    return;
  } catch {
    try {
      await chrome.action.openPopup();
      return;
    } catch {
      pendingPopup = null;
    }
  }

  // Last-resort fallback if openPopup is unavailable: cycle directly.
  const tabs = await buildTabItems(windowId);
  if (tabs.length > 1) {
    const targetIndex = direction === -1 ? tabs.length - 1 : 1;
    await activateTab(tabs[targetIndex].id);
  }
};

const handleCycleCommand = async (command) => {
  const direction = command === CMD_PREV ? -1 : 1;

  if (popupPort) {
    try {
      popupPort.postMessage({ type: "step", delta: direction });
      return;
    } catch {
      popupPort = null;
    }
  }

  const [activeTab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (!activeTab || activeTab.id == null || activeTab.windowId == null) return;

  if (overlayTabId === activeTab.id) {
    try {
      const stepRes = await chrome.tabs.sendMessage(activeTab.id, {
        target: "content",
        type: "step",
        direction,
      });
      if (stepRes?.action === "stepped") return;
    } catch {
      // Overlay no longer present; fall through to open cleanly.
    }
    overlayTabId = null;
  }

  const activeUrl = activeTab.url || activeTab.pendingUrl || "";
  const { shortcuts, modifiersByCommand } = await getShortcutMetadata();
  const expectedModifiers = modifiersByCommand[command] ?? ["Alt"];

  if (!isCapturableUrl(activeUrl)) {
    await openPopupFallback(activeTab.windowId, direction, expectedModifiers);
    return;
  }

  const tabs = await buildTabItems(activeTab.windowId);
  if (tabs.length <= 1) return;

  try {
    const response = await sendCommandToTab(activeTab.id, {
      target: "content",
      type: "command",
      direction,
      tabs,
      expectedModifiers,
      shortcuts,
    });

    if (response?.action === "commit" && response.tabId != null) {
      overlayTabId = null;
      await activateTab(response.tabId);
      return;
    }

    if (response?.action === "opened" || response?.action === "stepped") {
      overlayTabId = activeTab.id;
      return;
    }
  } catch {
    // Restricted page or non-scriptable viewer; fall through to popup.
  }

  await openPopupFallback(activeTab.windowId, direction, expectedModifiers);
};

const bootstrap = async () => {
  await mru.hydrate();
  const openTabs = await chrome.tabs.query({});
  await thumbnails.pruneToTabs(
    openTabs.map((tab) => tab.id).filter((id) => id != null),
  );

  for (const tab of openTabs) {
    if (tab.active && tab.windowId != null) {
      thumbnails.scheduleCapture(tab.windowId, tab.id, 500);
    }
  }
};

bootstrap().catch(() => {});

chrome.runtime.onStartup.addListener(() => {
  bootstrap().catch(() => {});
});

chrome.runtime.onInstalled.addListener(() => {
  bootstrap().catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (overlayTabId != null && overlayTabId !== tabId) {
    const staleTabId = overlayTabId;
    overlayTabId = null;
    chrome.tabs
      .sendMessage(staleTabId, { target: "content", type: "close" })
      .catch(() => {});
  }

  mru.touchTab(windowId, tabId).catch(() => {});
  thumbnails.scheduleCapture(windowId, tabId);
});

chrome.tabs.onCreated.addListener((tab) => {
  mru.addTab(tab).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (overlayTabId === tabId) overlayTabId = null;
  mru.removeTab(tabId, removeInfo.windowId).catch(() => {});
  thumbnails.removeTab(tabId).catch(() => {});
});

chrome.tabs.onDetached.addListener((tabId, detachInfo) => {
  mru.detachTab(tabId, detachInfo.oldWindowId).catch(() => {});
});

chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
  mru.attachTab(tabId, attachInfo.newWindowId).catch(() => {});
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete") return;
  if (!tab?.active || tab.windowId == null) return;
  thumbnails.scheduleCapture(tab.windowId, tabId);
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  thumbnails.scheduleCapture(windowId);
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== CMD_NEXT && command !== CMD_PREV) return;
  handleCycleCommand(command).catch(() => {});
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "switcher-popup") return;
  popupPort = port;
  port.onDisconnect.addListener(() => {
    if (popupPort === port) popupPort = null;
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== "background") return;

  if (message.type === "overlay-closed") {
    if (sender?.tab?.id != null && overlayTabId === sender.tab.id) {
      overlayTabId = null;
    }
    sendResponse({ ok: true });
    return;
  }

  if (message.type === "commit") {
    if (sender?.tab?.id != null && overlayTabId === sender.tab.id) {
      overlayTabId = null;
    }
    activateTab(message.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === "popup-init") {
    (async () => {
      const [activeTab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true,
      });
      const windowId = activeTab?.windowId ?? pendingPopup?.windowId;
      if (windowId == null) {
        sendResponse({ ok: true, tabs: [], initialIndex: 0 });
        return;
      }

      const [{ shortcuts }, tabs] = await Promise.all([
        getShortcutMetadata(),
        buildTabItems(windowId),
      ]);

      const now = Date.now();
      const freshPending =
        pendingPopup &&
        now - pendingPopup.createdAt <= PENDING_POPUP_TTL_MS &&
        (pendingPopup.windowId == null || pendingPopup.windowId === windowId)
          ? pendingPopup
          : null;
      pendingPopup = null;

      let initialIndex = tabs.length > 1 ? 1 : 0;
      if (freshPending && tabs.length > 1) {
        initialIndex = freshPending.direction === -1 ? tabs.length - 1 : 1;
      }

      sendResponse({
        ok: true,
        tabs,
        initialIndex,
        openedByCommand: Boolean(freshPending),
        expectedModifiers: freshPending?.expectedModifiers ?? [],
        shortcuts,
      });
    })().catch(() => {
      sendResponse({ ok: false, tabs: [], initialIndex: 0 });
    });
    return true;
  }
});
