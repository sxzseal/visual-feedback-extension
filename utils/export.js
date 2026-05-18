// Visual Feedback — Export Utilities
// Formats annotations as copyable text (Markdown or JSON)

/**
 * Generate a CSS selector for an element based on annotation data
 */
function formatSelector(annotation) {
  return annotation.selector || `${annotation.tagName}${annotation.className ? '.' + annotation.className.split(' ').join('.') : ''}`;
}

/**
 * Export annotations as Markdown (for pasting into Claude Code)
 */
function exportAsMarkdown(url, annotations) {
  if (!annotations || annotations.length === 0) {
    return '# Visual Feedback Annotations\n\n_No annotations yet._';
  }
  
  let md = `# Visual Feedback Annotations\n`;
  md += `Page: ${url}\n`;
  md += `Exported: ${new Date().toISOString()}\n\n`;
  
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
      const styleStr = Object.entries(styles)
        .map(([k, v]) => `${k}: ${v}`)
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
      md += `- **Reference images:** ${ann.images.length} attached\n`;
      ann.images.forEach((img, imgIdx) => {
        // Truncate base64 for display, keep full for actual paste
        const truncated = img.length > 100 ? img.substring(0, 80) + '...' : img;
        md += `  - [Image ${imgIdx + 1}: ${truncated}]\n`;
      });
    }
    
    md += `\n`;
  });
  
  return md;
}

/**
 * Export annotations as Markdown with full base64 images
 */
function exportAsMarkdownFull(url, annotations) {
  if (!annotations || annotations.length === 0) {
    return '# Visual Feedback Annotations\n\n_No annotations yet._';
  }
  
  let md = `# Visual Feedback Annotations\n`;
  md += `Page: ${url}\n`;
  md += `Exported: ${new Date().toISOString()}\n\n`;
  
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
      const styleStr = Object.entries(styles)
        .map(([k, v]) => `${k}: ${v}`)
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
      md += `- **Reference images:** ${ann.images.length} attached\n`;
      ann.images.forEach((img, imgIdx) => {
        md += `  - Image ${imgIdx + 1}: ${img}\n`;
      });
    }
    
    md += `\n`;
  });
  
  return md;
}

/**
 * Export annotations as JSON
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
      images: ann.images || [],
      createdAt: ann.createdAt || null
    }))
  }, null, 2);
}

// Export for use in different contexts
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { exportAsMarkdown, exportAsMarkdownFull, exportAsJSON, formatSelector };
}
