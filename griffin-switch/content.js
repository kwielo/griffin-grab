(() => {
  if (globalThis.__griffinSwitchContentLoaded) return;
  globalThis.__griffinSwitchContentLoaded = true;

  const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta"]);
  const QUICK_TAP_RELEASE_WINDOW_MS = 350;

  const heldModifiers = {
    Alt: false,
    Control: false,
    Meta: false,
  };

  const lastModifierReleaseAt = {
    Alt: 0,
    Control: 0,
    Meta: 0,
  };

  let hostEl = null;
  let controller = null;
  let activeHoldModifiers = [];
  let previouslyFocusedEl = null;

  const resetModifiers = () => {
    heldModifiers.Alt = false;
    heldModifiers.Control = false;
    heldModifiers.Meta = false;
  };

  const ensureController = () => {
    if (controller) return controller;
    hostEl = document.createElement("div");
    hostEl.dataset.griffinSwitch = "overlay";
    const shadow = hostEl.attachShadow({ mode: "closed" });
    controller = globalThis.GriffinSwitchUI.createSwitcherController({
      root: shadow,
      mode: "overlay",
      onCommit: (tabId) => commitTab(tabId),
      onCancel: () => closeOverlay(),
    });
    return controller;
  };

  const mountHost = () => {
    if (!hostEl) ensureController();
    const mountTarget = document.documentElement || document.body;
    if (mountTarget && !hostEl.isConnected) {
      mountTarget.appendChild(hostEl);
    }
  };

  const unmountHost = () => {
    if (hostEl?.isConnected) {
      hostEl.remove();
    }
  };

  const closeOverlay = ({ restoreFocus = true, notifyBackground = true } = {}) => {
    if (!controller?.isOpen()) return;
    controller.hide();
    unmountHost();
    activeHoldModifiers = [];

    if (notifyBackground) {
      chrome.runtime
        .sendMessage({
          target: "background",
          type: "overlay-closed",
        })
        .catch(() => {});
    }

    if (restoreFocus && previouslyFocusedEl && typeof previouslyFocusedEl.focus === "function") {
      try {
        previouslyFocusedEl.focus({ preventScroll: true });
      } catch {
        // Ignore if element is no longer focusable.
      }
    }
    previouslyFocusedEl = null;
  };

  const commitTab = (tabId) => {
    closeOverlay({ restoreFocus: false, notifyBackground: false });
    if (tabId == null) return;
    chrome.runtime
      .sendMessage({
        target: "background",
        type: "commit",
        tabId,
      })
      .catch(() => {});
  };

  const wasQuickTapped = (expectedModifiers) => {
    if (!Array.isArray(expectedModifiers) || expectedModifiers.length === 0) {
      return false;
    }
    const now = Date.now();
    return expectedModifiers.some(
      (mod) =>
        MODIFIER_KEYS.has(mod) &&
        !heldModifiers[mod] &&
        now - lastModifierReleaseAt[mod] <= QUICK_TAP_RELEASE_WINDOW_MS,
    );
  };

  window.addEventListener(
    "keydown",
    (event) => {
      if (MODIFIER_KEYS.has(event.key)) {
        heldModifiers[event.key] = true;
      }

      if (!controller?.isOpen()) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeOverlay();
        return;
      }

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        const selected = controller.getSelectedTab();
        if (selected) commitTab(selected.id);
        return;
      }

      if (event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey)) {
        event.preventDefault();
        event.stopPropagation();
        controller.step(1);
        return;
      }

      if (event.key === "ArrowLeft" || (event.key === "Tab" && event.shiftKey)) {
        event.preventDefault();
        event.stopPropagation();
        controller.step(-1);
      }
    },
    true,
  );

  window.addEventListener(
    "keyup",
    (event) => {
      if (MODIFIER_KEYS.has(event.key)) {
        heldModifiers[event.key] = false;
        lastModifierReleaseAt[event.key] = Date.now();
      }

      if (!controller?.isOpen()) return;

      const shouldCommitOnRelease =
        activeHoldModifiers.length > 0
          ? activeHoldModifiers.includes(event.key)
          : MODIFIER_KEYS.has(event.key);

      if (shouldCommitOnRelease) {
        event.preventDefault();
        event.stopPropagation();
        const selected = controller.getSelectedTab();
        if (selected) {
          commitTab(selected.id);
        } else {
          closeOverlay();
        }
      }
    },
    true,
  );

  window.addEventListener("blur", () => {
    resetModifiers();
    closeOverlay({ restoreFocus: false });
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      resetModifiers();
      closeOverlay({ restoreFocus: false });
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.target !== "content") return;

    if (message.type === "close") {
      closeOverlay({ restoreFocus: false, notifyBackground: false });
      sendResponse({ ok: true });
      return;
    }

    if (message.type === "step") {
      if (!controller?.isOpen()) {
        sendResponse({ ok: false, action: "closed" });
        return;
      }
      controller.step(message.direction === -1 ? -1 : 1);
      sendResponse({ ok: true, action: "stepped" });
      return;
    }

    if (message.type !== "command") return;

    const direction = message.direction === -1 ? -1 : 1;
    const tabs = Array.isArray(message.tabs) ? message.tabs : [];
    const expectedModifiers = Array.isArray(message.expectedModifiers)
      ? message.expectedModifiers
      : [];

    const ui = ensureController();

    if (ui.isOpen()) {
      ui.step(direction);
      sendResponse({ ok: true, action: "stepped" });
      return;
    }

    if (tabs.length <= 1) {
      sendResponse({ ok: true, action: "noop" });
      return;
    }

    const initialIndex = direction === -1 ? tabs.length - 1 : 1;

    if (wasQuickTapped(expectedModifiers)) {
      const targetTab = tabs[initialIndex];
      sendResponse({ ok: true, action: "commit", tabId: targetTab?.id ?? null });
      return;
    }

    previouslyFocusedEl = document.activeElement;
    activeHoldModifiers = expectedModifiers.filter((mod) => MODIFIER_KEYS.has(mod));
    mountHost();
    ui.show(tabs, initialIndex, { shortcuts: message.shortcuts });
    sendResponse({ ok: true, action: "opened" });
  });
})();
