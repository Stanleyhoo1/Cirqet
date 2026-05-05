// ── Types ─────────────────────────────────────────────────────────────────────

interface ComponentItem {
  type: string;
  specs: Record<string, string>;
  required: boolean;
  inferred: boolean;
  role: string | null;
  quantity: number;
}

interface BuildComponentsResponse {
  components: ComponentItem[];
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

interface ComponentBuild {
  component_type: string;
  specs: Record<string, string>;
  required: boolean;
  role: string | null;
  quantity: number;
  selected: PartOption | null;
  alternatives: PartOption[];
  selection_reason: string | null;
}

interface FindPartsResponse {
  build: ComponentBuild[];
  errors: string[];
}

interface OrderItem {
  slot_key: string;
  component_type: string;
  specs: Record<string, string>;
  part: PartOption;
}

// ── State ─────────────────────────────────────────────────────────────────────

let componentList: ComponentItem[] = [];
let buildResult: ComponentBuild[] = [];
let currentUrgency: 'urgent' | 'standard' | 'flexible' = 'standard';
let currentBulkPurchase = false;

// Registry: slot_key → OrderItem (populated each renderBuild)
const partRegistry = new Map<string, OrderItem>();
// Which keys are in the order
const orderKeys = new Set<string>();

// ── DOM refs ──────────────────────────────────────────────────────────────────

const form = document.getElementById('build-form') as HTMLFormElement;
const submitBtn = document.getElementById('submit-btn') as HTMLButtonElement;
const btnText = submitBtn.querySelector('.btn-text') as HTMLSpanElement;
const spinner = submitBtn.querySelector('.spinner') as HTMLSpanElement;
const formMessage = document.getElementById('form-message') as HTMLSpanElement;
const resultsSection = document.getElementById('results') as HTMLElement;
const componentsList = document.getElementById('components-list') as HTMLUListElement;
const addInput = document.getElementById('add-component-input') as HTMLInputElement;
const addBtn = document.getElementById('add-component-btn') as HTMLButtonElement;
const proceedBtn = document.getElementById('proceed-btn') as HTMLButtonElement;
const proceedBtnText = proceedBtn.querySelector('.btn-text') as HTMLSpanElement;
const proceedSpinner = proceedBtn.querySelector('.spinner') as HTMLSpanElement;
const proceedMessage = document.getElementById('proceed-message') as HTMLSpanElement;
const buildSection = document.getElementById('build') as HTMLElement;
const buildSlotsEl = document.getElementById('build-slots') as HTMLElement;
const buildErrorsEl = document.getElementById('build-errors') as HTMLElement;
const orderBar = document.getElementById('order-bar') as HTMLElement;
const orderCountText = document.getElementById('order-count-text') as HTMLSpanElement;
const orderProceedBtn = document.getElementById('order-proceed-btn') as HTMLButtonElement;
const downloadCsvBtn = document.getElementById('download-csv-btn') as HTMLButtonElement;

// ── Utilities ─────────────────────────────────────────────────────────────────

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setLoading(loading: boolean) {
  submitBtn.disabled = loading;
  btnText.textContent = loading ? 'Analyzing project…' : 'Find My Components →';
  spinner.classList.toggle('hidden', !loading);
}

function showMessage(text: string, isError: boolean) {
  formMessage.textContent = text;
  formMessage.className = `form-message ${isError ? 'form-message--error' : 'form-message--success'}`;
}

function clearMessage() {
  formMessage.textContent = '';
  formMessage.className = 'form-message hidden';
}

// ── CSV download ──────────────────────────────────────────────────────────────

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function buildCsv(slots: ComponentBuild[]): string {
  const headers = [
    'Component',
    'Quantity',
    'Role',
    'Specs',
    'Required',
    'Provider',
    'Manufacturer',
    'MPN',
    'Supplier PN',
    'Unit Price',
    'Currency',
    'Min Order Qty',
    'In Stock',
    'Datasheet',
    'Image',
    'Selection Reason',
  ];
  const rows = slots.map(s => {
    const p = s.selected;
    const specsText = Object.entries(s.specs ?? {}).map(([k, v]) => `${k}: ${v}`).join('; ');
    return [
      s.component_type,
      s.quantity ?? 1,
      s.role ?? '',
      specsText,
      s.required ? 'yes' : 'no',
      p?.provider ?? '',
      p?.manufacturer ?? '',
      p?.manufacturer_part_number ?? '',
      p?.supplier_part_number ?? '',
      p?.unit_price ?? '',
      p?.price_currency ?? '',
      p?.min_order_qty ?? '',
      p?.in_stock_quantity ?? '',
      p?.datasheet_url ?? '',
      p?.image_url ?? '',
      s.selection_reason ?? '',
    ].map(csvCell).join(',');
  });
  return [headers.join(','), ...rows].join('\r\n');
}

function downloadBuildCsv() {
  if (buildResult.length === 0) return;
  const csv = buildCsv(buildResult);
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `cirqet-build-${ts}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

downloadCsvBtn.addEventListener('click', downloadBuildCsv);

// ── Component list rendering ───────────────────────────────────────────────────

function renderComponentRow(comp: ComponentItem, index: number): string {
  const specs = comp.specs ?? {};
  const specText = Object.entries(specs).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const requiredBadge = comp.required
    ? `<span class="badge badge--required">Required</span>`
    : `<span class="badge badge--optional">Optional</span>`;
  const inferredBadge = comp.inferred ? `<span class="badge badge--inferred">Inferred</span>` : '';
  const roleHtml = comp.role
    ? `<span class="component-row-role">${escapeHtml(comp.role)}</span>`
    : '';
  const qty = comp.quantity ?? 1;
  const qtyHtml = qty > 1 ? `<span class="component-row-qty">×${qty}</span>` : '';
  return `
    <li class="component-row">
      <span class="component-row-bullet">—</span>
      <div class="component-row-body">
        <span class="component-row-name">${escapeHtml(comp.type)}${qtyHtml}</span>
        ${roleHtml}
        ${specText ? `<span class="component-row-specs">${escapeHtml(specText)}</span>` : ''}
      </div>
      <div class="component-row-badges">${requiredBadge}${inferredBadge}</div>
      <button class="remove-btn" data-index="${index}" title="Remove">×</button>
    </li>`;
}

function renderList() {
  if (componentList.length === 0) {
    componentsList.innerHTML = `<li class="empty-list">No components yet. Add one below.</li>`;
  } else {
    componentsList.innerHTML = componentList.map(renderComponentRow).join('');
    componentsList.querySelectorAll<HTMLButtonElement>('.remove-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        componentList.splice(parseInt(btn.dataset.index ?? '0', 10), 1);
        renderList();
      });
    });
  }
  proceedBtn.disabled = componentList.length === 0;
}

// ── Add component ─────────────────────────────────────────────────────────────

function addComponent() {
  const name = addInput.value.trim();
  if (!name) return;
  componentList.push({ type: name, specs: {}, required: false, inferred: false, role: null, quantity: 1 });
  addInput.value = '';
  renderList();
  addInput.focus();
}

addBtn.addEventListener('click', addComponent);
addInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); addComponent(); }
});

// ── Order state ───────────────────────────────────────────────────────────────

function slotKey(slotIdx: number, part: PartOption): string {
  const id = part.supplier_part_number || part.manufacturer_part_number || part.title.slice(0, 40);
  return `${slotIdx}:${part.provider}:${id}`;
}

function updateOrderBar() {
  const count = orderKeys.size;
  orderBar.classList.toggle('hidden', buildResult.length === 0);
  orderCountText.textContent = count === 0
    ? 'Select parts above to add them to your order'
    : `${count} part${count > 1 ? 's' : ''} selected`;
  orderProceedBtn.disabled = count === 0;
}

function toggleOrderItem(key: string) {
  if (orderKeys.has(key)) {
    orderKeys.delete(key);
  } else {
    orderKeys.add(key);
  }
  // Update just the button
  const btn = buildSlotsEl.querySelector<HTMLButtonElement>(`[data-order-key]`);
  buildSlotsEl.querySelectorAll<HTMLButtonElement>('[data-order-key]').forEach(b => {
    if (b.dataset.orderKey === key) {
      const inOrder = orderKeys.has(key);
      b.textContent = inOrder ? '✓ In order' : '+ Add to order';
      b.classList.toggle('order-btn--active', inOrder);
    }
  });
  updateOrderBar();
}

orderProceedBtn.addEventListener('click', () => {
  const items: OrderItem[] = [];
  orderKeys.forEach(key => {
    const item = partRegistry.get(key);
    if (item) items.push(item);
  });
  localStorage.setItem('cirqet_order', JSON.stringify(items));
  window.location.href = '/order.html';
});

// ── Build rendering ───────────────────────────────────────────────────────────

const PROVIDER_LABELS: Record<string, string> = {
  digikey: 'DigiKey',
  mouser: 'Mouser',
  element14: 'Farnell',
  adafruit: 'Adafruit',
};

function renderPartCard(part: PartOption, slotIdx: number, slot: ComponentBuild, isSelected: boolean, altIdx?: number): string {
  const label = PROVIDER_LABELS[part.provider] || part.provider;
  const moq = part.min_order_qty ?? 1;
  const currency = part.price_currency || 'USD';
  let price: string;
  let priceNote: string = '';
  if (part.unit_price == null || part.unit_price < 0.01) {
    price = 'Price N/A';
  } else if (moq > 1) {
    const total = part.unit_price * moq;
    price = `$${total.toFixed(2)} ${currency}`;
    priceNote = `Min. ${moq} units · $${part.unit_price.toFixed(2)}/ea`;
  } else {
    price = `$${part.unit_price.toFixed(2)} ${currency}`;
  }
  const stock = part.in_stock_quantity != null
    ? `${part.in_stock_quantity.toLocaleString()} in stock`
    : 'Stock unknown';
  const stockClass = (part.in_stock_quantity ?? 0) > 0 ? 'stock--ok' : 'stock--low';
  const mpn = part.manufacturer_part_number || '';
  const mfr = part.manufacturer || '';
  const title = part.title.length > 90 ? part.title.slice(0, 87) + '…' : part.title;

  const key = slotKey(slotIdx, part);

  // Register in partRegistry
  partRegistry.set(key, { slot_key: key, component_type: slot.component_type, specs: slot.specs, part });

  const inOrder = orderKeys.has(key);
  const orderBtnClass = `order-btn${inOrder ? ' order-btn--active' : ''}`;
  const orderBtnText = inOrder ? '✓ In order' : '+ Add to order';

  const swapBtn = !isSelected && altIdx !== undefined
    ? `<button class="swap-btn" data-slot="${slotIdx}" data-alt="${altIdx}">Use this</button>`
    : '';

  return `
    <div class="part-card ${isSelected ? 'part-card--selected' : 'part-card--alt'}">
      <div class="part-card-image">
        ${part.image_url
          ? `<img src="${escapeHtml(part.image_url)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
          : '<div class="no-image">?</div>'}
      </div>
      <div class="part-card-body">
        <div class="part-card-top">
          <span class="provider-badge provider--${escapeHtml(part.provider)}">${escapeHtml(label)}</span>
          <div class="part-card-actions">
            ${swapBtn}
            <button class="${orderBtnClass}" data-order-key="${escapeHtml(key)}">${orderBtnText}</button>
          </div>
        </div>
        <div class="part-card-title">${escapeHtml(title)}</div>
        ${(mpn || mfr) ? `<div class="part-card-meta">${mfr ? escapeHtml(mfr) + (mpn ? ' · ' : '') : ''}${mpn ? `<code>${escapeHtml(mpn)}</code>` : ''}</div>` : ''}
        <div class="part-card-pricing">
          <span class="part-price">${escapeHtml(price)}</span>
          ${priceNote ? `<span class="part-price-note">${escapeHtml(priceNote)}</span>` : ''}
          <span class="part-stock ${stockClass}">${escapeHtml(stock)}</span>
        </div>
        <div class="part-card-links">
          ${part.datasheet_url ? `<a href="${escapeHtml(part.datasheet_url)}" target="_blank" rel="noopener" class="part-link">PDF</a>` : ''}
          ${part.product_url ? `<a href="${escapeHtml(part.product_url)}" target="_blank" rel="noopener" class="part-link part-link--primary">View part ↗</a>` : ''}
        </div>
      </div>
    </div>`;
}

function renderSlot(slot: ComponentBuild, i: number): string {
  const specsText = Object.entries(slot.specs).map(([k, v]) => `${k}: ${v}`).join(' · ');
  const badge = slot.required
    ? `<span class="badge badge--required">Required</span>`
    : `<span class="badge badge--optional">Optional</span>`;

  const noPartsReason = slot.selection_reason && !slot.selected ? escapeHtml(slot.selection_reason) : '';
  const selectedHtml = slot.selected
    ? renderPartCard(slot.selected, i, slot, true)
    : `<div class="no-parts">
        <span class="no-parts-icon">✕</span>
        No matching parts found for <strong>${escapeHtml(slot.component_type)}</strong> on any supplier.
        ${noPartsReason ? `<div class="no-parts-reason">${noPartsReason}</div>` : ''}
      </div>`;

  const reasonHtml = slot.selection_reason
    ? `<div class="selection-reason">✓ ${escapeHtml(slot.selection_reason)}</div>`
    : '';

  const altsHtml = slot.alternatives.length > 0 ? `
    <button class="alts-toggle" data-slot="${i}">
      ▶ ${slot.alternatives.length} alternative${slot.alternatives.length > 1 ? 's' : ''}
    </button>
    <div id="alts-${i}" class="alts-list hidden">
      ${slot.alternatives.map((alt, j) => renderPartCard(alt, i, slot, false, j)).join('')}
    </div>` : '';

  const roleHtml = slot.role ? `<div class="build-slot-role">${escapeHtml(slot.role)}</div>` : '';
  const qty = slot.quantity ?? 1;
  const qtyHtml = qty > 1 ? `<span class="build-slot-qty">×${qty}</span>` : '';

  return `
    <div class="build-slot">
      <div class="build-slot-header">
        <div class="build-slot-info">
          <span class="build-slot-bullet">●</span>
          <div>
            <div class="build-slot-name">${escapeHtml(slot.component_type)}${qtyHtml}</div>
            ${roleHtml}
            ${specsText ? `<div class="build-slot-specs">${escapeHtml(specsText)}</div>` : ''}
          </div>
        </div>
        ${badge}
      </div>
      <div class="build-slot-selected">${selectedHtml}${reasonHtml}</div>
      ${altsHtml}
    </div>`;
}

function renderBuild() {
  partRegistry.clear();
  buildSlotsEl.innerHTML = buildResult.map(renderSlot).join('');

  // Pre-select the Claude-picked part for each slot
  buildResult.forEach((slot, i) => {
    if (slot.selected) {
      const key = slotKey(i, slot.selected);
      orderKeys.add(key);
    }
  });

  // Order toggle buttons
  buildSlotsEl.querySelectorAll<HTMLButtonElement>('[data-order-key]').forEach(btn => {
    // Sync visual state (in case orderKeys was already populated)
    const key = btn.dataset.orderKey!;
    const inOrder = orderKeys.has(key);
    btn.textContent = inOrder ? '✓ In order' : '+ Add to order';
    btn.classList.toggle('order-btn--active', inOrder);

    btn.addEventListener('click', () => toggleOrderItem(btn.dataset.orderKey!));
  });

  // Alternatives toggle
  buildSlotsEl.querySelectorAll<HTMLButtonElement>('.alts-toggle').forEach(btn => {
    btn.addEventListener('click', () => {
      const i = parseInt(btn.dataset.slot!);
      const altsEl = document.getElementById(`alts-${i}`);
      if (!altsEl) return;
      const open = altsEl.classList.toggle('hidden') === false;
      const count = buildResult[i]?.alternatives.length ?? 0;
      btn.textContent = `${open ? '▼' : '▶'} ${count} alternative${count > 1 ? 's' : ''}`;
    });
  });

  // Swap buttons
  buildSlotsEl.querySelectorAll<HTMLButtonElement>('.swap-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const slotIdx = parseInt(btn.dataset.slot!);
      const altIdx = parseInt(btn.dataset.alt!);
      swapPart(slotIdx, altIdx);
    });
  });

  updateOrderBar();
}

