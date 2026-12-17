(() => {
  if (globalThis.GriffinSwitchUI) return;

  const MONOGRAM_PALETTE = [
    "#2563eb",
    "#0891b2",
    "#059669",
    "#d97706",
    "#dc2626",
    "#7c3aed",
    "#db2777",
    "#4f46e5",
  ];

  const formatHostname = (rawUrl) => {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.hostname.replace(/^www\./, "");
      }
      if (parsed.protocol === "file:") {
        const parts = parsed.pathname.split("/").filter(Boolean);
        return parts[parts.length - 1] || "Local file";
      }
      return `${parsed.protocol}//${parsed.hostname || parsed.pathname.replace(/^\/+/, "")}`;
    } catch {
      return rawUrl;
    }
  };

  const getMonogram = (tab) => {
    const host = formatHostname(tab?.url || "");
    const source = host || tab?.title || "?";
    const match = source.match(/[a-zA-Z0-9]/);
    const letter = match ? match[0].toUpperCase() : "?";
    let hash = 0;
    for (let i = 0; i < source.length; i += 1) {
      hash = (hash * 31 + source.charCodeAt(i)) >>> 0;
    }
    return {
      letter,
      color: MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length],
    };
  };

  const getPreviewFallbackLabel = (tab) => {
    if (tab?.discarded) return "Sleeping tab";
    const url = tab?.url || "";
    if (
      url.startsWith("chrome://") ||
      url.startsWith("chrome-extension://") ||
      url.startsWith("edge://") ||
      url.startsWith("about:") ||
      url.startsWith("https://chromewebstore.google.com") ||
      url.startsWith("https://chrome.google.com/webstore")
    ) {
      return "Browser page";
    }
    return "Visit tab for preview";
  };

  const dataUrlToBlob = (dataUrl) => {
    const comma = dataUrl.indexOf(",");
    if (comma === -1) return null;
    const header = dataUrl.slice(0, comma);
    const mimeMatch = header.match(/^data:([^;]+);base64$/i);
    if (!mimeMatch) return null;
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeMatch[1] });
  };

  // Render data URLs via createImageBitmap + canvas so strict host-page
  // Content-Security-Policy img-src rules cannot block cached previews.
  const drawDataUrlToCanvas = async (canvas, dataUrl) => {
    if (typeof createImageBitmap !== "function") return false;
    const blob = dataUrlToBlob(dataUrl);
    if (!blob) return false;
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return true;
    } catch {
      return false;
    } finally {
      bitmap?.close();
    }
  };

  const STYLES = `
    :host {
      all: initial;
      color-scheme: light dark;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .gs-root {
      --gs-backdrop: rgba(15, 23, 42, 0.34);
      --gs-panel-bg: rgba(248, 250, 252, 0.90);
      --gs-panel-border: rgba(15, 23, 42, 0.12);
      --gs-card-bg: rgba(255, 255, 255, 0.92);
      --gs-card-hover: rgba(241, 245, 249, 0.98);
      --gs-preview-bg: #e2e8f0;
      --gs-text: #0f172a;
      --gs-muted: #475569;
      --gs-subtle: #64748b;
      --gs-accent: #2563eb;
      --gs-accent-soft: rgba(37, 99, 235, 0.14);
      --gs-badge-bg: rgba(15, 23, 42, 0.72);
      --gs-badge-text: #f8fafc;
      --gs-shadow: 0 24px 64px rgba(15, 23, 42, 0.28), 0 4px 16px rgba(15, 23, 42, 0.12);
      --gs-scrollbar: rgba(15, 23, 42, 0.22);

      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: var(--gs-text);
      line-height: 1.35;
      -webkit-font-smoothing: antialiased;
    }

    @media (prefers-color-scheme: dark) {
      .gs-root {
        --gs-backdrop: rgba(2, 6, 23, 0.56);
        --gs-panel-bg: rgba(15, 23, 42, 0.90);
        --gs-panel-border: rgba(148, 163, 184, 0.22);
        --gs-card-bg: rgba(30, 41, 59, 0.90);
        --gs-card-hover: rgba(51, 65, 85, 0.95);
        --gs-preview-bg: #0f172a;
        --gs-text: #f8fafc;
        --gs-muted: #cbd5e1;
        --gs-subtle: #94a3b8;
        --gs-accent: #38bdf8;
        --gs-accent-soft: rgba(56, 189, 248, 0.18);
        --gs-badge-bg: rgba(2, 6, 23, 0.78);
        --gs-badge-text: #f8fafc;
        --gs-shadow: 0 28px 72px rgba(2, 6, 23, 0.65), 0 4px 20px rgba(2, 6, 23, 0.45);
        --gs-scrollbar: rgba(148, 163, 184, 0.34);
      }
    }

    .gs-root.gs-overlay {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: var(--gs-backdrop);
      backdrop-filter: blur(4px);
    }

    .gs-root.gs-popup {
      width: 640px;
      max-width: 100vw;
      background: var(--gs-panel-bg);
    }

    .gs-panel {
      display: flex;
      flex-direction: column;
      gap: 12px;
      width: 100%;
      outline: none;
    }

    .gs-overlay .gs-panel {
      max-width: min(92vw, 1080px);
      padding: 16px 18px 14px;
      border-radius: 18px;
      background: var(--gs-panel-bg);
      border: 1px solid var(--gs-panel-border);
      box-shadow: var(--gs-shadow);
      backdrop-filter: blur(18px) saturate(140%);
    }

    .gs-popup .gs-panel {
      padding: 14px 14px 12px;
      max-height: 520px;
    }

    .gs-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      min-height: 28px;
    }

    .gs-active-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .gs-header-badge {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      flex: 0 0 22px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 700;
      color: #ffffff;
      overflow: hidden;
    }

    .gs-header-text {
      min-width: 0;
      display: flex;
      flex-direction: column;
    }

    .gs-header-title {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--gs-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-header-url {
      font-size: 11.5px;
      color: var(--gs-subtle);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-counter {
      flex: 0 0 auto;
      font-size: 11.5px;
      font-weight: 600;
      color: var(--gs-muted);
      background: var(--gs-accent-soft);
      padding: 3px 8px;
      border-radius: 999px;
      font-variant-numeric: tabular-nums;
    }

    .gs-strip {
      display: flex;
      gap: 12px;
      overflow-x: auto;
      overflow-y: hidden;
      padding: 4px 2px 8px;
      scroll-behavior: smooth;
      scrollbar-width: thin;
      scrollbar-color: var(--gs-scrollbar) transparent;
    }

    .gs-popup .gs-strip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      overflow-x: hidden;
      overflow-y: auto;
      max-height: 396px;
      padding: 4px 2px 6px;
    }

    .gs-card {
      appearance: none;
      border: 2px solid transparent;
      background: var(--gs-card-bg);
      border-radius: 12px;
      padding: 7px;
      text-align: left;
      color: inherit;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 7px;
      transition: transform 90ms ease, border-color 90ms ease, background 90ms ease, box-shadow 90ms ease;
      outline: none;
    }

    .gs-overlay .gs-card {
      flex: 0 0 198px;
      width: 198px;
    }

    .gs-popup .gs-card {
      width: 100%;
      min-width: 0;
    }

    .gs-card:hover {
      background: var(--gs-card-hover);
    }

    .gs-card[data-selected="true"] {
      border-color: var(--gs-accent);
      background: var(--gs-card-hover);
      box-shadow: 0 0 0 3px var(--gs-accent-soft);
      transform: translateY(-1px);
    }

    .gs-thumb-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 10;
      border-radius: 8px;
      overflow: hidden;
      background: var(--gs-preview-bg);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .gs-thumb-canvas {
      width: 100%;
      height: 100%;
      display: block;
    }

    .gs-fallback {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 7px;
      width: 100%;
      height: 100%;
      padding: 10px;
      text-align: center;
    }

    .gs-fallback-icon {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 700;
      color: #ffffff;
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.18);
    }

    .gs-fallback-label {
      font-size: 10.5px;
      font-weight: 500;
      color: var(--gs-subtle);
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-pills {
      position: absolute;
      top: 6px;
      right: 6px;
      display: flex;
      gap: 4px;
    }

    .gs-pill {
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.02em;
      padding: 2px 6px;
      border-radius: 999px;
      background: var(--gs-badge-bg);
      color: var(--gs-badge-text);
    }

    .gs-card-footer {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .gs-mini-badge {
      width: 16px;
      height: 16px;
      border-radius: 4px;
      flex: 0 0 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      font-weight: 700;
      color: #ffffff;
      overflow: hidden;
    }

    .gs-card-text {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
    }

    .gs-card-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--gs-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-card-host {
      font-size: 10.5px;
      color: var(--gs-subtle);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 11px;
      color: var(--gs-subtle);
      padding-top: 2px;
    }

    .gs-empty {
      padding: 28px 16px;
      text-align: center;
      font-size: 13px;
      color: var(--gs-subtle);
      width: 100%;
    }
  `;

  const makeBadgeElement = (className, tab) => {
    const badge = document.createElement("span");
    badge.className = className;
    const { letter, color } = getMonogram(tab);
    badge.style.background = color;
    badge.textContent = letter;

    if (typeof tab?.favIconUrl === "string" && tab.favIconUrl.startsWith("data:image/")) {
      const canvas = document.createElement("canvas");
      canvas.width = 32;
      canvas.height = 32;
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      canvas.style.display = "block";
      drawDataUrlToCanvas(canvas, tab.favIconUrl).then((ok) => {
        if (!ok) return;
        badge.style.background = "transparent";
        badge.textContent = "";
        badge.appendChild(canvas);
      });
    }

    return badge;
  };

  const createSwitcherController = ({
    root,
    mode = "overlay",
    onCommit,
    onCancel,
  }) => {
    let tabs = [];
    let selectedIndex = 0;
    let open = false;
    let pointerMoved = false;
    let cardElements = [];

    const styleEl = document.createElement("style");
    styleEl.textContent = STYLES;

    const container = document.createElement("div");
    container.className = `gs-root gs-${mode}`;
    container.hidden = true;

    const panel = document.createElement("div");
    panel.className = "gs-panel";
    panel.setAttribute("role", "listbox");
    panel.setAttribute("aria-label", "Recently used tabs");
    panel.tabIndex = -1;

    const header = document.createElement("div");
    header.className = "gs-header";

    const activeMeta = document.createElement("div");
    activeMeta.className = "gs-active-meta";

    const headerBadgeSlot = document.createElement("div");
    const headerText = document.createElement("div");
    headerText.className = "gs-header-text";

    const headerTitle = document.createElement("div");
    headerTitle.className = "gs-header-title";

    const headerUrl = document.createElement("div");
    headerUrl.className = "gs-header-url";

    headerText.append(headerTitle, headerUrl);
    activeMeta.append(headerBadgeSlot, headerText);

    const counter = document.createElement("div");
    counter.className = "gs-counter";

    header.append(activeMeta, counter);

    const strip = document.createElement("div");
    strip.className = "gs-strip";

    const footer = document.createElement("div");
    footer.className = "gs-footer";

    const hintLeft = document.createElement("span");
    const hintRight = document.createElement("span");
    footer.append(hintLeft, hintRight);

    panel.append(header, strip, footer);
    container.append(panel);
    root.append(styleEl, container);

    container.addEventListener("pointermove", () => {
      pointerMoved = true;
    });

    if (mode === "overlay") {
      container.addEventListener("mousedown", (event) => {
        if (event.target === container) {
          event.preventDefault();
          onCancel?.();
        }
      });

      strip.addEventListener(
        "wheel",
        (event) => {
          if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            strip.scrollLeft += event.deltaY;
            event.preventDefault();
          }
        },
        { passive: false },
      );
    }

    const updateSelection = ({ scroll = true } = {}) => {
      const activeTab = tabs[selectedIndex];
      cardElements.forEach((card, idx) => {
        const isSelected = idx === selectedIndex;
        card.dataset.selected = isSelected ? "true" : "false";
        card.setAttribute("aria-selected", isSelected ? "true" : "false");
        if (isSelected && scroll) {
          card.scrollIntoView({ block: "nearest", inline: "center" });
        }
      });

      headerBadgeSlot.textContent = "";
      if (activeTab) {
        headerBadgeSlot.appendChild(makeBadgeElement("gs-header-badge", activeTab));
        headerTitle.textContent = activeTab.title || "Untitled tab";
        headerUrl.textContent = activeTab.url || "";
        counter.textContent = `${selectedIndex + 1} / ${tabs.length}`;
      } else {
        headerTitle.textContent = "Griffin Switch";
        headerUrl.textContent = "";
        counter.textContent = "0 / 0";
      }
    };

    const renderCards = () => {
      strip.textContent = "";
      cardElements = [];

      if (tabs.length === 0) {
        const empty = document.createElement("div");
        empty.className = "gs-empty";
        empty.textContent = "No open tabs in this window.";
        strip.appendChild(empty);
        return;
      }

      tabs.forEach((tab, index) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "gs-card";
        card.setAttribute("role", "option");
        card.dataset.selected = "false";

        const thumbWrap = document.createElement("div");
        thumbWrap.className = "gs-thumb-wrap";

        if (tab.thumbnail) {
          const canvas = document.createElement("canvas");
          canvas.className = "gs-thumb-canvas";
          canvas.width = 320;
          canvas.height = 200;
          thumbWrap.appendChild(canvas);
          drawDataUrlToCanvas(canvas, tab.thumbnail);
        } else {
          const fallback = document.createElement("div");
          fallback.className = "gs-fallback";
          const icon = makeBadgeElement("gs-fallback-icon", tab);
          const label = document.createElement("span");
          label.className = "gs-fallback-label";
          label.textContent = getPreviewFallbackLabel(tab);
          fallback.append(icon, label);
          thumbWrap.appendChild(fallback);
        }

        const pills = document.createElement("div");
        pills.className = "gs-pills";
        if (tab.active) {
          const currentPill = document.createElement("span");
          currentPill.className = "gs-pill";
          currentPill.textContent = "Current";
          pills.appendChild(currentPill);
        }
        if (tab.audible) {
          const audioPill = document.createElement("span");
          audioPill.className = "gs-pill";
          audioPill.textContent = "Audio";
          pills.appendChild(audioPill);
        }
        if (tab.pinned) {
          const pinPill = document.createElement("span");
          pinPill.className = "gs-pill";
          pinPill.textContent = "Pinned";
          pills.appendChild(pinPill);
        }
        if (pills.childElementCount > 0) {
          thumbWrap.appendChild(pills);
        }

        const cardFooter = document.createElement("div");
        cardFooter.className = "gs-card-footer";

        const miniBadge = makeBadgeElement("gs-mini-badge", tab);
        const cardText = document.createElement("div");
        cardText.className = "gs-card-text";

        const titleEl = document.createElement("div");
        titleEl.className = "gs-card-title";
        titleEl.textContent = tab.title || "Untitled tab";

        const hostEl = document.createElement("div");
        hostEl.className = "gs-card-host";
        hostEl.textContent = formatHostname(tab.url || "");

        cardText.append(titleEl, hostEl);
        cardFooter.append(miniBadge, cardText);
        card.append(thumbWrap, cardFooter);

        card.addEventListener("pointerenter", () => {
          if (!pointerMoved) return;
          if (selectedIndex === index) return;
          selectedIndex = index;
          updateSelection({ scroll: false });
        });

        card.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          onCommit?.(tab.id);
        });

        strip.appendChild(card);
        cardElements.push(card);
      });
    };

    const show = (nextTabs, initialIndex = 0, { shortcuts } = {}) => {
      tabs = Array.isArray(nextTabs) ? nextTabs : [];
      selectedIndex =
        tabs.length > 0
          ? ((initialIndex % tabs.length) + tabs.length) % tabs.length
          : 0;
      pointerMoved = false;
      open = true;

      const nextShortcut = shortcuts?.next || "Alt+Q";
      const prevShortcut = shortcuts?.prev || "Alt+Shift+Q";
      hintLeft.textContent = `${nextShortcut} / ${prevShortcut} or arrows to cycle`;
      hintRight.textContent =
        mode === "overlay"
          ? "Release modifier · Enter · Esc"
          : "Release modifier · Enter · Esc";

      renderCards();
      container.hidden = false;
      updateSelection({ scroll: true });
      panel.focus({ preventScroll: true });
    };

    const step = (delta) => {
      if (!open || tabs.length === 0) return;
      selectedIndex = (selectedIndex + delta + tabs.length) % tabs.length;
      updateSelection({ scroll: true });
    };

    const getSelectedTab = () => (open ? tabs[selectedIndex] ?? null : null);

    const hide = () => {
      open = false;
      container.hidden = true;
      strip.textContent = "";
      cardElements = [];
    };

    return {
      show,
      step,
      hide,
      getSelectedTab,
      isOpen: () => open,
      getPanel: () => panel,
    };
  };

  globalThis.GriffinSwitchUI = Object.freeze({
    createSwitcherController,
    formatHostname,
    getMonogram,
    getPreviewFallbackLabel,
  });
})();
