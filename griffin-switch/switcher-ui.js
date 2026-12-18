(() => {
  if (globalThis.GriffinSwitchUI) return;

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
    return { letter };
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
      --bg: #f2f2f0;
      --surface: #e7e7e4;
      --ink: #181817;
      --accent: #181817;
      --mid: #666662;
      --line: #c2c2bc;
      --backdrop: rgba(20, 20, 19, 0.36);
      --shadow: 0 20px 56px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.08);
      --mono: ui-monospace, 'SF Mono', 'SFMono-Regular', Menlo, Consolas, monospace;
      --sans: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;

      font-family: var(--sans);
      font-size: 13px;
      line-height: 1.45;
      color: var(--ink);
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }

    @media (prefers-color-scheme: dark) {
      .gs-root {
        --bg: #141413;
        --surface: #1e1e1c;
        --ink: #ecece9;
        --accent: #ecece9;
        --mid: #969690;
        --line: #343430;
        --backdrop: rgba(0, 0, 0, 0.56);
        --shadow: 0 24px 64px rgba(0, 0, 0, 0.60), 0 2px 10px rgba(0, 0, 0, 0.36);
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
      background: var(--backdrop);
      backdrop-filter: blur(4px);
    }

    .gs-root.gs-popup {
      width: 640px;
      min-width: 640px;
      background: var(--bg);
    }

    .gs-panel {
      display: flex;
      flex-direction: column;
      width: 100%;
      background: var(--bg);
      outline: none;
    }

    .gs-overlay .gs-panel {
      width: fit-content;
      min-width: min(480px, 92vw);
      max-width: min(92vw, 1080px);
      border: 1px solid var(--line);
      border-top: 2px solid var(--accent);
      box-shadow: var(--shadow);
    }

    .gs-popup .gs-panel {
      width: 640px;
      max-height: 540px;
      border-top: 2px solid var(--accent);
    }

    .gs-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 12px 16px;
      border-bottom: 1px solid var(--line);
    }

    .gs-active-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1;
    }

    .gs-header-badge {
      width: 24px;
      height: 24px;
      flex: 0 0 24px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      overflow: hidden;
    }

    .gs-header-text {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .gs-header-title {
      font-family: var(--sans);
      font-size: 13px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-header-url {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--mid);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-counter {
      flex: 0 0 auto;
      font-family: var(--mono);
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.1em;
      color: var(--mid);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .gs-strip {
      display: flex;
      gap: 12px;
      overflow-x: auto;
      overflow-y: hidden;
      padding: 14px 16px;
      scroll-behavior: smooth;
      scrollbar-width: thin;
      scrollbar-color: var(--line) transparent;
    }

    .gs-popup .gs-strip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      overflow-x: hidden;
      overflow-y: auto;
      max-height: 410px;
      padding: 12px 14px;
    }

    .gs-card {
      appearance: none;
      margin: 0;
      border: 1px solid var(--line);
      background: var(--bg);
      padding: 8px;
      text-align: left;
      color: inherit;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 8px;
      outline: none;
      transition: border-color 80ms ease, background-color 80ms ease;
    }

    .gs-overlay .gs-card {
      flex: 0 0 202px;
      width: 202px;
    }

    .gs-popup .gs-card {
      width: 100%;
      min-width: 0;
    }

    .gs-card:hover {
      border-color: var(--mid);
      background: color-mix(in srgb, var(--ink) 4%, var(--bg));
    }

    .gs-card[data-selected="true"] {
      border-color: var(--accent);
      outline: 1px solid var(--accent);
      outline-offset: -2px;
      background: color-mix(in srgb, var(--ink) 7%, var(--bg));
    }

    .gs-thumb-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 10;
      border: 1px solid var(--line);
      overflow: hidden;
      background: var(--surface);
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
      gap: 8px;
      width: 100%;
      height: 100%;
      padding: 10px;
      text-align: center;
    }

    .gs-fallback-icon {
      width: 32px;
      height: 32px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--mono);
      font-size: 14px;
      font-weight: 600;
      overflow: hidden;
    }

    .gs-fallback-label {
      font-family: var(--mono);
      font-size: 9.5px;
      font-weight: 500;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--mid);
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-pills {
      position: absolute;
      top: 5px;
      right: 5px;
      display: flex;
      gap: 4px;
    }

    .gs-pill {
      font-family: var(--mono);
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 2px 5px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
    }

    .gs-card-footer {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .gs-mini-badge {
      width: 16px;
      height: 16px;
      flex: 0 0 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--ink);
      font-family: var(--mono);
      font-size: 9.5px;
      font-weight: 600;
      overflow: hidden;
    }

    .gs-card-text {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .gs-card-title {
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 600;
      color: var(--ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-card-host {
      font-family: var(--mono);
      font-size: 10.5px;
      color: var(--mid);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .gs-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 9px 16px;
      border-top: 1px solid var(--line);
      font-family: var(--mono);
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--mid);
    }

    .gs-empty {
      padding: 28px 16px;
      text-align: center;
      font-family: var(--mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--mid);
      width: 100%;
      grid-column: 1 / -1;
    }

    @media (prefers-reduced-motion: reduce) {
      .gs-strip {
        scroll-behavior: auto;
      }

      .gs-card {
        transition: none;
      }
    }
  `;

  const makeBadgeElement = (className, tab) => {
    const badge = document.createElement("span");
    badge.className = className;
    const { letter } = getMonogram(tab);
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
        badge.style.borderColor = "transparent";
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
    container.hidden = mode === "overlay";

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
        empty.textContent = "No open tabs in this window";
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
      hintLeft.textContent = `${nextShortcut} / ${prevShortcut} · Arrows`;
      hintRight.textContent = "Release · Enter · Esc";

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