function swapPart(slotIdx: number, altIdx: number) {
  const slot = buildResult[slotIdx];
  if (!slot || altIdx >= slot.alternatives.length) return;

  // Remove ALL parts for this slot from the order (selected + any alternatives the user added)
  const prefix = `${slotIdx}:`;
  orderKeys.forEach(key => { if (key.startsWith(prefix)) orderKeys.delete(key); });

  const prev = slot.selected;
  slot.selected = slot.alternatives[altIdx];
  slot.selection_reason = null;
  if (prev) slot.alternatives[altIdx] = prev;
  else slot.alternatives.splice(altIdx, 1);

  // Add only the newly selected part to the order
  orderKeys.add(slotKey(slotIdx, slot.selected));

  renderBuild();

  const altsEl = document.getElementById(`alts-${slotIdx}`);
  const toggleBtn = buildSlotsEl.querySelector<HTMLButtonElement>(`[data-slot="${slotIdx}"].alts-toggle`);
  if (altsEl && toggleBtn) {
    altsEl.classList.remove('hidden');
    const count = slot.alternatives.length;
    toggleBtn.textContent = `▼ ${count} alternative${count > 1 ? 's' : ''}`;
  }
}

// ── Proceed / find-parts ──────────────────────────────────────────────────────

proceedBtn.addEventListener('click', async () => {
  proceedBtn.disabled = true;
  proceedBtnText.textContent = 'Searching suppliers…';
  proceedSpinner.classList.remove('hidden');
  proceedMessage.textContent = 'This may take 20–40 seconds while we query all suppliers and optimise your build.';
  buildSection.classList.add('hidden');
  orderBar.classList.add('hidden');
  orderKeys.clear();

  try {
    const res = await fetch('/api/find-parts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        components: componentList,
        urgency: currentUrgency,
        bulk_purchase: currentBulkPurchase,
      }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(err.detail ?? `HTTP ${res.status}`);
    }

    const data: FindPartsResponse = await res.json();
    buildResult = data.build;

    if (data.errors.length > 0) {
      buildErrorsEl.textContent = 'Some suppliers had errors: ' + data.errors.join('; ');
      buildErrorsEl.classList.remove('hidden');
    } else {
      buildErrorsEl.classList.add('hidden');
    }

    renderBuild();
    buildSection.classList.remove('hidden');
    buildSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    proceedMessage.textContent = '';
  } catch (err) {
    proceedMessage.textContent = `Error: ${(err as Error).message}`;
    proceedMessage.classList.add('form-message--error');
  } finally {
    proceedBtn.disabled = false;
    proceedBtnText.textContent = 'Search suppliers →';
    proceedSpinner.classList.add('hidden');
  }
});

