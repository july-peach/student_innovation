// 检索页脚本
// 说明：关键词高亮在前端做（避免后端返回 HTML，引入 XSS 风险）

const API_BASE_URL = 'http://localhost:8002';

let currentPage = 1;
const pageSize = 10;
let lastTotal = 0;
let lastQuery = '';

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function highlight(text, q) {
  const raw = escapeHtml(text);
  const kw = String(q || '').trim();
  if (!kw) return raw;
  // 多关键词高亮：按空格分词后逐个匹配（忽略大小写）
  let tokens = kw.replace(/\u3000/g, ' ').split(/\s+/).map(s => s.trim()).filter(Boolean);
  // 去重 + 限制数量，避免正则过长
  tokens = Array.from(new Set(tokens)).slice(0, 6);
  if (tokens.length === 0) return raw;
  // 长词优先，避免短词抢先匹配导致长词无法标红
  tokens.sort((a, b) => b.length - a.length);
  const escapedTokens = tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
  return raw.replace(re, (m) => `<span class="search-hl">${m}</span>`);
}

function fmtMeta(item) {
  const parts = [];
  if (item.publish_time && item.publish_time !== '无') parts.push(item.publish_time);
  if (item.unit && item.unit !== '无') parts.push(item.unit);
  if (item.source_table) {
    const map = { news_hdyw: '华电要闻', news_xysx: '校园时讯' };
    parts.push(map[item.source_table] || item.source_table);
  }
  return parts.join(' · ');
}

// 全局存储正在显示的总结气泡
let activeSummaryPopover = null;

