'use strict';

async function showHomeSections() {
  const status = document.getElementById('home-sections-status');
  const section = document.getElementById('home-sections');
  try {
    const response = await fetch('/site-sections.json', { credentials: 'omit' });
    if (!response.ok) throw new Error('栏目加载失败');
    const { visible } = await response.json();
    const allowed = new Set(visible);
    let count = 0;
    for (const card of section.querySelectorAll('[data-section]')) {
      card.hidden = !allowed.has(card.dataset.section);
      if (!card.hidden) count++;
    }
    section.hidden = count === 0;
    status.hidden = true;
  } catch {
    status.textContent = '暂时无法加载栏目，请刷新重试。';
    status.hidden = false;
  }
}

void showHomeSections();
