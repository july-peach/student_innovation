const API_BASE_URL = 'http://localhost:8002';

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
  let tokens = kw.replace(/\u3000/g, ' ').split(/\s+/).map(s => s.trim()).filter(Boolean);
  tokens = Array.from(new Set(tokens)).slice(0, 6);
  if (tokens.length === 0) return raw;
  tokens.sort((a, b) => b.length - a.length);
  const escapedTokens = tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
  return raw.replace(re, (m) => `<span class="search-hl">${m}</span>`);
}

function fmtMeta(data) {
  const parts = [];
  if (data.publish_time && data.publish_time !== '无') parts.push(data.publish_time);
  if (data.unit && data.unit !== '无') parts.push(data.unit);
  if (data.author && data.author !== '无') parts.push(data.author);
  const map = { news_hdyw: '华电要闻', news_xysx: '校园时讯' };
  parts.push(map[data.source_table] || data.source_table);
  return parts.join(' · ');
}

async function loadDetail() {
  const params = new URLSearchParams(location.search);
  const source_table = params.get('source_table') || '';
  const id = parseInt(params.get('id') || '0', 10);
  const q = params.get('q') || '';

  const titleEl = document.getElementById('detail-title');
  const metaEl = document.getElementById('detail-meta');
  const contentEl = document.getElementById('detail-content');
  const openOriginal = document.getElementById('open-original');
  const backToSearch = document.getElementById('back-to-search');

  if (q) {
    backToSearch.href = `search.html?q=${encodeURIComponent(q)}`;
  }

  if (!source_table || !id) {
    titleEl.textContent = '参数错误：缺少 source_table 或 id';
    return;
  }

  try {
    const resp = await fetch(`${API_BASE_URL}/news-detail`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_table, id }),
    });
    if (!resp.ok) {
      const t = await resp.text();
      throw new Error(t || `HTTP ${resp.status}`);
    }
    const data = await resp.json();

    titleEl.innerHTML = highlight(data.title || '', q);
    metaEl.textContent = fmtMeta(data);

    const rawContent = String(data.content || '');
    // 保留换行：转成 <br>
    contentEl.innerHTML = highlight(rawContent, q).replace(/\n/g, '<br>');

    if (data.source_url) {
      openOriginal.href = data.source_url;
      openOriginal.style.display = '';
    }
  } catch (e) {
    titleEl.textContent = '加载失败';
    metaEl.textContent = e.message || String(e);
    contentEl.innerHTML = '';
  }
}

document.addEventListener('DOMContentLoaded', loadDetail);

