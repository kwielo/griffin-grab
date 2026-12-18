const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta"]);

const appEl = document.querySelector("#app");
let expectedModifiers = [];
let openedByCommand = false;

const commitTab = async (tabId) => {
  if (tabId != null) {
    try {
      await chrome.runtime.sendMessage({
        target: "background",
        type: "commit",
        tabId,
      });
    } catch {
      // Ignore if background is unavailable.
    }
  }
  window.close();
};

const controller = globalThis.GriffinSwitchUI.createSwitcherController({
  root: appEl,
  mode: "popup",
  onCommit: (tabId) => {
    commitTab(tabId);
  },
  onCancel: () => {
    window.close();
  },
});

const port = chrome.runtime.connect({ name: "switcher-popup" });

port.onMessage.addListener((message) => {
  if (message?.type === "step") {
    controller.step(message.delta === -1 ? -1 : 1);
  }
});

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    window.close();
    return;
  }

  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    const selected = controller.getSelectedTab();
    if (selected) commitTab(selected.id);
    return;
  }

  if (event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey)) {
    event.preventDefault();
    controller.step(1);
    return;
  }

  if (event.key === "ArrowLeft" || (event.key === "Tab" && event.shiftKey)) {
    event.preventDefault();
    controller.step(-1);
    return;
  }

  if (event.key === "ArrowDown") {
    event.preventDefault();
    controller.step(3);
    return;
  }

  if (event.key === "ArrowUp") {
    event.preventDefault();
    controller.step(-3);
  }
});

window.addEventListener("keyup", (event) => {
  if (!openedByCommand) return;
  const shouldCommit =
    expectedModifiers.length > 0
      ? expectedModifiers.includes(event.key)
      : MODIFIER_KEYS.has(event.key);

  if (shouldCommit) {
    event.preventDefault();
    const selected = controller.getSelectedTab();
    if (selected) {
      commitTab(selected.id);
    } else {
      window.close();
    }
  }
});

const init = async () => {
  try {
    const response = await chrome.runtime.sendMessage({
      target: "background",
      type: "popup-init",
    });
    if (!response?.ok) return;
    expectedModifiers = Array.isArray(response.expectedModifiers)
      ? response.expectedModifiers
      : [];
    openedByCommand = Boolean(response.openedByCommand);
    controller.show(response.tabs ?? [], response.initialIndex ?? 0, {
      shortcuts: response.shortcuts,
    });
  } catch {
    controller.show([], 0);
  }
};

init();
