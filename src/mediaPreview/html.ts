function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function buildPage(
    cspSource: string,
    title: string,
    bodyHtml: string
): string {
    const safeTitle = escapeHtml(title);
    const safeCsp = escapeHtml(cspSource);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${safeCsp} data:; media-src ${safeCsp}; style-src 'unsafe-inline';">
<title>${safeTitle}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--vscode-editor-background, #1e1e1e);
    color: var(--vscode-editor-foreground, #d4d4d4);
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    gap: 10px;
  }
  img.preview,
  video.preview {
    max-width: 100%;
    max-height: calc(100vh - 36px);
    object-fit: contain;
    display: block;
    background: #000;
  }
  .note {
    font-size: 12px;
    opacity: 0.78;
    padding: 0 16px;
    text-align: center;
    max-width: 720px;
  }
  .notice {
    max-width: 560px;
    padding: 20px 24px;
    text-align: center;
    line-height: 1.5;
  }
  .notice h2 {
    margin: 0 0 8px;
    font-size: 14px;
    font-weight: 600;
  }
  .notice p {
    margin: 0;
    font-size: 12px;
    opacity: 0.85;
    word-break: break-word;
  }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

export function renderImageHtml(
    imageSrc: string,
    cspSource: string,
    fileName: string
): string {
    return buildPage(
        cspSource,
        fileName,
        `<img class="preview" src="${escapeHtml(imageSrc)}" alt="${escapeHtml(fileName)}" />`
    );
}

export function renderVideoHtml(
    videoSrc: string,
    cspSource: string,
    fileName: string,
    note?: string
): string {
    const noteHtml = note ? `\n<div class="note">${escapeHtml(note)}</div>` : "";
    return buildPage(
        cspSource,
        fileName,
        `<video class="preview" controls preload="metadata" src="${escapeHtml(videoSrc)}"></video>${noteHtml}`
    );
}

export function renderLoadingHtml(
    heading: string,
    fileName: string,
    cspSource: string
): string {
    return buildPage(
        cspSource,
        fileName,
        `<div class="notice"><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(fileName)}</p></div>`
    );
}

export function renderErrorHtml(
    title: string,
    detail: string,
    cspSource: string
): string {
    return buildPage(
        cspSource,
        title,
        `<div class="notice"><h2>${escapeHtml(title)}</h2><p>${escapeHtml(detail)}</p></div>`
    );
}
