interface DatabaseSearchListing {
  supplier: string;
  supplier_pn: string | null;
  unit_price: number | null;
  stock_qty: number | null;
  min_order_qty: number | null;
  lead_time_days: number | null;
  image_url: string | null;
  product_url: string | null;
}

interface DatabaseSearchItem {
  id: string;
  mpn: string | null;
  manufacturer: string | null;
  description: string | null;
  category: string | null;
  datasheet_url: string | null;
  image_url: string | null;
  distance: number | null;
  listings: DatabaseSearchListing[];
}

interface DatabaseSearchResponse {
  results: DatabaseSearchItem[];
  count: number;
}

interface PartOption {
  provider: string;
  title: string;
  manufacturer: string | null;
  manufacturer_part_number: string | null;
  supplier_part_number: string | null;
  unit_price: number | null;
  min_order_qty: number | null;
  price_currency: string | null;
  in_stock_quantity: number | null;
  datasheet_url: string | null;
  product_url: string | null;
  image_url: string | null;
}

interface OrderItem {
  slot_key: string;
  component_type: string;
  specs: Record<string, string>;
  part: PartOption;
}

interface Recommendation {
  component_id: string;
  rank: number;
  reason: string;
}

interface RecommendResponse {
  summary: string | null;
  recommendations: Recommendation[];
}

const ORDER_KEY = 'cirqet_order';
const PROVIDER_LABELS: Record<string, string> = {
  digikey: 'DigiKey',
  mouser: 'Mouser',
  element14: 'Farnell',
  adafruit: 'Adafruit',
};

const form = document.getElementById('search-form') as HTMLFormElement;
const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement;
const btnText = submitBtn.querySelector('.btn-text') as HTMLSpanElement;
const spinner = submitBtn.querySelector('.spinner') as HTMLSpanElement;
const formMessage = document.getElementById('form-message') as HTMLSpanElement;
const resultsSection = document.getElementById('results') as HTMLElement;
const resultsList = document.getElementById('results-list') as HTMLElement;
const resultsCount = document.getElementById('results-count') as HTMLSpanElement;
const resultsPlural = document.getElementById('results-plural') as HTMLSpanElement;
const recommendBtn = document.getElementById('recommend-btn') as HTMLButtonElement;
const recommendBtnText = recommendBtn.querySelector('.btn-text') as HTMLSpanElement;
const recommendSpinner = recommendBtn.querySelector('.spinner') as HTMLSpanElement;
const recommendPanel = document.getElementById('recommend-panel') as HTMLElement;
const cartBar = document.getElementById('cart-bar') as HTMLElement;
const cartCountText = document.getElementById('cart-count-text') as HTMLSpanElement;

// State
let lastResults: DatabaseSearchItem[] = [];
let lastConstraints: {
  query: string;
  max_price: number | null;
  min_stock: number | null;
  urgency: string;
} = {
  query: '',
  max_price: null,
  min_stock: null,
  urgency: 'standard',
};
let recommendations: Map<string, Recommendation> = new Map();