function renderResults(items, q) {
  const el = document.getElementById('results');
  if (!items || items.length === 0) {
    el.innerHTML = `<div class="search-empty">没有找到结果</div>`;
    return;
  }

  el.innerHTML = items.map((it) => {
    const title = highlight(it.title, q);
    const snippet = highlight(it.snippet || '', q);
    const meta = escapeHtml(fmtMeta(it));
    const url = it.source_url ? escapeHtml(it.source_url) : '';
    const link = url ? `<a class="search-item-link" href="${url}" target="_blank" rel="noopener">原文</a>` : '';
    const detailHref = `detail.html?source_table=${encodeURIComponent(it.source_table)}&id=${encodeURIComponent(it.id)}&q=${encodeURIComponent(q || '')}`;
    const detailLink = `<a class="search-item-link" href="${detailHref}">详情</a>`;
    
    // 生成唯一ID用于气泡框
    const popoverId = `summary-popover-${it.source_table}-${it.id}`;
    
    return `
      <div class="search-item" data-source-table="${escapeHtml(it.source_table)}" data-id="${it.id}">
        <div class="search-item-title">${title}</div>
        <div class="search-item-meta">
          ${meta} ${detailLink} ${link}
          <button class="ai-summary-btn" onclick="toggleSummary('${escapeHtml(it.source_table)}', ${it.id}, '${popoverId}', this)" title="AI智能总结">
            <i class="fa-solid fa-wand-magic-sparkles"></i>
            <span>AI总结</span>
          </button>
        </div>
        <div class="search-item-snippet">${snippet}</div>
        
        <!-- AI总结气泡框 -->
        <div id="${popoverId}" class="ai-summary-popover" style="display: none;">
          <div class="ai-summary-header">
            <i class="fa-solid fa-robot"></i>
            <span>AI智能总结</span>
            <button class="ai-summary-close" onclick="closeSummaryPopover('${popoverId}')">
              <i class="fa-solid fa-times"></i>
            </button>
          </div>
          <div class="ai-summary-content">
            <div class="ai-summary-loading">
              <i class="fa-solid fa-circle-notch fa-spin"></i>
              <span>正在分析新闻内容...</span>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

// 切换总结气泡框显示/隐藏
async function toggleSummary(sourceTable, id, popoverId, btnElement) {
  console.log(`[AI总结] 点击按钮: sourceTable=${sourceTable}, id=${id}, popoverId=${popoverId}`);
  
  const popover = document.getElementById(popoverId);
  
  if (!popover) {
    console.error(`[AI总结] 错误: 找不到气泡框元素 ${popoverId}`);
    return;
  }
  
  // 如果当前气泡已显示，则关闭
  if (popover.style.display === 'block') {
    console.log('[AI总结] 气泡框已显示，关闭它');
    closeSummaryPopover(popoverId);
    return;
  }
  
  // 关闭其他已打开的气泡
  if (activeSummaryPopover && activeSummaryPopover !== popover) {
    console.log('[AI总结] 关闭其他已打开的气泡框');
    activeSummaryPopover.style.display = 'none';
  }
  
  // 显示当前气泡
  popover.style.display = 'block';
  activeSummaryPopover = popover;
  console.log('[AI总结] 气泡框已显示');
  
  // 获取总结内容
  const contentDiv = popover.querySelector('.ai-summary-content');
  
  try {
    console.log(`[AI总结] 发送请求到: ${API_BASE_URL}/summarize`);
    console.log(`[AI总结] 请求参数:`, { source_table: sourceTable, id: id });
    
    const response = await fetch(`${API_BASE_URL}/summarize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_table: sourceTable,
        id: id
      })
    });
    
    console.log(`[AI总结] 收到响应: status=${response.status}`);
    
    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[AI总结] HTTP错误: ${response.status}, 详情: ${errorText}`);
      throw new Error(`HTTP ${response.status}: ${errorText}`);
    }
    
    const data = await response.json();
    console.log(`[AI总结] 响应数据:`, data);
    
    // 将Markdown转换为HTML并显示
    contentDiv.innerHTML = markdownToHtml(data.summary);
    console.log('[AI总结] 总结内容已显示');
    
  } catch (error) {
    console.error(`[AI总结] 错误:`, error);
    contentDiv.innerHTML = `
      <div class="ai-summary-error">
        <i class="fa-solid fa-exclamation-circle"></i>
        <span>生成总结失败：${error.message}</span>
      </div>
    `;
  }
}

// 关闭总结气泡框
function closeSummaryPopover(popoverId) {
  const popover = document.getElementById(popoverId);
  if (popover) {
    popover.style.display = 'none';
    if (activeSummaryPopover === popover) {
      activeSummaryPopover = null;
    }
  }
}

// 简单的Markdown转HTML函数
function markdownToHtml(markdown) {
  if (!markdown) return '';
  
  return markdown
    // 处理加粗 **text**
    .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    // 处理斜体 *text*
    .replace(/\*(.*?)\*/g, '<em>$1</em>')
    // 处理换行
    .replace(/\n/g, '<br>');
}

// 点击页面其他地方关闭气泡框
document.addEventListener('click', function(e) {
  if (activeSummaryPopover && !e.target.closest('.ai-summary-popover') && !e.target.closest('.ai-summary-btn')) {
    activeSummaryPopover.style.display = 'none';
    activeSummaryPopover = null;
  }
});

async function doSearch(page) {
  const q = document.getElementById('q').value.trim();
  const mode = document.getElementById('mode').value;
  const source = document.getElementById('source').value;
  const unit = document.getElementById('unit').value.trim();
  const start_date = document.getElementById('start_date').value || null;
  const end_date = document.getElementById('end_date').value || null;
  const sort = document.getElementById('sort').value;

  const status = document.getElementById('search-status');
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');
  const pageIndicator = document.getElementById('page-indicator');

  if (!q) {
    status.textContent = '请输入关键词开始检索';
    renderResults([], q);
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    return;
  }

  status.textContent = '检索中…';
  prevBtn.disabled = true;
  nextBtn.disabled = true;

  try {
    const body = {
      q,
      mode,
      source,
      unit: unit || null,
      start_date,
      end_date,
      sort,
      page,
      page_size: pageSize,
    };

    const resp = await fetch(`${API_BASE_URL}/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      const t = await resp.text();
      throw new Error(t || `HTTP ${resp.status}`);
    }

    const data = await resp.json();
    lastTotal = data.total || 0;
    currentPage = data.page || page;
    lastQuery = q;

    const from = lastTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const to = Math.min(currentPage * pageSize, lastTotal);
    status.textContent = `共 ${lastTotal} 条，当前显示 ${from}-${to}`;
    pageIndicator.textContent = `第 ${currentPage} 页`;

    renderResults(data.items || [], q);

    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage * pageSize >= lastTotal;
  } catch (e) {
    status.textContent = `检索失败：${e.message || e}`;
    renderResults([], lastQuery);
  }
}

function bind() {
  const form = document.getElementById('search-form');
  const prevBtn = document.getElementById('prev-page');
  const nextBtn = document.getElementById('next-page');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    currentPage = 1;
    doSearch(currentPage);
  });

  prevBtn.addEventListener('click', () => {
    if (currentPage > 1) doSearch(currentPage - 1);
  });

  nextBtn.addEventListener('click', () => {
    doSearch(currentPage + 1);
  });

  // 轻量体验：切换筛选条件自动从第一页重新检索
  ['mode', 'source', 'sort', 'start_date', 'end_date'].forEach((id) => {
    const el = document.getElementById(id);
    el.addEventListener('change', () => {
      currentPage = 1;
      doSearch(currentPage);
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  bind();

  // 支持 URL 传参：?q=xxx
  const params = new URLSearchParams(location.search);
  const q = params.get('q');
  if (q) {
    document.getElementById('q').value = q;
    doSearch(1);
  }
});

