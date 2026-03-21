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

const PROVIDER_LABELS: Record<string, string> = {
  digikey: 'DigiKey',
  mouser: 'Mouser',
  element14: 'Farnell',
  adafruit: 'Adafruit',
};

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(items: OrderItem[]) {
  const tbody = document.getElementById('order-tbody') as HTMLTableSectionElement;
  const tableWrap = document.getElementById('order-table-wrap') as HTMLElement;
  const subtitle = document.getElementById('order-subtitle') as HTMLElement;

  subtitle.textContent = `${items.length} part${items.length > 1 ? 's' : ''} — click supplier links to purchase.`;
  tableWrap.classList.remove('hidden');

  // Sort by slot index so same-component items are always contiguous
  const sorted = [...items].sort((a, b) => {
    const ai = parseInt(a.slot_key.split(':')[0], 10);
    const bi = parseInt(b.slot_key.split(':')[0], 10);
    return ai - bi;
  });

  // Group by component_type to show a divider row between different components
  let lastType = '';

  tbody.innerHTML = sorted.map(item => {
    const { part, component_type, specs } = item;
    const specsText = Object.entries(specs).map(([k, v]) => `${k}: ${v}`).join(', ');
    const label = PROVIDER_LABELS[part.provider] || part.provider;
    const moq = part.min_order_qty ?? 1;
    let price: string;
    let priceNote = '';
    if (part.unit_price == null || part.unit_price < 0.01) {
      price = '—';
    } else if (moq > 1) {
      price = `$${(part.unit_price * moq).toFixed(2)}`;
      priceNote = `<br><span class="price-note">Min. ${moq} · $${part.unit_price.toFixed(2)}/ea</span>`;
    } else {
      price = `$${part.unit_price.toFixed(2)}`;
    }
    const stock = part.in_stock_quantity != null
      ? part.in_stock_quantity.toLocaleString()
      : '—';
    const stockClass = (part.in_stock_quantity ?? 0) > 0 ? 'stock-ok' : 'stock-low';
    const mpn = part.manufacturer_part_number || '—';
    const title = part.title.length > 70 ? part.title.slice(0, 67) + '…' : part.title;

    const divider = component_type !== lastType
      ? `<tr class="component-divider"><td colspan="6"><span>${escapeHtml(component_type)}</span>${specsText ? ` <span class="divider-specs">${escapeHtml(specsText)}</span>` : ''}</td></tr>`
      : '';
    lastType = component_type;

    return `${divider}
      <tr class="order-row">
        <td class="cell-desc">${escapeHtml(title)}</td>
        <td><span class="provider-badge provider--${escapeHtml(part.provider)}">${escapeHtml(label)}</span></td>
        <td class="cell-mpn"><code>${escapeHtml(mpn)}</code></td>
        <td class="cell-price">${escapeHtml(price)}${priceNote}</td>
        <td class="cell-stock ${stockClass}">${escapeHtml(stock)}</td>
        <td class="cell-links">
          <div class="cell-links-inner">
            ${part.datasheet_url ? `<a href="${escapeHtml(part.datasheet_url)}" target="_blank" rel="noopener" class="tbl-link">PDF</a>` : ''}
            ${part.product_url ? `<a href="${escapeHtml(part.product_url)}" target="_blank" rel="noopener" class="tbl-link tbl-link--buy">Buy ↗</a>` : '—'}
          </div>
        </td>
      </tr>`;
  }).join('');
}

// Load from localStorage
const raw = localStorage.getItem('cirqet_order');
const items: OrderItem[] = raw ? JSON.parse(raw) : [];

const emptyEl = document.getElementById('order-empty') as HTMLElement;

if (items.length === 0) {
  emptyEl.classList.remove('hidden');
} else {
  render(items);
}

// Print button
document.getElementById('print-btn')?.addEventListener('click', () => window.print());
