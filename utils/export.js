// Visual Feedback — Export Utilities
// Formats annotations as copyable text (Markdown or JSON)
// Images are NOT included as base64 — only metadata
// Includes source mapping info (React/Vue component, file, line) for Claude Code

function formatSelector(annotation) {
  return annotation.selector || `${annotation.tagName}${annotation.className ? '.' + annotation.className.split(' ').join('.') : ''}`;
}

/**
 * Get image info without base64 data
 */
function getImageInfo(dataUrl) {
  const match = dataUrl.match(/^data:(image\/\w+);base64,/);
  const mimeType = match ? match[1] : 'image/unknown';
  const base64Part = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  const sizeBytes = Math.round(base64Part.length * 0.75);
  const sizeKB = (sizeBytes / 1024).toFixed(1);
  return { mimeType, sizeKB };
}

/**
 * Export annotations as Markdown (for pasting into Claude Code)
 * Includes source mapping info for fast code location
 */
function exportAsMarkdown(url, annotations) {
  if (!annotations || annotations.length === 0) {
    return '# Visual Feedback Annotations\n\n_No annotations yet._';
  }
  
  let md = `# Visual Feedback Annotations\n`;
  md += `Page: ${url}\n`;
  md += `Exported: ${new Date().toLocaleString()}\n`;
  md += `Total: ${annotations.length} annotations\n\n`;
  
  annotations.forEach((ann, index) => {
    md += `## Annotation ${index + 1}\n`;
    md += `- **Element:** \`${formatSelector(ann)}\`\n`;
    md += `- **Tag:** ${ann.tagName || 'unknown'}`;
    if (ann.className) {
      // Only show first few meaningful classes, skip Tailwind noise
      const classes = ann.className.split(' ').filter(c => !c.includes(':') && !c.includes('[') && c.length < 30).slice(0, 5);
      if (classes.length > 0) {
        md += ` | **Classes:** ${classes.join(' ')}`;
      }
    }
    md += `\n`;

    // Source mapping — most valuable for Claude Code
    if (ann.component || ann.sourceFile) {
      md += `- **📍 Source:**`;
      if (ann.component) md += ` Component: \`${ann.component}\``;
      if (ann.sourceFile) {
        md += ` | File: \`${ann.sourceFile}\``;
        if (ann.sourceLine) md += `:${ann.sourceLine}`;
      }
      md += `\n`;
    }
    if (ann.componentChain && ann.componentChain.length > 1) {
      const chain = ann.componentChain.map(c => {
        let s = c.component;
        if (c.source) s += ` (${c.source.fileName}:${c.source.lineNumber})`;
        return s;
      }).join(' → ');
      md += `- **Component chain:** ${chain}\n`;
    }
    if (ann.framework) {
      md += `- **Framework:** ${ann.framework}\n`;
    }

    // data-*/aria-* attributes
    if (ann.attributes && Object.keys(ann.attributes).length > 0) {
      const attrs = Object.entries(ann.attributes).map(([k, v]) => `${k}="${v}"`).join(', ');
      md += `- **Attributes:** ${attrs}\n`;
    }

    // Inner text
    if (ann.innerText) {
      md += `- **Text content:** "${ann.innerText}"\n`;
    }
    
    if (ann.computedStyles) {
      const styles = ann.computedStyles;
      const important = ['fontSize', 'color', 'backgroundColor', 'fontWeight', 'padding', 'margin', 'borderRadius', 'display', 'width', 'height'];
      const styleStr = important
        .filter(k => styles[k] && styles[k] !== 'none' && styles[k] !== 'normal' && styles[k] !== 'rgba(0, 0, 0, 0)')
        .map(k => `${k}: ${styles[k]}`)
        .join(', ');
      if (styleStr) {
        md += `- **Current styles:** ${styleStr}\n`;
      }
    }
    
    if (ann.boundingRect) {
      const r = ann.boundingRect;
      md += `- **Size:** ${Math.round(r.width)}×${Math.round(r.height)}px at (${Math.round(r.x)}, ${Math.round(r.y)})\n`;
    }
    
    if (ann.text) {
      md += `- **💬 Feedback:** ${ann.text}\n`;
    }
    
    if (ann.images && ann.images.length > 0) {
      md += `- **Reference images:** ${ann.images.length} attached (see browser extension to view)\n`;
      ann.images.forEach((img, imgIdx) => {
        const info = getImageInfo(img);
        md += `  - Image ${imgIdx + 1}: ${info.mimeType}, ~${info.sizeKB}KB\n`;
      });
    }
    
    md += `\n`;
  });
  
  md += `---\n_Exported by Visual Feedback Chrome Extension_\n`;
  return md;
}

/**
 * Export annotations as JSON
 * Images are replaced with metadata only
 * Includes source mapping for Claude Code
 */
function exportAsJSON(url, annotations) {
  return JSON.stringify({
    url: url,
    timestamp: new Date().toISOString(),
    annotationCount: annotations.length,
    annotations: annotations.map(ann => {
      const entry = {
        selector: formatSelector(ann),
        tagName: ann.tagName || 'unknown',
        id: ann.elementId || '',
        text: ann.text || '',
      };

      // Source mapping (most important for Claude Code)
      if (ann.framework) entry.framework = ann.framework;
      if (ann.component) entry.component = ann.component;
      if (ann.sourceFile) {
        entry.sourceFile = ann.sourceFile;
        if (ann.sourceLine) entry.sourceLine = ann.sourceLine;
      }
      if (ann.componentChain && ann.componentChain.length > 0) {
        entry.componentChain = ann.componentChain;
      }

      // Attributes (data-*, aria-*, role)
      if (ann.attributes && Object.keys(ann.attributes).length > 0) {
        entry.attributes = ann.attributes;
      }

      // Inner text content
      if (ann.innerText) entry.innerText = ann.innerText;

      // Styles (keep but less prominent)
      if (ann.className) {
        // Filter Tailwind noise
        const classes = ann.className.split(' ').filter(c => !c.includes(':') && !c.includes('[') && c.length < 30).slice(0, 10);
        if (classes.length > 0) entry.className = classes.join(' ');
      }
      entry.computedStyles = ann.computedStyles || {};
      entry.boundingRect = ann.boundingRect || {};

      // Images
      entry.imageCount = (ann.images || []).length;
      if (entry.imageCount > 0) {
        entry.images = (ann.images || []).map((img, i) => {
          const info = getImageInfo(img);
          return { index: i + 1, type: info.mimeType, sizeKB: info.sizeKB, note: 'View in extension' };
        });
      }

      entry.createdAt = ann.createdAt || null;
      return entry;
    })
  }, null, 2);
}

// Export for use in different contexts
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportAsMarkdown, exportAsJSON, formatSelector };
}