// Cart helpers
function loadCart(): OrderItem[] {
  try {
    const raw = localStorage.getItem(ORDER_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCart(items: OrderItem[]) {
  localStorage.setItem(ORDER_KEY, JSON.stringify(items));
}

function slotKeyFor(item: DatabaseSearchItem, listing: DatabaseSearchListing): string {
  return `db:${item.id}:${listing.supplier}:${listing.supplier_pn ?? ''}`;
}

function listingToPart(item: DatabaseSearchItem, listing: DatabaseSearchListing): PartOption {
  return {
    provider: listing.supplier,
    title: item.description || item.mpn || 'Unknown component',
    manufacturer: item.manufacturer,
    manufacturer_part_number: item.mpn,
    supplier_part_number: listing.supplier_pn,
    unit_price: listing.unit_price,
    min_order_qty: listing.min_order_qty,
    price_currency: null,
    in_stock_quantity: listing.stock_qty,
    datasheet_url: item.datasheet_url,
    product_url: listing.product_url,
    image_url: listing.image_url ?? item.image_url,
  };
}

function isInCart(slotKey: string): boolean {
  return loadCart().some(o => o.slot_key === slotKey);
}

function toggleInCart(item: DatabaseSearchItem, listing: DatabaseSearchListing, on: boolean) {
  const slotKey = slotKeyFor(item, listing);
  const cart = loadCart();
  const idx = cart.findIndex(o => o.slot_key === slotKey);
  if (on && idx === -1) {
    cart.push({
      slot_key: slotKey,
      component_type: item.mpn || item.description || 'Component',
      specs: {},
      part: listingToPart(item, listing),
    });
  } else if (!on && idx !== -1) {
    cart.splice(idx, 1);
  }
  saveCart(cart);
  updateCartBar();
}

function updateCartBar() {
  const count = loadCart().length;
  if (count === 0) {
    cartBar.classList.add('hidden');
  } else {
    cartBar.classList.remove('hidden');
    cartCountText.textContent = `${count} selected`;
  }
}

// Formatting
function escapeHtml(s: string | null | undefined): string {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtPrice(v: number | null): string {
  if (v == null) return '—';
  return `$${v.toFixed(v < 1 ? 4 : 2)}`;
}

function fmtStock(v: number | null): string {
  if (v == null) return '<span class="pill dim">unknown</span>';
  if (v < 0) return '<span class="pill warn" title="Supplier reported a non-stocked sentinel">non-stocked</span>';
  if (v === 0) return '<span class="pill warn">out of stock</span>';
  return v.toLocaleString();
}

function fmtInt(v: number | null): string {
  return v == null ? '—' : v.toLocaleString();
}

function setLoading(loading: boolean) {
  submitBtn.disabled = loading;
  btnText.textContent = loading ? 'Searching…' : 'Search components';
  spinner.classList.toggle('hidden', !loading);
}

function setRecommendLoading(loading: boolean) {
  recommendBtn.disabled = loading;
  recommendBtnText.textContent = loading ? 'Thinking…' : '✨ Get AI recommendation';
  recommendSpinner.classList.toggle('hidden', !loading);
}

function showMessage(text: string, isError: boolean) {
  formMessage.textContent = text;
  formMessage.className = `form-message ${isError ? 'form-message--error' : 'form-message--success'}`;
  formMessage.classList.remove('hidden');
}

function clearMessage() {
  formMessage.classList.add('hidden');
}

// Rendering
function renderListing(item: DatabaseSearchItem, l: DatabaseSearchListing, isBest: boolean): string {
  const slotKey = slotKeyFor(item, l);
  const checked = isInCart(slotKey);
  const label = PROVIDER_LABELS[l.supplier] || l.supplier;
  const buyLink = l.product_url
    ? `<a href="${escapeHtml(l.product_url)}" target="_blank" rel="noopener" class="buy-link">Buy ↗</a>`
    : '<span class="pill dim">no link</span>';

  return `
    <tr data-slot="${escapeHtml(slotKey)}"${checked ? ' class="in-cart"' : (isBest ? ' class="best"' : '')}>
      <td class="pick-col">
        <input type="checkbox" data-pick
          data-component-id="${escapeHtml(item.id)}"
          data-supplier="${escapeHtml(l.supplier)}"
          data-supplier-pn="${escapeHtml(l.supplier_pn ?? '')}"
          ${checked ? 'checked' : ''}
          aria-label="Select for order">
      </td>
      <td>${escapeHtml(label)}</td>
      <td><code>${escapeHtml(l.supplier_pn ?? '')}</code></td>
      <td class="num">${fmtPrice(l.unit_price)}</td>
      <td class="num">${fmtStock(l.stock_qty)}</td>
      <td class="num">${fmtInt(l.min_order_qty)}</td>
      <td>${buyLink}</td>
    </tr>
  `;
}

function renderCard(item: DatabaseSearchItem): string {
  const hasImage = !!item.image_url;
  const recommended = recommendations.get(item.id);
  const thumb = hasImage
    ? `<a class="thumb" href="${escapeHtml(item.image_url)}" target="_blank" rel="noopener">
         <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.mpn ?? '')}" loading="lazy" referrerpolicy="no-referrer">
       </a>`
    : '';

  const listingsRows = item.listings.map((l, i) => renderListing(item, l, i === 0)).join('');
  const listingsTable = item.listings.length
    ? `<table class="listings-table">
         <thead>
           <tr>
             <th class="pick-col"></th>
             <th>Supplier</th><th>Supplier PN</th>
             <th class="num">Unit Price</th><th class="num">Stock</th><th class="num">MOQ</th>
             <th>Purchase</th>
           </tr>
         </thead>
         <tbody>${listingsRows}</tbody>
       </table>`
    : '<p class="desc">No supplier listings available.</p>';

  const datasheet = item.datasheet_url
    ? `<a href="${escapeHtml(item.datasheet_url)}" target="_blank" rel="noopener">datasheet</a>`
    : '<span class="pill dim">no datasheet</span>';

  const recBadge = recommended
    ? `<span class="recommend-badge">✨ Pick #${recommended.rank}</span>`
    : '';

  return `
    <article class="search-card${hasImage ? '' : ' no-image'}${recommended ? ' recommended' : ''}" data-component-id="${escapeHtml(item.id)}">
      ${thumb}
      <div class="body">
        <h3>${escapeHtml(item.mpn ?? 'Unknown')} <span class="mfr">· ${escapeHtml(item.manufacturer ?? '')}</span></h3>
        <div class="meta-row">
          <span class="pill">${escapeHtml(item.category ?? 'uncategorized')}</span>
          ${datasheet}
          ${recBadge}
          ${item.distance != null ? `<span class="pill dim" title="Lower = closer match">match ${(1 - item.distance).toFixed(3)}</span>` : ''}
        </div>
        <p class="desc">${escapeHtml(item.description ?? '')}</p>
        ${recommended ? `<p class="desc"><strong>Why:</strong> ${escapeHtml(recommended.reason)}</p>` : ''}
        ${listingsTable}
      </div>
    </article>
  `;
}

function renderResults(items: DatabaseSearchItem[]) {
  resultsCount.textContent = String(items.length);
  resultsPlural.textContent = items.length === 1 ? '' : 'es';

  if (!items.length) {
    resultsList.innerHTML = `
      <div class="empty-state">
        No in-stock components matched. Try loosening the price/stock filters or rephrasing.
      </div>
    `;
    recommendBtn.classList.add('hidden');
  } else {
    resultsList.innerHTML = items.map(renderCard).join('');
    recommendBtn.classList.remove('hidden');
  }
  resultsSection.classList.remove('hidden');
}

function renderRecommendPanel(resp: RecommendResponse, results: DatabaseSearchItem[]) {
  if (!resp.recommendations.length && !resp.summary) {
    recommendPanel.classList.add('hidden');
    return;
  }

  const idToItem = new Map(results.map(r => [r.id, r]));
  const sorted = [...resp.recommendations].sort((a, b) => a.rank - b.rank);

  const itemsHtml = sorted.map(r => {
    const item = idToItem.get(r.component_id);
    if (!item) return '';
    const label = item.mpn || item.description || 'Component';
    return `<li><strong>#${r.rank} ${escapeHtml(label)}</strong> · ${escapeHtml(item.manufacturer ?? '')} — ${escapeHtml(r.reason)}</li>`;
  }).join('');

  recommendPanel.innerHTML = `
    <h3>✨ Recommendation</h3>
    ${resp.summary ? `<p class="summary">${escapeHtml(resp.summary)}</p>` : ''}
    ${itemsHtml ? `<ol>${itemsHtml}</ol>` : ''}
  `;
  recommendPanel.classList.remove('hidden');
}

// Wire up checkbox click handler (event delegation)
resultsList.addEventListener('change', (e) => {
  const target = e.target as HTMLInputElement;
  if (!target.matches('input[data-pick]')) return;
  const componentId = target.getAttribute('data-component-id') ?? '';
  const supplier = target.getAttribute('data-supplier') ?? '';
  const supplierPn = target.getAttribute('data-supplier-pn') ?? '';
  const item = lastResults.find(r => r.id === componentId);
  if (!item) return;
  const listing = item.listings.find(l => l.supplier === supplier && (l.supplier_pn ?? '') === supplierPn);
  if (!listing) return;
  toggleInCart(item, listing, target.checked);

  const row = target.closest('tr');
  if (row) row.classList.toggle('in-cart', target.checked);
});

// Submit handler
async function handleSubmit(e: Event) {
  e.preventDefault();
  clearMessage();
  recommendPanel.classList.add('hidden');
  recommendations.clear();

  const fd = new FormData(form);
  const query = String(fd.get('query') ?? '').trim();
  if (query.length < 2) {
    showMessage('Please describe what you are looking for.', true);
    return;
  }

  const urgency = String(fd.get('urgency') ?? 'standard') || 'standard';
  const body: Record<string, unknown> = {
    query,
    limit: Number(fd.get('limit') ?? 10),
    urgency,
  };
  const category = String(fd.get('category') ?? '').trim();
  if (category) body.category = category;
  const maxPriceStr = String(fd.get('max_price') ?? '').trim();
  const maxPrice = maxPriceStr ? Number(maxPriceStr) : null;
  if (maxPrice != null && !Number.isNaN(maxPrice)) body.max_price = maxPrice;
  const minStockStr = String(fd.get('min_stock') ?? '').trim();
  const minStock = minStockStr ? Number(minStockStr) : null;
  if (minStock != null && !Number.isNaN(minStock)) body.min_stock = minStock;

  setLoading(true);
  try {
    const resp = await fetch('/api/search/database', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const detail = await resp.text();
      throw new Error(`${resp.status}: ${detail.slice(0, 240)}`);
    }
    const data: DatabaseSearchResponse = await resp.json();
    lastResults = data.results;
    lastConstraints = { query, max_price: maxPrice, min_stock: minStock, urgency };
    renderResults(data.results);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Search failed';
    showMessage(msg, true);
  } finally {
    setLoading(false);
  }
}

// Recommend handler
async function handleRecommend() {
  if (!lastResults.length) return;
  setRecommendLoading(true);
  try {
    const body: Record<string, unknown> = {
      query: lastConstraints.query,
      urgency: lastConstraints.urgency,
      results: lastResults,
    };
    if (lastConstraints.max_price != null) body.max_price = lastConstraints.max_price;
    if (lastConstraints.min_stock != null) body.min_stock = lastConstraints.min_stock;

    const resp = await fetch('/api/search/database/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const detail = await resp.text();
      throw new Error(`${resp.status}: ${detail.slice(0, 240)}`);
    }
    const data: RecommendResponse = await resp.json();
    recommendations = new Map(data.recommendations.map(r => [r.component_id, r]));
    renderRecommendPanel(data, lastResults);
    // Reorder: recommended picks first (in rank order), then everything else
    // in original order.
    lastResults = [...lastResults].sort((a, b) => {
      const ra = recommendations.get(a.id)?.rank ?? Infinity;
      const rb = recommendations.get(b.id)?.rank ?? Infinity;
      return ra - rb;
    });
    resultsList.innerHTML = lastResults.map(renderCard).join('');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Recommendation failed';
    showMessage(msg, true);
  } finally {
    setRecommendLoading(false);
  }
}

form.addEventListener('submit', handleSubmit);
recommendBtn.addEventListener('click', handleRecommend);

// Initialize cart on page load (cart persists across navigations)
updateCartBar();