// ── Pickers (skill / platform / power) ────────────────────────────────────────

type SkillLevel = 'beginner' | 'hobbyist' | 'engineer';
const TIER_RANK: Record<SkillLevel, number> = { beginner: 0, hobbyist: 1, engineer: 2 };

const SKILL_ASSUMPTIONS: Record<SkillLevel, string> = {
  beginner:
    "The user is a beginner with no electronics-specific equipment but has a normal computer with USB ports and a USB cable. The components list MUST include a breadboard and jumper wires so they can build the project from scratch. Do NOT include USB cables (assume they have one).",
  hobbyist:
    "The user is a hobbyist who already owns a breadboard, jumper wires, basic hand tools, and standard cables (USB etc.). Do NOT include a breadboard, jumper wires, USB cables, or generic prototyping accessories — only project-specific components.",
  engineer:
    "The user is an engineer with a full bench setup (breadboard, wires, soldering iron, multimeter, power supply, standard cables, etc.). Include only components specific to this project — no prototyping accessories or general-purpose tools.",
};

let currentSkill: SkillLevel | null = null;
const skillHidden = document.getElementById('skill-level') as HTMLInputElement;
const platformHidden = document.getElementById('platform') as HTMLInputElement;
const voltageHidden = document.getElementById('voltage') as HTMLInputElement;

