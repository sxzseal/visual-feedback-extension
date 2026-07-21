// Visual Feedback — Export Utilities
// Lean export format optimized for Claude Code / AI coding assistants.

function getImageInfo(dataUrl) {
  const match = dataUrl.match(/^data:(image\/[\w+.-]+);base64,/);
  const mimeType = match ? match[1] : 'image/unknown';
  const base64Part = dataUrl.replace(/^data:image\/[\w+.-]+;base64,/, '');
  const sizeKB = (Math.round(base64Part.length * 0.75) / 1024).toFixed(1);
  return { mimeType, sizeKB };
}

/**
 * Export as Markdown.
 * @param {string} url
 * @param {Array} annotations
 * @param {{ inlineImages?: boolean }} [opts] inlineImages: embed base64 images as data-URI so the AI sees them.
 */
function exportAsMarkdown(url, annotations, opts) {
  const inlineImages = opts && opts.inlineImages === true;

  if (!annotations || annotations.length === 0) {
    return '# Visual Feedback\n\n_No annotations._';
  }

  let route = url;
  try { route = new URL(url).pathname; } catch {}

  let md = `# Visual Feedback\n`;
  md += `Route: \`${route}\`\n`;
  md += `Full URL: ${url}\n`;
  md += `Time: ${new Date().toLocaleString()}\n`;
  md += `Annotations: ${annotations.length}\n\n`;

  annotations.forEach((ann, i) => {
    md += `## #${i + 1}`;
    if (ann.component) md += ` — \`${ann.component}\``;
    md += `\n`;

    if (ann.componentChain && ann.componentChain.length > 0) {
      const names = ann.componentChain.map(c => {
        let s = c.component;
        if (c.source) s += ` (${c.source.fileName}:${c.source.lineNumber})`;
        return s;
      });
      md += `- **Component chain:** ${names.join(' → ')}\n`;
    }

    if (ann.sourceFile) {
      md += `- **Source:** \`${ann.sourceFile}`;
      if (ann.sourceLine) md += `:${ann.sourceLine}`;
      md += `\`\n`;
    }

    if (ann.domPath) md += `- **DOM path:** \`${ann.domPath}\`\n`;

    if (ann.innerText) {
      md += `- **Element text:** "${ann.innerText}"\n`;
    }

    if (ann.elementId) md += `- **ID:** \`${ann.elementId}\`\n`;
    if (ann.testId) md += `- **data-testid:** \`${ann.testId}\`\n`;

    if (ann.tailwindClasses && ann.tailwindClasses.length > 0) {
      md += `- **Tailwind:** \`${ann.tailwindClasses.join(' ')}\`\n`;
    }

    if (ann.attributes && Object.keys(ann.attributes).length > 0) {
      const attrs = Object.entries(ann.attributes)
        .filter(([k]) => k === 'data-testid' || k === 'role' || k.startsWith('aria-label'))
        .map(([k, v]) => `${k}="${v}"`).join(', ');
      if (attrs) md += `- **Attributes:** ${attrs}\n`;
    }

    if (ann.text) {
      md += `- **💬 Feedback:** ${ann.text}\n`;
    }

    if (ann.images && ann.images.length > 0) {
      if (inlineImages) {
        md += `- **📷 Reference images (${ann.images.length}):**\n`;
        ann.images.forEach((img, k) => {
          md += `  - ![reference-${i + 1}-${k + 1}](${img})\n`;
        });
      } else {
        const summary = ann.images.map((img, k) => {
          const info = getImageInfo(img);
          return `${info.mimeType.replace('image/', '')} ${info.sizeKB}KB`;
        }).join(', ');
        md += `- **📷 Reference images:** ${ann.images.length} (${summary}) — copy with images enabled to embed\n`;
      }
    }

    if (ann.snapshot) {
      if (inlineImages) {
        md += `- **📸 Before snapshot:** ![before-${i + 1}](${ann.snapshot})\n`;
      } else {
        md += `- **📸 Before snapshot:** available — copy with images enabled to embed\n`;
      }
    }

    if (ann.consoleErrors && ann.consoleErrors.length > 0) {
      md += `- **⚠️ Console errors (${ann.consoleErrors.length}):**\n`;
      ann.consoleErrors.forEach(err => {
        const msg = err.message.length > 200 ? err.message.slice(0, 200) + '...' : err.message;
        md += `  - \`[${err.type}]\` ${msg}`;
        if (err.source) md += ` @ ${err.source}`;
        md += `\n`;
      });
    }

    md += `\n`;
  });

  return md;
}

/**
 * Export as JSON.
 * @param {{ inlineImages?: boolean }} [opts]
 */
function exportAsJSON(url, annotations, opts) {
  const inlineImages = opts && opts.inlineImages === true;
  let route = url;
  try { route = new URL(url).pathname; } catch {}

  return JSON.stringify({
    route,
    url,
    timestamp: new Date().toISOString(),
    annotationCount: annotations.length,
    annotations: annotations.map(ann => {
      const entry = {};

      if (ann.componentChain && ann.componentChain.length > 0) {
        entry.reactComponentChain = ann.componentChain.map(c => c.component);
        const withSource = ann.componentChain.filter(c => c.source).slice(0, 5);
        if (withSource.length > 0) {
          entry.sourceLocations = withSource.map(c => ({
            component: c.component,
            file: c.source.fileName,
            line: c.source.lineNumber,
          }));
        }
      }

      if (ann.component) entry.component = ann.component;
      if (ann.framework) entry.framework = ann.framework;
      if (ann.sourceFile) {
        entry.sourceFile = ann.sourceFile;
        if (ann.sourceLine) entry.sourceLine = ann.sourceLine;
      }

      if (ann.domPath) entry.domPath = ann.domPath;

      if (ann.innerText) entry.text = ann.innerText;
      if (ann.elementId) entry.id = ann.elementId;
      if (ann.testId) entry.testId = ann.testId;
      entry.tagName = ann.tagName || 'unknown';

      if (ann.tailwindClasses && ann.tailwindClasses.length > 0) {
        entry.tailwindClasses = ann.tailwindClasses;
      }

      if (ann.text) entry.annotation = ann.text;

      if (ann.images && ann.images.length > 0) {
        if (inlineImages) {
          entry.images = ann.images;
        } else {
          entry.imageCount = ann.images.length;
        }
      }
      if (ann.snapshot) {
        if (inlineImages) entry.snapshot = ann.snapshot;
        else entry.hasSnapshot = true;
      }

      if (ann.consoleErrors && ann.consoleErrors.length > 0) {
        entry.consoleErrors = ann.consoleErrors.map(err => ({
          type: err.type,
          message: err.message.length > 300 ? err.message.slice(0, 300) + '...' : err.message,
          source: err.source || undefined,
        }));
      }

      return entry;
    })
  }, null, 2);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportAsMarkdown, exportAsJSON };
}
