(() => {
  const KEY = 'warung-mobile-snapshot-v1';
  const TTL = 24 * 60 * 60 * 1000;
  const fmt = value => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value) || 0);
  const snapshot = (() => {
    try {
      const item = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!item || item.version !== 1 || !item.savedAt || item.expiresAt <= Date.now() || item.expiresAt - item.savedAt > TTL || !Array.isArray(item.products)) return null;
      return item;
    } catch { return null; }
  })();
  const snapshotEl = document.querySelector('#snapshot');
  const emptyEl = document.querySelector('#empty');
  const productsEl = document.querySelector('#products');
  const searchEl = document.querySelector('#search');
  const render = () => {
    if (!snapshot) return;
    snapshotEl.classList.remove('hidden'); emptyEl.classList.add('hidden');
    document.querySelector('#saved-at').textContent = `Pembaruan terakhir: ${new Date(snapshot.savedAt).toLocaleString('id-ID')}. Data bisa berubah.`;
    document.querySelector('#revenue').textContent = fmt(snapshot.summary?.gross_revenue || 0);
    document.querySelector('#transactions').textContent = String(snapshot.summary?.transaction_count || 0);
    const query = (searchEl.value || '').trim().toLocaleLowerCase('id-ID');
    const products = snapshot.products.filter(product => !query || product.name.toLocaleLowerCase('id-ID').includes(query) || String(product.barcode || '').includes(query)).slice(0, 150);
    productsEl.innerHTML = products.length ? products.map(product => `<li><div><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.barcode || 'Tanpa barcode')} · ${escapeHtml(product.unit)}</span></div><strong>${fmt(product.sell_price)}<br><span>Stok ${Number(product.stock_qty).toLocaleString('id-ID')}</span></strong></li>`).join('') : '<li class="empty">Barang tidak ditemukan.</li>';
  };
  const escapeHtml = value => String(value).replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
  searchEl.addEventListener('input', render);
  document.querySelector('#clear').addEventListener('click', () => { localStorage.removeItem(KEY); location.reload(); });
  render();
})();
