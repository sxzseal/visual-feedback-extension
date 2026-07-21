// Visual Feedback — Side Panel Script
const listEl = document.getElementById('annotationList');
const headerCount = document.getElementById('headerCount');
const btnCopyMd = document.getElementById('btnCopyMd');
const btnCopyJson = document.getElementById('btnCopyJson');
const btnClear = document.getElementById('btnClear');
const btnDownloadMd = document.getElementById('btnDownloadMd');
const btnExportJson = document.getElementById('btnExportJson');
const btnImportJson = document.getElementById('btnImportJson');
const fileImport = document.getElementById('fileImport');
const chkInlineImages = document.getElementById('chkInlineImages');
const tabList = document.getElementById('tabList');
const tabComponent = document.getElementById('tabComponent');
const feedback = document.getElementById('feedback');
const imgModal = document.getElementById('imgModal');
const modalImg = document.getElementById('modalImg');

let currentUrl = '';
let currentAnnotations = [];
let currentView = 'list';
// Serializes save/delete operations so rapid clicks don't clobber each other.
let savePending = Promise.resolve();

async function loadAnnotations() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  currentUrl = tab.url;

  chrome.runtime.sendMessage({ type: 'GET_ANNOTATIONS', data: { url: currentUrl } }, (res) => {
    currentAnnotations = res?.annotations || [];
    render();
  });
}

function renderEmpty() {
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.innerHTML = '<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const p1 = document.createElement('p');
  p1.textContent = '还没有标注';
  const p2 = document.createElement('p');
  p2.textContent = '在页面上点击元素开始标注';
  empty.appendChild(p1);
  empty.appendChild(p2);
  listEl.appendChild(empty);
}

function buildCard(ann, idx) {
  const card = document.createElement('div');
  card.className = 'annotation-card';
  card.dataset.index = String(idx);

  const header = document.createElement('div');
  header.className = 'ann-header';
  const selector = document.createElement('span');
  selector.className = 'ann-selector';
  selector.title = ann.selector || '';
  selector.textContent = ann.selector || '';
  header.appendChild(selector);

  const actions = document.createElement('div');
  actions.className = 'ann-actions';

  const editBtn = document.createElement('button');
  editBtn.className = 'ann-edit';
  editBtn.title = '编辑';
  editBtn.setAttribute('aria-label', '编辑');
  editBtn.dataset.index = String(idx);
  editBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
  actions.appendChild(editBtn);

  const delBtn = document.createElement('button');
  delBtn.className = 'ann-delete';
  delBtn.title = '删除';
  delBtn.setAttribute('aria-label', '删除');
  delBtn.dataset.index = String(idx);
  delBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  actions.appendChild(delBtn);
  header.appendChild(actions);
  card.appendChild(header);

  const metaParts = [];
  if (ann.tagName) metaParts.push(ann.tagName);
  if (ann.component) metaParts.push(ann.component);
  if (ann.sourceFile) metaParts.push(`${ann.sourceFile}${ann.sourceLine ? ':' + ann.sourceLine : ''}`);
  if (ann.images && ann.images.length > 0) metaParts.push(`${ann.images.length} 图`);
  if (metaParts.length > 0) {
    const meta = document.createElement('div');
    meta.className = 'ann-meta';
    metaParts.forEach((p, i) => {
      if (i > 0) {
        const div = document.createElement('span');
        div.className = 'divider';
        div.textContent = '·';
        meta.appendChild(div);
      }
      const span = document.createElement('span');
      span.textContent = p;
      meta.appendChild(span);
    });
    card.appendChild(meta);
  }

  if (ann.text) {
    const textDiv = document.createElement('div');
    textDiv.className = 'ann-text';
    textDiv.textContent = ann.text;
    card.appendChild(textDiv);
  }

  if (ann.snapshot) {
    const wrap = document.createElement('div');
    wrap.className = 'snapshot-strip';
    const snapWrap = document.createElement('div');
    snapWrap.className = 'snapshot-wrap';
    const img = document.createElement('img');
    img.src = ann.snapshot;
    img.title = '页面元素快照';
    img.addEventListener('click', () => {
      modalImg.src = ann.snapshot;
      imgModal.classList.add('show');
    });
    const label = document.createElement('span');
    label.className = 'snapshot-label';
    label.textContent = 'before';
    snapWrap.appendChild(img);
    snapWrap.appendChild(label);
    wrap.appendChild(snapWrap);
    card.appendChild(wrap);
  }

  if (ann.images && ann.images.length > 0) {
    const imgWrap = document.createElement('div');
    imgWrap.className = 'ann-images';
    ann.images.forEach(imgSrc => {
      const img = document.createElement('img');
      img.src = imgSrc;
      img.addEventListener('click', () => {
        modalImg.src = imgSrc;
        imgModal.classList.add('show');
      });
      imgWrap.appendChild(img);
    });
    card.appendChild(imgWrap);
  }

  return card;
}

