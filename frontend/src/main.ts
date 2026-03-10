const API_URL = '/api'

interface WaitlistResponse {
  message: string
}

interface WaitlistErrorDetail {
  detail: string
}

interface ProductSearchItem {
  manufacturer_part_number: string
  digikey_part_number: string
  description: string
  unit_price: number | null
  in_stock_quantity: number | null
  product_url: string | null
}

interface ProductSearchResponse {
  results: ProductSearchItem[]
  count: number
}

interface AdafruitSearchItem {
  product_id: number | null
  product_name: string
  manufacturer_part_number: string | null
  price: number | null
  in_stock_quantity: number | null
  product_url: string | null
  product_image: string | null
  discontinue_status: string | null
}

interface AdafruitSearchResponse {
  results: AdafruitSearchItem[]
  count: number
}

function setupWaitlistForm(form: HTMLFormElement): void {
  const input = form.querySelector<HTMLInputElement>('.email-input')!
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const btnText = button.querySelector<HTMLElement>('.btn-text')!
  const btnLoading = button.querySelector<HTMLElement>('.btn-loading')!
  const message = form.querySelector<HTMLElement>('.form-message')!

  function setLoading(loading: boolean): void {
    button.disabled = loading
    input.disabled = loading
    btnText.hidden = loading
    btnLoading.hidden = !loading
  }

  function showMessage(text: string, type: 'success' | 'error'): void {
    message.textContent = text
    message.className = `form-message ${type}`
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const email = input.value.trim()
    if (!email) return

    setLoading(true)
    showMessage('', 'success')

    try {
      const res = await fetch(`${API_URL}/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })

      if (res.ok) {
        const data: WaitlistResponse = await res.json()
        showMessage(data.message || "You're on the list! We'll be in touch.", 'success')
        input.value = ''
        // Disable form so they can't double-submit
        setLoading(true)
        button.style.background = '#22c55e'
        btnText.hidden = false
        btnLoading.hidden = true
        btnText.textContent = 'Joined!'
      } else {
        const err: WaitlistErrorDetail = await res.json()
        if (res.status === 409) {
          showMessage("You're already on the waitlist. We'll reach out soon!", 'success')
        } else if (res.status === 422) {
          showMessage('Please enter a valid email address.', 'error')
        } else {
          showMessage(err.detail ?? 'Something went wrong. Please try again.', 'error')
          setLoading(false)
        }
      }
    } catch {
      showMessage('Could not connect. Please check your connection and try again.', 'error')
      setLoading(false)
    }
  })
}

function parseErrorDetail(payload: unknown): string {
  if (typeof payload === 'object' && payload !== null) {
    const value = (payload as { detail?: unknown }).detail
    if (typeof value === 'string') return value
  }
  return 'Search failed. Please try again.'
}

function formatPrice(value: number | null): string {
  if (value == null) return 'N/A'
  return `$${value.toFixed(4)}`
}

function formatStock(value: number | null): string {
  if (value == null) return 'N/A'
  return value.toLocaleString()
}

function setupDigiKeySearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="digikey"]')
  if (!section) return

  const keywordInput = form.querySelector<HTMLInputElement>('.keyword-input')!
  const limitSelect = form.querySelector<HTMLSelectElement>('.limit-select')!
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const btnText = button.querySelector<HTMLElement>('.btn-text')!
  const btnLoading = button.querySelector<HTMLElement>('.btn-loading')!
  const message = form.querySelector<HTMLElement>('.search-message')!
  const resultsWrap = section.querySelector<HTMLElement>('[data-role="search-results"]')!
  const count = section.querySelector<HTMLElement>('[data-role="search-count"]')!
  const tbody = section.querySelector<HTMLElement>('[data-role="search-body"]')!

  function setLoading(loading: boolean): void {
    keywordInput.disabled = loading
    limitSelect.disabled = loading
    button.disabled = loading
    btnText.hidden = loading
    btnLoading.hidden = !loading
  }

  function showMessage(text: string, type: 'success' | 'error' | 'info'): void {
    message.textContent = text
    message.className = `search-message ${type}`
  }

  function renderResults(items: ProductSearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items) {
      const row = document.createElement('tr')

      const descriptionCell = document.createElement('td')
      descriptionCell.textContent = item.description || 'N/A'

      const mfrCell = document.createElement('td')
      mfrCell.className = 'mono'
      mfrCell.textContent = item.manufacturer_part_number || 'N/A'

      const digiKeyCell = document.createElement('td')
      digiKeyCell.className = 'mono'
      digiKeyCell.textContent = item.digikey_part_number || 'N/A'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatPrice(item.unit_price)

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const linkCell = document.createElement('td')
      if (item.product_url) {
        const link = document.createElement('a')
        link.href = item.product_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'View'
        linkCell.appendChild(link)
      } else {
        linkCell.textContent = 'N/A'
      }

      row.append(descriptionCell, mfrCell, digiKeyCell, priceCell, stockCell, linkCell)
      tbody.appendChild(row)
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const keywords = keywordInput.value.trim()
    const limit = Number(limitSelect.value)
    if (keywords.length < 2) {
      showMessage('Please enter at least 2 characters.', 'error')
      return
    }

    setLoading(true)
    showMessage('Searching DigiKey...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords, limit }),
      })

      if (!res.ok) {
        const err = await res.json()
        showMessage(parseErrorDetail(err), 'error')
        resultsWrap.hidden = true
        return
      }

      const data: ProductSearchResponse = await res.json()
      renderResults(data.results)
      count.textContent = `${data.count} result${data.count === 1 ? '' : 's'}`
      resultsWrap.hidden = false

      if (data.count === 0) {
        showMessage('No products found for that keyword.', 'info')
      } else {
        showMessage('Search complete.', 'success')
      }
    } catch {
      showMessage('Could not connect to the search API. Please try again.', 'error')
      resultsWrap.hidden = true
    } finally {
      setLoading(false)
    }
  })
}

function setupAdafruitSearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="adafruit"]')
  if (!section) return

  const keywordInput = form.querySelector<HTMLInputElement>('.keyword-input')!
  const limitSelect = form.querySelector<HTMLSelectElement>('.limit-select')!
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
  const btnText = button.querySelector<HTMLElement>('.btn-text')!
  const btnLoading = button.querySelector<HTMLElement>('.btn-loading')!
  const message = form.querySelector<HTMLElement>('.search-message')!
  const resultsWrap = section.querySelector<HTMLElement>('[data-role="search-results"]')!
  const count = section.querySelector<HTMLElement>('[data-role="search-count"]')!
  const tbody = section.querySelector<HTMLElement>('[data-role="search-body"]')!

  function setLoading(loading: boolean): void {
    keywordInput.disabled = loading
    limitSelect.disabled = loading
    button.disabled = loading
    btnText.hidden = loading
    btnLoading.hidden = !loading
  }

  function showMessage(text: string, type: 'success' | 'error' | 'info'): void {
    message.textContent = text
    message.className = `search-message ${type}`
  }

  function renderResults(items: AdafruitSearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items) {
      const row = document.createElement('tr')

      const nameCell = document.createElement('td')
      nameCell.textContent = item.product_name || 'N/A'

      const idCell = document.createElement('td')
      idCell.className = 'mono'
      idCell.textContent = item.product_id == null ? 'N/A' : String(item.product_id)

      const mpnCell = document.createElement('td')
      mpnCell.className = 'mono'
      mpnCell.textContent = item.manufacturer_part_number || 'N/A'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatPrice(item.price)

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const statusCell = document.createElement('td')
      statusCell.textContent = item.discontinue_status || 'Active'

      const linkCell = document.createElement('td')
      if (item.product_url) {
        const link = document.createElement('a')
        link.href = item.product_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'View'
        linkCell.appendChild(link)
      } else {
        linkCell.textContent = 'N/A'
      }

      row.append(nameCell, idCell, mpnCell, priceCell, stockCell, statusCell, linkCell)
      tbody.appendChild(row)
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const keywords = keywordInput.value.trim()
    const limit = Number(limitSelect.value)
    if (keywords.length < 2) {
      showMessage('Please enter at least 2 characters.', 'error')
      return
    }

    setLoading(true)
    showMessage('Searching Adafruit...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/adafruit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords, limit }),
      })

      if (!res.ok) {
        const err = await res.json()
        showMessage(parseErrorDetail(err), 'error')
        resultsWrap.hidden = true
        return
      }

      const data: AdafruitSearchResponse = await res.json()
      renderResults(data.results)
      count.textContent = `${data.count} result${data.count === 1 ? '' : 's'}`
      resultsWrap.hidden = false

      if (data.count === 0) {
        showMessage('No products found for that keyword.', 'info')
      } else {
        showMessage('Search complete.', 'success')
      }
    } catch {
      showMessage('Could not connect to the search API. Please try again.', 'error')
      resultsWrap.hidden = true
    } finally {
      setLoading(false)
    }
  })
}

// Initialise all waitlist forms on the page
document.querySelectorAll<HTMLFormElement>('.waitlist-form').forEach(setupWaitlistForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="digikey"] .product-search-form')
  .forEach(setupDigiKeySearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="adafruit"] .product-search-form')
  .forEach(setupAdafruitSearchForm)

// Smooth scroll for anchor links
document.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((link) => {
  link.addEventListener('click', (e) => {
    const target = document.querySelector(link.getAttribute('href')!)
    if (target) {
      e.preventDefault()
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  })
})

// Nav scroll shadow
const nav = document.querySelector<HTMLElement>('.nav')
if (nav) {
  window.addEventListener('scroll', () => {
    nav.style.boxShadow = window.scrollY > 10 ? '0 4px 32px rgba(0,0,0,0.4)' : ''
  }, { passive: true })
}
