'use strict';

async function loadGallery() {
  const status = document.getElementById('gallery-status');
  try {
    const response = await fetch('data.json', { credentials: 'omit' });
    if (!response.ok) throw new Error('加载图库失败');
    const { items } = await response.json();
    const posters = document.getElementById('posters');
    for (const photo of items) {
      const figure = document.createElement('figure');
      const link = document.createElement('a');
      const image = document.createElement('img');
      const caption = document.createElement('figcaption');
      link.href = photo.url;
      image.src = photo.preview;
      image.alt = photo.title;
      image.loading = posters.childElementCount < 3 ? 'eager' : 'lazy';
      image.decoding = 'async';
      caption.textContent = photo.title;
      link.append(image);
      figure.append(link, caption);
      posters.append(figure);
    }
    status.textContent = items.length ? '' : '图库暂时没有图片。';
    status.hidden = items.length > 0;
  } catch {
    status.textContent = '暂时无法加载图库，请刷新重试。';
  }
}

void loadGallery();
