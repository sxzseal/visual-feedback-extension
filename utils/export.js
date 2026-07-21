// Visual Feedback — Export Utilities
// Lean export format optimized for Claude Code / AI coding assistants.

function getImageInfo(dataUrl) {
  const match = dataUrl.match(/^data:(image\/[\w+.-]+);base64,/);
  const mimeType = match ? match[1] : 'image/unknown';
  const base64Part = dataUrl.replace(/^data:image\/[\w+.-]+;base64,/, '');
  const sizeKB = (Math.round(base64Part.length * 0.75) / 1024).toFixed(1);
  return { mimeType, sizeKB };
}

function formatProps(props) {
  if (!props || typeof props !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(props)) {
    const s = String(v).replace(/"/g, '\\"');
    parts.push(`${k}="${s}"`);
  }
  return parts.join(' ');
}

// Longest shared component ancestor chain (root-first) across all annotations.
// Lets the AI open one file with confidence instead of guessing per annotation.
function commonAncestors(annotations) {
  const chains = annotations
    .map(a => (a.componentChain || []).slice().reverse().map(c => c.component))
    .filter(c => c.length > 0);
  if (chains.length < 2) return [];
  const min = Math.min(...chains.map(c => c.length));
  const shared = [];
  for (let i = 0; i < min; i++) {
    const name = chains[0][i];
    if (chains.every(c => c[i] === name)) shared.push(name);
    else break;
  }
  return shared;
}

function commonSourceFile(annotations) {
  const files = annotations.map(a => a.sourceFile).filter(Boolean);
  if (files.length < 2) return null;
  return files.every(f => f === files[0]) ? files[0] : null;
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
  md += `Annotations: ${annotations.length}\n`;

  const sharedAncestors = commonAncestors(annotations);
  if (sharedAncestors.length > 0) {
    md += `Shared ancestors: ${sharedAncestors.join(' → ')}\n`;
  }
  const sharedFile = commonSourceFile(annotations);
  if (sharedFile) {
    md += `Shared source file: \`${sharedFile}\` — all annotations live in this file\n`;
  }
  const sharedRoute = annotations
    .map(a => a.routePattern)
    .filter(Boolean);
  if (sharedRoute.length > 0 && sharedRoute.every(r => r === sharedRoute[0])) {
    md += `Route pattern: \`${sharedRoute[0]}\`\n`;
  }
  md += `\n`;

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

      const withProps = ann.componentChain.filter(c => c.props);
      if (withProps.length > 0) {
        md += `- **Props fingerprint:**\n`;
        withProps.slice(0, 3).forEach(c => {
          md += `  - \`<${c.component} ${formatProps(c.props)} />\`\n`;
        });
      }
    }

    if (ann.sourceFile) {
      md += `- **Source:** \`${ann.sourceFile}`;
      if (ann.sourceLine) md += `:${ann.sourceLine}`;
      md += `\`\n`;
    }

    if (ann.routePattern) md += `- **Route pattern:** \`${ann.routePattern}\`\n`;

    if (ann.domPath) md += `- **DOM path:** \`${ann.domPath}\`\n`;

    if (ann.innerText) {
      md += `- **Element text:** "${ann.innerText}"\n`;
    } else if (ann.textAnchor) {
      md += `- **Text anchor:** "${ann.textAnchor}" _(from aria-label / title / placeholder / href — element has no visible text)_\n`;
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

  const sharedAncestors = commonAncestors(annotations);
  const sharedFile = commonSourceFile(annotations);
  const routes = annotations.map(a => a.routePattern).filter(Boolean);
  const sharedRoute = (routes.length > 1 && routes.every(r => r === routes[0])) ? routes[0] : null;

  const context = {};
  if (sharedAncestors.length > 0) context.sharedAncestors = sharedAncestors;
  if (sharedFile) context.sharedSourceFile = sharedFile;
  if (sharedRoute) context.sharedRoutePattern = sharedRoute;

  return JSON.stringify({
    route,
    url,
    timestamp: new Date().toISOString(),
    annotationCount: annotations.length,
    ...(Object.keys(context).length > 0 ? { context } : {}),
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
        const withProps = ann.componentChain.filter(c => c.props).slice(0, 3);
        if (withProps.length > 0) {
          entry.propsFingerprint = withProps.map(c => ({
            component: c.component,
            props: c.props,
          }));
        }
      }

      if (ann.component) entry.component = ann.component;
      if (ann.framework) entry.framework = ann.framework;
      if (ann.sourceFile) {
        entry.sourceFile = ann.sourceFile;
        if (ann.sourceLine) entry.sourceLine = ann.sourceLine;
      }
      if (ann.routePattern) entry.routePattern = ann.routePattern;

      if (ann.domPath) entry.domPath = ann.domPath;

      if (ann.innerText) entry.text = ann.innerText;
      else if (ann.textAnchor) entry.textAnchor = ann.textAnchor;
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