function bindCardPicker(selector: string, attr: string, hidden: HTMLInputElement, onPick?: (value: string) => void) {
  const cards = document.querySelectorAll<HTMLButtonElement>(selector);
  cards.forEach(card => {
    card.addEventListener('click', () => {
      const value = card.dataset[attr] ?? '';
      cards.forEach(c => c.setAttribute('aria-checked', c === card ? 'true' : 'false'));
      hidden.value = value;
      onPick?.(value);
    });
  });
}

function applyTierVisibility(skill: SkillLevel | null) {
  document.querySelectorAll<HTMLElement>('.tier-group').forEach(group => {
    const minTier = group.dataset.minTier as SkillLevel | undefined;
    const visible = skill !== null && minTier !== undefined && TIER_RANK[skill] >= TIER_RANK[minTier];
    group.classList.toggle('hidden', !visible);
    if (!visible) {
      // Reset any hidden checkboxes so a downgraded selection doesn't carry stale data.
      group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
    }
  });
}

bindCardPicker('.skill-card', 'skill', skillHidden, (value) => {
  currentSkill = (value as SkillLevel) || null;
  applyTierVisibility(currentSkill);
  clearMessage();
});
bindCardPicker('.platform-card', 'platform', platformHidden);
bindCardPicker('.power-option', 'power', voltageHidden);

