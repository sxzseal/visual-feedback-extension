// Visual Feedback — Side Panel Script
const listEl = document.getElementById('annotationList');
const headerCount = document.getElementById('headerCount');
const btnCopyMd = document.getElementById('btnCopyMd');
const btnCopyJson = document.getElementById('btnCopyJson');
const btnClear = document.getElementById('btnClear');
const feedback = document.getElementById('feedback');
const imgModal = document.getElementById('imgModal');
const modalImg = document.getElementById('modalImg');

let currentUrl = '';
let currentAnnotations = [];

// Load annotations for current tab
async function loadAnnotations() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  currentUrl = tab.url;

  chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: currentUrl } }, (res) => {
    currentAnnotations = res?.annotations || [];
    render();
  });
}

function render() {
  headerCount.textContent = `${currentAnnotations.length} 注解`;

  if (currentAnnotations.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">📌</div>
        <p>还没有注解</p>
        <p style="margin-top:4px;font-size:11px;">在页面上点击元素开始标注</p>
      </div>`;
    return;
  }

  listEl.innerHTML = currentAnnotations.map((ann, idx) => {
    const imagesHtml = (ann.images && ann.images.length > 0) 
      ? `<div class="ann-images">${ann.images.map(img => `<img src="${img}" data-full="${img}" />`).join('')}</div>`
      : '';

    const textHtml = ann.text ? `<div class="ann-text">${escapeHtml(ann.text)}</div>` : '';

    return `
      <div class="annotation-card" data-index="${idx}">
        <div class="ann-header">
          <span class="ann-selector" title="${escapeHtml(ann.selector)}">${escapeHtml(ann.selector)}</span>
          <button class="ann-delete" data-index="${idx}" title="删除">×</button>
        </div>
        <div class="ann-meta">
          ${ann.tagName || ''}${ann.className ? ' · ' + ann.className : ''}
          ${ann.boundingRect ? ` · ${Math.round(ann.boundingRect.width)}×${Math.round(ann.boundingRect.height)}px` : ''}
          ${ann.images && ann.images.length > 0 ? ` · 📷 ${ann.images.length} 图` : ''}
        </div>
        ${textHtml}
        ${imagesHtml}
      </div>`;
  }).join('');

  // Bind delete buttons
  listEl.querySelectorAll('.ann-delete').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const idx = parseInt(e.target.dataset.index);
      currentAnnotations.splice(idx, 1);
      chrome.runtime.sendMessage({
        type: 'SAVE_ANNOTATIONS',
        data: { url: currentUrl, annotations: currentAnnotations }
      });
      // Tell content script to sync from storage so its local array is up-to-date
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        chrome.tabs.sendMessage(tab.id, { type: 'SYNC_ANNOTATIONS' }).catch(() => {});
      }
      render();
    });
  });

  // Bind image clicks
  listEl.querySelectorAll('.ann-images img').forEach(img => {
    img.addEventListener('click', (e) => {
      modalImg.src = e.target.dataset.full;
      imgModal.classList.add('show');
    });
  });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

function showFeedback() {
  feedback.style.display = 'block';
  setTimeout(() => { feedback.style.display = 'none'; }, 2000);
}

// Copy Markdown
btnCopyMd.addEventListener('click', () => {
  const md = exportAsMarkdown(currentUrl, currentAnnotations);
  navigator.clipboard.writeText(md).then(() => showFeedback());
});

// Copy JSON
btnCopyJson.addEventListener('click', () => {
  const json = exportAsJSON(currentUrl, currentAnnotations);
  navigator.clipboard.writeText(json).then(() => showFeedback());
});

// Clear
btnClear.addEventListener('click', async () => {
  if (!confirm('确定清除所有注解？')) return;
  currentAnnotations = [];
  chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: currentUrl } });
  // Tell content script to clear its local array too
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_PAGE_ANNOTATIONS' }).catch(() => {});
  }
  render();
});

// Close modal
imgModal.addEventListener('click', () => imgModal.classList.remove('show'));

// Listen for refresh events
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'REFRESH_PANEL') loadAnnotations();
});

// Tab change listener
chrome.tabs.onActivated.addListener(() => loadAnnotations());

// Initial load
loadAnnotations();
