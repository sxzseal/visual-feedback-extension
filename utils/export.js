// Visual Feedback — Export Utilities
// Formats annotations as copyable text (Markdown or JSON)
// Images are NOT included as base64 — only metadata

function formatSelector(annotation) {
  return annotation.selector || `${annotation.tagName}${annotation.className ? '.' + annotation.className.split(' ').join('.') : ''}`;
}

/**
 * Get image info without base64 data
 */
function getImageInfo(dataUrl) {
  // Extract mime type and estimate size from base64
  const match = dataUrl.match(/^data:(image\/\w+);base64,/);
  const mimeType = match ? match[1] : 'image/unknown';
  const base64Part = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  const sizeBytes = Math.round(base64Part.length * 0.75);
  const sizeKB = (sizeBytes / 1024).toFixed(1);
  return { mimeType, sizeKB };
}

/**
 * Export annotations as Markdown (for pasting into Claude Code)
 * Images are described, NOT embedded as base64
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
      md += ` | **Classes:** ${ann.className}`;
    }
    md += `\n`;
    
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
      md += `- **Feedback:** ${ann.text}\n`;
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
 */
function exportAsJSON(url, annotations) {
  return JSON.stringify({
    url: url,
    timestamp: new Date().toISOString(),
    annotationCount: annotations.length,
    annotations: annotations.map(ann => ({
      selector: formatSelector(ann),
      tagName: ann.tagName || 'unknown',
      className: ann.className || '',
      id: ann.elementId || '',
      text: ann.text || '',
      computedStyles: ann.computedStyles || {},
      boundingRect: ann.boundingRect || {},
      imageCount: (ann.images || []).length,
      images: (ann.images || []).map((img, i) => {
        const info = getImageInfo(img);
        return { index: i + 1, type: info.mimeType, sizeKB: info.sizeKB, note: 'View in extension' };
      }),
      createdAt: ann.createdAt || null
    }))
  }, null, 2);
}

// Export for use in different contexts
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportAsMarkdown, exportAsJSON, formatSelector };
}
