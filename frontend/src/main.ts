/* =====================
   Sidebar toggle (search page)
   ===================== */
const chatSidebar = document.querySelector<HTMLElement>('#chat-sidebar')
const sidebarToggle = document.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')
const sidebarReopen = document.querySelector<HTMLButtonElement>('[data-sidebar-reopen]')

if (chatSidebar && sidebarToggle) {
  const toggleText = sidebarToggle.querySelector<HTMLElement>('.sidebar-toggle-text')

  const setSidebarCollapsed = (collapsed: boolean): void => {
    document.body.classList.toggle('sidebar-collapsed', collapsed)
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed))
    if (toggleText) toggleText.textContent = collapsed ? 'Expand' : 'Collapse'
  }

  sidebarToggle.addEventListener('click', () => {
    setSidebarCollapsed(!document.body.classList.contains('sidebar-collapsed'))
  })

  // All [data-sidebar-reopen] elements (inside sidebar + floating tab)
  document.querySelectorAll<HTMLButtonElement>('[data-sidebar-reopen]').forEach((btn) => {
    btn.addEventListener('click', () => setSidebarCollapsed(false))
  })
}

/* =====================
   Search form (search page)
   ===================== */
const searchForm = document.querySelector<HTMLFormElement>('.search-form')
const searchInput = document.querySelector<HTMLTextAreaElement>('.search-input')
const searchPlaceholder = document.querySelector<HTMLElement>('.search-placeholder')
const searchQueryCard = document.querySelector<HTMLElement>('[data-search-query-card]')
const searchQueryText = document.querySelector<HTMLElement>('[data-search-query-text]')
const searchQueryLoading = document.querySelector<HTMLElement>('[data-search-query-loading]')
const searchQueryResults = document.querySelector<HTMLElement>('[data-search-query-results]')
const searchOrderedResults = document.querySelector<HTMLElement>('[data-search-ordered-results]')
const searchFilters = document.querySelector<HTMLElement>('[data-search-filters]')
const searchSubmitButton = document.querySelector<HTMLButtonElement>('.search-button')

if (searchForm) {
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault()

    const query = searchInput?.value.trim() || 'Analyzing project...'
    if (searchQueryText) searchQueryText.textContent = `$ ${query}`

    // Hide old results, show loading card
    if (searchOrderedResults) searchOrderedResults.hidden = true
    if (searchQueryResults) searchQueryResults.hidden = true
    if (searchFilters) searchFilters.hidden = false
    if (searchQueryCard) {
      searchQueryCard.hidden = false
      searchQueryCard.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    if (searchQueryLoading) {
      searchQueryLoading.textContent = '[AI] Identifying components...'
      searchQueryLoading.classList.add('is-running')
    }
    if (searchSubmitButton) {
      searchSubmitButton.disabled = true
      searchSubmitButton.textContent = 'Analyzing...'
    }

    // Step 1: update loading message mid-way
    setTimeout(() => {
      if (searchQueryLoading) searchQueryLoading.textContent = '[AI] Matching suppliers & pricing...'
    }, 900)

    // Step 2: show results
    setTimeout(() => {
      if (searchQueryLoading) {
        searchQueryLoading.classList.remove('is-running')
        searchQueryLoading.textContent = '[OK] Components identified.'
      }
      if (searchQueryResults) searchQueryResults.hidden = false

      setTimeout(() => {
        if (searchQueryCard) searchQueryCard.hidden = true
        if (searchOrderedResults) {
          searchOrderedResults.hidden = false
          searchOrderedResults.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        if (searchSubmitButton) {
          searchSubmitButton.disabled = false
          searchSubmitButton.textContent = 'Find my components'
        }
      }, 600)
    }, 1800)
  })
}

/* =====================
   New search button
   ===================== */