function render() {
  headerCount.textContent = `${currentAnnotations.length} 条标注`;
  listEl.innerHTML = '';

  if (currentAnnotations.length === 0) {
    renderEmpty();
    return;
  }

  if (currentView === 'component') {
    // group by component or fallback key
    const groups = new Map();
    currentAnnotations.forEach((ann, idx) => {
      const key = ann.component
        ? `${ann.component}${ann.sourceFile ? ' — ' + ann.sourceFile : ''}`
        : (ann.sourceFile || ann.domPath || '未识别组件');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ ann, idx });
    });
    for (const [key, entries] of groups) {
      const gh = document.createElement('div');
      gh.className = 'group-header';
      const gt = document.createElement('span');
      gt.textContent = key;
      const gc = document.createElement('span');
      gc.className = 'group-count';
      gc.textContent = String(entries.length);
      gh.appendChild(gt);
      gh.appendChild(gc);
      listEl.appendChild(gh);
      entries.forEach(({ ann, idx }) => {
        listEl.appendChild(buildCard(ann, idx));
      });
    }
  } else {
    currentAnnotations.forEach((ann, idx) => {
      listEl.appendChild(buildCard(ann, idx));
    });
  }

  listEl.querySelectorAll('.ann-delete').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const idx = parseInt(e.currentTarget.dataset.index, 10);
      if (!Number.isInteger(idx)) return;
      currentAnnotations.splice(idx, 1);
      render();

      const snapshot = currentAnnotations.slice();
      savePending = savePending.then(() => new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: 'SAVE_ANNOTATIONS', data: { url: currentUrl, annotations: snapshot } },
          () => resolve()
        );
      })).then(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab) {
          chrome.tabs.sendMessage(tab.id, { type: 'SYNC_ANNOTATIONS' }).catch(() => {});
        }
      });
    });
  });

  listEl.querySelectorAll('.ann-edit').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      const idx = parseInt(e.currentTarget.dataset.index, 10);
      if (!Number.isInteger(idx)) return;
      const ann = currentAnnotations[idx];
      if (!ann) return;
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) return;
      chrome.tabs.sendMessage(tab.id, {
        type: 'EDIT_ANNOTATION',
        data: { annotationId: ann.id, index: idx },
      }).catch(() => {});
    });
  });
}

function showFeedback(msg) {
  const span = feedback.querySelector('span');
  if (span && msg) span.textContent = msg;
  feedback.classList.add('show');
  setTimeout(() => { feedback.classList.remove('show'); }, 2000);
}

function inlineOn() {
  return chkInlineImages && chkInlineImages.checked;
}

btnCopyMd.addEventListener('click', () => {
  const md = exportAsMarkdown(currentUrl, currentAnnotations, { inlineImages: inlineOn() });
  navigator.clipboard.writeText(md).then(() => showFeedback('已复制 Markdown'));
});

btnCopyJson.addEventListener('click', () => {
  const json = exportAsJSON(currentUrl, currentAnnotations, { inlineImages: inlineOn() });
  navigator.clipboard.writeText(json).then(() => showFeedback('已复制 JSON'));
});

function safeFilename(str) {
  return String(str || 'visual-feedback')
    .replace(/[/\\?%*:|"<>]/g, '-')
    .slice(0, 80);
}

btnDownloadMd?.addEventListener('click', async () => {
  const md = exportAsMarkdown(currentUrl, currentAnnotations, { inlineImages: inlineOn() });
  const blob = new Blob([md], { type: 'text/markdown' });
  const reader = new FileReader();
  reader.onload = () => {
    let route = '';
    try { route = new URL(currentUrl).pathname.replace(/\//g, '_'); } catch {}
    chrome.downloads.download({
      url: reader.result,
      filename: `visual-feedback${safeFilename(route)}.md`,
      saveAs: true,
    }, () => showFeedback('已下载 Markdown'));
  };
  reader.readAsDataURL(blob);
});

btnExportJson?.addEventListener('click', async () => {
  const json = exportAsJSON(currentUrl, currentAnnotations, { inlineImages: true });
  const blob = new Blob([json], { type: 'application/json' });
  const reader = new FileReader();
  reader.onload = () => {
    let route = '';
    try { route = new URL(currentUrl).pathname.replace(/\//g, '_'); } catch {}
    chrome.downloads.download({
      url: reader.result,
      filename: `visual-feedback${safeFilename(route)}.json`,
      saveAs: true,
    }, () => showFeedback('已导出 JSON'));
  };
  reader.readAsDataURL(blob);
});

btnImportJson?.addEventListener('click', () => fileImport.click());
fileImport?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  fileImport.value = '';
  try {
    const parsed = JSON.parse(text);
    const imported = Array.isArray(parsed) ? parsed : (parsed.annotations || []);
    if (!Array.isArray(imported)) {
      showFeedback('导入失败：格式不支持');
      return;
    }
    const merged = currentAnnotations.concat(imported);
    currentAnnotations = merged;
    chrome.runtime.sendMessage(
      { type: 'SAVE_ANNOTATIONS', data: { url: currentUrl, annotations: merged } },
      async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab) chrome.tabs.sendMessage(tab.id, { type: 'SYNC_ANNOTATIONS' }).catch(() => {});
        render();
        showFeedback(`已导入 ${imported.length} 条`);
      }
    );
  } catch (err) {
    showFeedback('导入失败：JSON 解析错误');
  }
});

btnClear.addEventListener('click', async () => {
  if (!confirm('确定清除所有注解？')) return;
  currentAnnotations = [];
  chrome.runtime.sendMessage({ type: 'CLEAR_ANNOTATIONS', data: { url: currentUrl } });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_PAGE_ANNOTATIONS' }).catch(() => {});
  }
  render();
});

[tabList, tabComponent].forEach(tab => {
  tab?.addEventListener('click', () => {
    currentView = tab.dataset.view || 'list';
    tabList.classList.toggle('active', currentView === 'list');
    tabComponent.classList.toggle('active', currentView === 'component');
    render();
  });
});

imgModal.addEventListener('click', () => imgModal.classList.remove('show'));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && imgModal.classList.contains('show')) {
    imgModal.classList.remove('show');
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'REFRESH_PANEL') loadAnnotations();
});

chrome.tabs.onActivated.addListener(() => loadAnnotations());

loadAnnotations();