// ── Form submit ───────────────────────────────────────────────────────────────

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearMessage();

  if (!currentSkill) {
    showMessage('Please pick your experience level first.', true);
    document.querySelector<HTMLElement>('.skill-picker')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const description = (form.elements.namedItem('description') as HTMLTextAreaElement).value.trim();
  if (description.length < 20) {
    showMessage('Please provide a more detailed project description (at least 20 characters).', true);
    return;
  }

  const platform = platformHidden.value;
  const voltage = voltageHidden.value;
  const budget = (form.elements.namedItem('budget') as HTMLInputElement).value.trim();
  const formFactorEl = form.elements.namedItem('form_factor') as HTMLInputElement | null;
  const formFactor = formFactorEl?.value.trim() ?? '';
  const urgencyEl = form.elements.namedItem('urgency') as HTMLSelectElement | null;
  const urgency = (urgencyEl?.value as 'urgent' | 'standard' | 'flexible') || 'standard';
  currentUrgency = urgency;
  const bulkPurchaseEl = form.elements.namedItem('bulk_purchase') as HTMLInputElement | null;
  const bulkPurchase = !!bulkPurchaseEl?.checked;
  currentBulkPurchase = bulkPurchase;
  const specialRequirements = Array.from(
    form.querySelectorAll<HTMLInputElement>('input[name="special_requirements"]:checked')
  ).map(cb => cb.value);

  // Inject the skill-level assumption as context the backend prompt will see.
  const augmentedDescription = `${SKILL_ASSUMPTIONS[currentSkill]}\n\n${description}`;

  const payload: Record<string, unknown> = {
    description: augmentedDescription,
    urgency,
    bulk_purchase: bulkPurchase,
  };
  if (platform) payload.platform = platform;
  if (voltage) payload.voltage = voltage;
  if (budget) payload.budget = budget;
  if (formFactor) payload.form_factor = formFactor;
  if (specialRequirements.length > 0) payload.special_requirements = specialRequirements;

  setLoading(true);
  resultsSection.classList.add('hidden');
  buildSection.classList.add('hidden');
  orderBar.classList.add('hidden');

  try {
    const res = await fetch('/api/build-components', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: 'Unknown error' }));
      throw new Error(err.detail ?? `HTTP ${res.status}`);
    }

    const data: BuildComponentsResponse = await res.json();
    componentList = Array.isArray(data.components) ? data.components : [];
    renderList();
    resultsSection.classList.remove('hidden');
    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showMessage(`Error: ${(err as Error).message}`, true);
  } finally {
    setLoading(false);
  }
});