const newSearchBtn = document.querySelector<HTMLButtonElement>('.chat-item.active .chat-item-button')
if (newSearchBtn) {
  newSearchBtn.addEventListener('click', () => {
    if (searchInput) searchInput.value = ''
    if (searchPlaceholder) searchPlaceholder.hidden = false
    if (searchQueryCard) searchQueryCard.hidden = true
    if (searchOrderedResults) searchOrderedResults.hidden = true
    if (searchQueryResults) searchQueryResults.hidden = true
    if (searchFilters) searchFilters.hidden = true
    if (searchSubmitButton) {
      searchSubmitButton.disabled = false
      searchSubmitButton.textContent = 'Search'
    }
    searchInput?.focus()
  })
}

/* =====================
   Add to cart + remove buttons (search page)
   ===================== */
document.querySelectorAll<HTMLButtonElement>('[data-search-add-cart]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const pressed = btn.getAttribute('aria-pressed') === 'true'
    btn.setAttribute('aria-pressed', String(!pressed))
    btn.textContent = pressed ? '+ Cart' : '✓ Added'
  })
})

document.querySelectorAll<HTMLButtonElement>('[data-cr-remove]').forEach((btn) => {
  btn.addEventListener('click', () => {
    btn.closest('[data-cr-item]')?.remove()
  })
})

/* =====================
   Cart page
   ===================== */
const cartTable = document.querySelector<HTMLElement>('[data-cart-table]')

if (cartTable) {
  const updateTotals = (): void => {
    let selectedCount = 0
    let selectedTotal = 0

    cartTable.querySelectorAll<HTMLElement>('[data-cart-item]').forEach((row) => {
      const checkbox = row.querySelector<HTMLInputElement>('[data-cart-select]')
      const qtyInput = row.querySelector<HTMLInputElement>('[data-cart-qty]')
      const lineTotal = row.querySelector<HTMLElement>('[data-cart-line-total]')
      const price = parseFloat(row.dataset.price ?? '0')
      const qty = parseInt(qtyInput?.value ?? '1', 10)
      const total = price * qty

      if (lineTotal) lineTotal.textContent = `$${total.toFixed(2)}`

      if (checkbox?.checked) {
        selectedCount++
        selectedTotal += total
      }
    })

    const countEl = document.querySelector('[data-cart-selected-count]')
    const totalEl = document.querySelector('[data-cart-selected-total]')
    if (countEl) countEl.textContent = String(selectedCount)
    if (totalEl) totalEl.textContent = `$${selectedTotal.toFixed(2)}`
  }

  cartTable.addEventListener('click', (e) => {
    const target = e.target as HTMLElement
    const row = target.closest<HTMLElement>('[data-cart-item]')
    if (!row) return

    const qtyInput = row.querySelector<HTMLInputElement>('[data-cart-qty]')
    if (!qtyInput) return

    if (target.closest('[data-cart-inc]')) {
      qtyInput.value = String(parseInt(qtyInput.value, 10) + 1)
      updateTotals()
    } else if (target.closest('[data-cart-dec]')) {
      const current = parseInt(qtyInput.value, 10)
      if (current > 1) qtyInput.value = String(current - 1)
      updateTotals()
    }
  })

  cartTable.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement
    if (target.dataset.cartQty !== undefined || target.dataset.cartSelect !== undefined) {
      updateTotals()
    }
  })

  const selectAll = document.querySelector<HTMLInputElement>('[data-cart-select-all]')
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      cartTable.querySelectorAll<HTMLInputElement>('[data-cart-select]').forEach((cb) => {
        cb.checked = selectAll.checked
      })
      updateTotals()
    })
  }

  updateTotals()
}

/* =====================
   Auth back link
   ===================== */
const authBack = document.querySelector<HTMLAnchorElement>('[data-auth-back]')
if (authBack) {
  const params = new URLSearchParams(window.location.search)
  const returnPath = params.get('return')
  if (returnPath?.startsWith('/')) {
    authBack.setAttribute('href', returnPath)
    if (returnPath.startsWith('/search')) authBack.textContent = 'Back to Search'
  }
}

/* =====================
   Cart back link
   ===================== */
const cartBack = document.querySelector<HTMLAnchorElement>('[data-cart-back]')
if (cartBack) {
  const params = new URLSearchParams(window.location.search)
  const returnPath = params.get('return')
  if (returnPath?.startsWith('/')) cartBack.setAttribute('href', returnPath)
}
