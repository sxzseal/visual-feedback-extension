// Visual Feedback — Export Utilities
// Lean export format optimized for Claude Code / AI coding assistants
// Key fields: route, component chain, text, annotation, errors
// Noise removed: className, computedStyles, boundingRect, long selectors

function getImageInfo(dataUrl) {
  const match = dataUrl.match(/^data:(image\/\w+);base64,/);
  const mimeType = match ? match[1] : 'image/unknown';
  const base64Part = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  const sizeKB = (Math.round(base64Part.length * 0.75) / 1024).toFixed(1);
  return { mimeType, sizeKB };
}

/**
 * Export as Markdown — optimized for pasting into Claude Code
 */
function exportAsMarkdown(url, annotations) {
  if (!annotations || annotations.length === 0) {
    return '# Visual Feedback\n\n_No annotations._';
  }

  // Extract route path from URL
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

    // Component chain (most valuable for CC)
    if (ann.componentChain && ann.componentChain.length > 0) {
      const names = ann.componentChain.map(c => {
        let s = c.component;
        if (c.source) s += ` (${c.source.fileName}:${c.source.lineNumber})`;
        return s;
      });
      md += `- **Component chain:** ${names.join(' → ')}\n`;
    }

    // Source file direct link
    if (ann.sourceFile) {
      md += `- **Source:** \`${ann.sourceFile}`;
      if (ann.sourceLine) md += `:${ann.sourceLine}`;
      md += `\`\n`;
    }

    // DOM path (always present as fallback / context)
    if (ann.domPath) md += `- **DOM path:** \`${ann.domPath}\`\n`;

    // Element text content
    if (ann.innerText) {
      md += `- **Element text:** "${ann.innerText}"\n`;
    }

    // ID / data-testid
    if (ann.elementId) md += `- **ID:** \`${ann.elementId}\`\n`;
    if (ann.testId) md += `- **data-testid:** \`${ann.testId}\`\n`;

    // data-*/aria-* attributes
    if (ann.attributes && Object.keys(ann.attributes).length > 0) {
      const attrs = Object.entries(ann.attributes)
        .filter(([k]) => k === 'data-testid' || k === 'role' || k.startsWith('aria-label'))
        .map(([k, v]) => `${k}="${v}"`).join(', ');
      if (attrs) md += `- **Attributes:** ${attrs}\n`;
    }

    // User's feedback/annotation
    if (ann.text) {
      md += `- **💬 Feedback:** ${ann.text}\n`;
    }
    
    // Reference images
    if (ann.images && ann.images.length > 0) {
      md += `- **📷 Reference images:** ${ann.images.length} (view in extension)\n`;
    }

    // Console errors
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
 * Export as JSON — lean format for Claude Code
 */
function exportAsJSON(url, annotations) {
  let route = url;
  try { route = new URL(url).pathname; } catch {}

  return JSON.stringify({
    route,
    url,
    timestamp: new Date().toISOString(),
    annotationCount: annotations.length,
    annotations: annotations.map(ann => {
      const entry = {};

      // Component chain (most important)
      if (ann.componentChain && ann.componentChain.length > 0) {
        entry.reactComponentChain = ann.componentChain.map(c => c.component);
        // Also include source info for first few components
        const withSource = ann.componentChain.filter(c => c.source).slice(0, 5);
        if (withSource.length > 0) {
          entry.sourceLocations = withSource.map(c => ({
            component: c.component,
            file: c.source.fileName,
            line: c.source.lineNumber,
          }));
        }
      }

      // Direct source
      if (ann.component) entry.component = ann.component;
      if (ann.framework) entry.framework = ann.framework;
      if (ann.sourceFile) {
        entry.sourceFile = ann.sourceFile;
        if (ann.sourceLine) entry.sourceLine = ann.sourceLine;
      }

      // DOM path (always present)
      if (ann.domPath) entry.domPath = ann.domPath;

      // Element identification
      if (ann.innerText) entry.text = ann.innerText;
      if (ann.elementId) entry.id = ann.elementId;
      if (ann.testId) entry.testId = ann.testId;
      entry.tagName = ann.tagName || 'unknown';

      // User annotation
      if (ann.text) entry.annotation = ann.text;

      // Images (metadata only)
      if (ann.images && ann.images.length > 0) {
        entry.imageCount = ann.images.length;
      }

      // Console errors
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
