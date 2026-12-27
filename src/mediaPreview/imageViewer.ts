import * as crypto from "node:crypto";

export const DIRECT_IMAGE_EXTENSIONS = new Set([
    ".jpg",
    ".jpeg",
    ".jpe",
    ".jfif",
    ".png",
    ".gif",
    ".webp",
    ".bmp",
    ".ico",
    ".avif",
    ".tif",
    ".tiff",
]);

export type ImageViewerCommand = "rotateRight" | "flipHorizontal";

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function createNonce(): string {
    return crypto.randomBytes(16).toString("base64");
}

export function renderInteractiveImageHtml(
    imageSrc: string,
    cspSource: string,
    fileName: string,
    nonce: string = createNonce()
): string {
    const safeTitle = escapeHtml(fileName);
    const safeSrc = escapeHtml(imageSrc);
    const safeCsp = escapeHtml(cspSource);
    const safeNonce = escapeHtml(nonce);

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${safeCsp} data:; style-src 'unsafe-inline'; script-src 'nonce-${safeNonce}';">
<title>${safeTitle}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--vscode-editor-background, #1e1e1e);
    color: var(--vscode-editor-foreground, #d4d4d4);
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
    user-select: none;
    -webkit-user-select: none;
  }
  .stage {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
  }
  .stage.dragging {
    cursor: grabbing;
  }
  img.preview {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
    transform-origin: center center;
    will-change: transform;
    -webkit-user-drag: none;
    pointer-events: none;
  }
  .hud {
    position: fixed;
    right: 12px;
    bottom: 12px;
    padding: 4px 8px;
    border-radius: 4px;
    font-size: 11px;
    line-height: 1.4;
    background: rgba(0, 0, 0, 0.58);
    color: #f0f0f0;
    pointer-events: none;
    letter-spacing: 0.2px;
  }
</style>
</head>
<body>
<div id="stage" class="stage" tabindex="0">
  <img id="img" class="preview" src="${safeSrc}" alt="${safeTitle}" draggable="false" />
</div>
<div id="hud" class="hud">100%</div>
<script nonce="${safeNonce}">
(() => {
  const MIN_SCALE = 0.1;
  const MAX_SCALE = 20;
  const stage = document.getElementById("stage");
  const img = document.getElementById("img");
  const hud = document.getElementById("hud");

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let rotateDeg = 0;
  let flipX = false;

  let dragging = false;
  let pointerId = null;
  let lastX = 0;
  let lastY = 0;

  function render() {
    const sx = flipX ? -1 : 1;
    img.style.transform =
      "translate(" + tx + "px, " + ty + "px) " +
      "scale(" + scale + ") " +
      "scaleX(" + sx + ") " +
      "rotate(" + rotateDeg + "deg)";
    const parts = [Math.round(scale * 100) + "%"];
    if (rotateDeg !== 0) {
      parts.push(rotateDeg + "\u00b0");
    }
    if (flipX) {
      parts.push("Flip H");
    }
    hud.textContent = parts.join(" \u00b7 ");
  }

  function resetView() {
    scale = 1;
    tx = 0;
    ty = 0;
    rotateDeg = 0;
    flipX = false;
    render();
  }

  function rotateRight() {
    rotateDeg = (rotateDeg + 90) % 360;
    render();
  }

  function flipHorizontal() {
    flipX = !flipX;
    render();
  }

  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = stage.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;

    const factor = Math.exp(-e.deltaY * 0.002);
    const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    const ratio = nextScale / scale;
    if (ratio === 1) {
      return;
    }

    tx = dx - (dx - tx) * ratio;
    ty = dy - (dy - ty) * ratio;
    scale = nextScale;
    render();
  }, { passive: false });

  stage.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) {
      return;
    }
    stage.focus();
    dragging = true;
    pointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    stage.classList.add("dragging");
    if (typeof stage.setPointerCapture === "function") {
      stage.setPointerCapture(e.pointerId);
    }
  });

  stage.addEventListener("pointermove", (e) => {
    if (!dragging || e.pointerId !== pointerId) {
      return;
    }
    tx += e.clientX - lastX;
    ty += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    render();
  });

  function endDrag(e) {
    if (!dragging || e.pointerId !== pointerId) {
      return;
    }
    dragging = false;
    pointerId = null;
    stage.classList.remove("dragging");
    if (typeof stage.releasePointerCapture === "function") {
      try {
        stage.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture was already lost.
      }
    }
  }

  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);

  stage.addEventListener("dblclick", () => {
    resetView();
  });

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "0") {
      e.preventDefault();
      resetView();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }
    if (e.key === "r" || e.key === "R") {
      rotateRight();
    } else if (e.key === "h" || e.key === "H") {
      flipHorizontal();
    }
  });

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || typeof data !== "object") {
      return;
    }
    if (data.type === "rotateRight") {
      rotateRight();
    } else if (data.type === "flipHorizontal") {
      flipHorizontal();
    }
  });

  render();
})();
</script>
</body>
</html>`;
}
