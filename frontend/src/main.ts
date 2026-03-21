const API_URL = '/api'

interface WaitlistResponse {
  message: string
}

interface WaitlistErrorDetail {
  detail: string
}

interface ProductSearchItem {
  manufacturer_part_number: string
  manufacturer: string
  digikey_part_number: string
  description: string
  unit_price: number | null
  in_stock_quantity: number | null
  product_url: string | null
  datasheet_url: string | null
  image_url: string | null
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

interface RSComponentsSearchItem {
  product_name: string
  manufacturer_part_number: string
  manufacturer_name: string
  seller_name: string
  rs_part_number: string | null
  in_stock_quantity: number | null
  unit_price: number | null
  price_currency: string | null
  product_url: string | null
}

interface RSComponentsSearchResponse {
  results: RSComponentsSearchItem[]
  count: number
}

interface Element14SearchItem {
  product_name: string
  manufacturer_part_number: string
  manufacturer_name: string
  farnell_part_number: string | null
  in_stock_quantity: number | null
  unit_price: number | null
  product_url: string | null
  datasheet_url: string | null
  image_url: string | null
  product_status: string | null
}

interface Element14SearchResponse {
  results: Element14SearchItem[]
  count: number
}

interface AggregatedSearchItem {
  provider: string
  title: string
  manufacturer: string | null
  manufacturer_part_number: string | null
  supplier_part_number: string | null
  unit_price: number | null
  price_currency: string | null
  in_stock_quantity: number | null
  datasheet_url: string | null
  datasheet_summary: string | null
  datasheet_key_specs: Record<string, string>
  datasheet_absolute_maximum_ratings: Record<string, string>
  datasheet_electrical_characteristics: Record<string, string>
  datasheet_parse_error: string | null
  product_url: string | null
}

interface AggregatedSearchResponse {
  results: AggregatedSearchItem[]
  count: number
  errors: string[]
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
          setLoading(false)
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

      const imageCell = document.createElement('td')
      if (item.image_url) {
        const img = document.createElement('img')
        img.src = item.image_url
        img.alt = item.manufacturer_part_number
        img.style.cssText = 'width:48px;height:48px;object-fit:contain;display:block;'
        imageCell.appendChild(img)
      } else {
        imageCell.textContent = '—'
      }

      const descriptionCell = document.createElement('td')
      descriptionCell.textContent = item.description || 'N/A'

      const manufacturerCell = document.createElement('td')
      manufacturerCell.textContent = item.manufacturer || '—'

      const mfrCell = document.createElement('td')
      mfrCell.className = 'mono'
      mfrCell.textContent = item.manufacturer_part_number || 'N/A'

      const digiKeyCell = document.createElement('td')
      digiKeyCell.className = 'mono'
      digiKeyCell.textContent = item.digikey_part_number || '—'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatPrice(item.unit_price)

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const datasheetCell = document.createElement('td')
      if (item.datasheet_url) {
        const link = document.createElement('a')
        link.href = item.datasheet_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'PDF'
        datasheetCell.appendChild(link)
      } else {
        datasheetCell.textContent = '—'
      }

      const linkCell = document.createElement('td')
      if (item.product_url) {
        const link = document.createElement('a')
        link.href = item.product_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'View'
        linkCell.appendChild(link)
      } else {
        linkCell.textContent = '—'
      }

      row.append(imageCell, descriptionCell, manufacturerCell, mfrCell, digiKeyCell, priceCell, stockCell, datasheetCell, linkCell)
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

      const imageCell = document.createElement('td')
      if (item.product_image) {
        const img = document.createElement('img')
        img.src = item.product_image
        img.alt = item.product_name
        img.style.cssText = 'width:48px;height:48px;object-fit:contain;display:block;'
        imageCell.appendChild(img)
      } else {
        imageCell.textContent = '—'
      }

      const nameCell = document.createElement('td')
      nameCell.textContent = item.product_name || 'N/A'

      const idCell = document.createElement('td')
      idCell.className = 'mono'
      idCell.textContent = item.product_id == null ? '—' : String(item.product_id)

      const mpnCell = document.createElement('td')
      mpnCell.className = 'mono'
      mpnCell.textContent = item.manufacturer_part_number || '—'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatPrice(item.price)

      const stockCell = document.createElement('td')
      const stockQty = item.in_stock_quantity
      stockCell.textContent = (stockQty == null || String(stockQty) === 'None') ? 'N/A' : Number(stockQty).toLocaleString()

      const statusCell = document.createElement('td')
      const status = item.discontinue_status
      statusCell.textContent = (!status || status === 'None') ? 'Active' : status

      const linkCell = document.createElement('td')
      if (item.product_url) {
        const link = document.createElement('a')
        link.href = item.product_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'View'
        linkCell.appendChild(link)
      } else {
        linkCell.textContent = '—'
      }

      row.append(imageCell, nameCell, idCell, mpnCell, priceCell, stockCell, statusCell, linkCell)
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

function setupRSComponentsSearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="rs-components"]')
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

  function renderResults(items: RSComponentsSearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items) {
      const row = document.createElement('tr')

      const nameCell = document.createElement('td')
      nameCell.textContent = item.product_name || 'N/A'

      const manufacturerCell = document.createElement('td')
      manufacturerCell.textContent = item.manufacturer_name || 'N/A'

      const mpnCell = document.createElement('td')
      mpnCell.className = 'mono'
      mpnCell.textContent = item.manufacturer_part_number || 'N/A'

      const rsSkuCell = document.createElement('td')
      rsSkuCell.className = 'mono'
      rsSkuCell.textContent = item.rs_part_number || 'N/A'

      const priceCell = document.createElement('td')
      if (item.unit_price == null) {
        priceCell.textContent = 'N/A'
      } else {
        const currency = item.price_currency ? `${item.price_currency} ` : ''
        priceCell.textContent = `${currency}${item.unit_price.toFixed(4)}`
      }

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const sellerCell = document.createElement('td')
      sellerCell.textContent = item.seller_name || 'N/A'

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

      row.append(
        nameCell,
        manufacturerCell,
        mpnCell,
        rsSkuCell,
        priceCell,
        stockCell,
        sellerCell,
        linkCell,
      )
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
    showMessage('Searching RS Components via Nexar...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/rs-components`, {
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

      const data: RSComponentsSearchResponse = await res.json()
      renderResults(data.results)
      count.textContent = `${data.count} result${data.count === 1 ? '' : 's'}`
      resultsWrap.hidden = false

      if (data.count === 0) {
        showMessage('No RS Components offers found for that keyword.', 'info')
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

function setupElement14SearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="element14"]')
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

  function renderResults(items: Element14SearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items.filter(i => i.in_stock_quantity != null && i.in_stock_quantity > 0)) {
      const row = document.createElement('tr')

      const imageCell = document.createElement('td')
      if (item.image_url) {
        const img = document.createElement('img')
        img.src = item.image_url
        img.alt = item.manufacturer_part_number
        img.style.cssText = 'width:48px;height:48px;object-fit:contain;display:block;'
        imageCell.appendChild(img)
      } else {
        imageCell.textContent = '—'
      }

      const descCell = document.createElement('td')
      descCell.textContent = item.product_name || 'N/A'

      const mfrCell = document.createElement('td')
      mfrCell.textContent = item.manufacturer_name || '—'

      const mpnCell = document.createElement('td')
      mpnCell.className = 'mono'
      mpnCell.textContent = item.manufacturer_part_number || '—'

      const skuCell = document.createElement('td')
      skuCell.className = 'mono'
      skuCell.textContent = item.farnell_part_number || '—'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatPrice(item.unit_price)

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const datasheetCell = document.createElement('td')
      if (item.datasheet_url) {
        const link = document.createElement('a')
        link.href = item.datasheet_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'PDF'
        datasheetCell.appendChild(link)
      } else {
        datasheetCell.textContent = '—'
      }

      const linkCell = document.createElement('td')
      if (item.product_url) {
        const link = document.createElement('a')
        link.href = item.product_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'View'
        linkCell.appendChild(link)
      } else {
        linkCell.textContent = '—'
      }

      row.append(imageCell, descCell, mfrCell, mpnCell, skuCell, priceCell, stockCell, datasheetCell, linkCell)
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
    showMessage('Searching Farnell/element14...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/element14`, {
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

      const data: Element14SearchResponse = await res.json()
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

interface MouserSearchItem {
  manufacturer_part_number: string
  mouser_part_number: string
  manufacturer: string
  description: string
  in_stock_quantity: number | null
  unit_price: number | null
  price_currency: string | null
  image_url: string | null
  datasheet_url: string | null
  product_url: string | null
}

interface MouserSearchResponse {
  results: MouserSearchItem[]
  count: number
}

function setupMouserSearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="mouser"]')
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

  function formatMouserPrice(item: MouserSearchItem): string {
    if (item.unit_price == null) return 'N/A'
    const currency = item.price_currency ? `${item.price_currency} ` : ''
    return `${currency}${item.unit_price.toFixed(4)}`
  }

  function renderResults(items: MouserSearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items) {
      const row = document.createElement('tr')

      const imageCell = document.createElement('td')
      if (item.image_url) {
        const img = document.createElement('img')
        img.src = item.image_url
        img.alt = item.manufacturer_part_number
        img.style.cssText = 'width:48px;height:48px;object-fit:contain;display:block;'
        imageCell.appendChild(img)
      } else {
        imageCell.textContent = '—'
      }

      const descCell = document.createElement('td')
      descCell.textContent = item.description || 'N/A'

      const manufacturerCell = document.createElement('td')
      manufacturerCell.textContent = item.manufacturer || 'N/A'

      const mpnCell = document.createElement('td')
      mpnCell.className = 'mono'
      mpnCell.textContent = item.manufacturer_part_number || 'N/A'

      const mouserSkuCell = document.createElement('td')
      mouserSkuCell.className = 'mono'
      mouserSkuCell.textContent = item.mouser_part_number || 'N/A'

      const priceCell = document.createElement('td')
      priceCell.textContent = formatMouserPrice(item)

      const stockCell = document.createElement('td')
      stockCell.textContent = formatStock(item.in_stock_quantity)

      const datasheetCell = document.createElement('td')
      if (item.datasheet_url) {
        const link = document.createElement('a')
        link.href = item.datasheet_url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
        link.textContent = 'PDF'
        datasheetCell.appendChild(link)
      } else {
        datasheetCell.textContent = '—'
      }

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

      row.append(imageCell, descCell, manufacturerCell, mpnCell, mouserSkuCell, priceCell, stockCell, datasheetCell, linkCell)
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
    showMessage('Searching Mouser...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/mouser`, {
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

      const data: MouserSearchResponse = await res.json()
      renderResults(data.results)
      count.textContent = `${data.count} result${data.count === 1 ? '' : 's'}`
      resultsWrap.hidden = false

      if (data.count === 0) {
        showMessage('No Mouser products found for that keyword.', 'info')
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

function setupAggregateSearchForm(form: HTMLFormElement): void {
  const section = form.closest<HTMLElement>('[data-search-provider="aggregate"]')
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

  function formatAggregatePrice(item: AggregatedSearchItem): string {
    if (item.unit_price == null) return 'N/A'
    const price = Number(item.unit_price)
    if (!Number.isFinite(price)) return 'N/A'
    if (item.price_currency) return `${item.price_currency} ${price.toFixed(4)}`
    return `$${price.toFixed(4)}`
  }

  function renderResults(items: AggregatedSearchItem[]): void {
    tbody.innerHTML = ''
    for (const item of items) {
      try {
        const row = document.createElement('tr')

        const providerCell = document.createElement('td')
        providerCell.className = 'mono'
        providerCell.textContent = item.provider || 'N/A'

        const titleCell = document.createElement('td')
        titleCell.textContent = item.title || 'N/A'

        const manufacturerCell = document.createElement('td')
        manufacturerCell.textContent = item.manufacturer || 'N/A'

        const mpnCell = document.createElement('td')
        mpnCell.className = 'mono'
        mpnCell.textContent = item.manufacturer_part_number || 'N/A'

        const supplierPartCell = document.createElement('td')
        supplierPartCell.className = 'mono'
        supplierPartCell.textContent = item.supplier_part_number || 'N/A'

        const priceCell = document.createElement('td')
        priceCell.textContent = formatAggregatePrice(item)

        const stockCell = document.createElement('td')
        stockCell.textContent = formatStock(item.in_stock_quantity)

        const datasheetCell = document.createElement('td')
        if (item.datasheet_url) {
          const link = document.createElement('a')
          link.href = item.datasheet_url
          link.target = '_blank'
          link.rel = 'noopener noreferrer'
          link.textContent = 'PDF'
          datasheetCell.appendChild(link)
        } else {
          datasheetCell.textContent = 'N/A'
        }

        const summaryCell = document.createElement('td')
        if (item.datasheet_parse_error) {
          summaryCell.textContent = `Parse failed: ${item.datasheet_parse_error}`
        } else if (item.datasheet_summary) {
          summaryCell.textContent = item.datasheet_summary
        } else {
          summaryCell.textContent = 'N/A'
        }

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

        row.append(
          providerCell,
          titleCell,
          manufacturerCell,
          mpnCell,
          supplierPartCell,
          priceCell,
          stockCell,
          datasheetCell,
          summaryCell,
          linkCell,
        )
        tbody.appendChild(row)
      } catch (error) {
        console.error('Failed to render aggregate row:', item, error)
      }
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
    showMessage('Searching DigiKey, Adafruit, element14, and Mouser...', 'info')

    try {
      const res = await fetch(`${API_URL}/search/all`, {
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

      const data: AggregatedSearchResponse = await res.json()
      renderResults(data.results)
      count.textContent = `${data.count} result${data.count === 1 ? '' : 's'}`
      resultsWrap.hidden = false

      if (data.count === 0) {
        showMessage('No products found for that keyword.', 'info')
      } else if (Array.isArray(data.errors) && data.errors.length > 0) {
        showMessage(`Search complete with partial provider failures: ${data.errors.join(' | ')}`, 'info')
      } else {
        showMessage('Search complete.', 'success')
      }
    } catch (error) {
      console.error('Aggregate search failed:', error)
      const detail = error instanceof Error ? error.message : 'Unknown error'
      showMessage(`Aggregate search failed: ${detail}`, 'error')
      resultsWrap.hidden = true
    } finally {
      setLoading(false)
    }
  })
}

// Initialise all waitlist forms on the page
document.querySelectorAll<HTMLFormElement>('.waitlist-form').forEach(setupWaitlistForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="aggregate"] .product-search-form')
  .forEach(setupAggregateSearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="digikey"] .product-search-form')
  .forEach(setupDigiKeySearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="adafruit"] .product-search-form')
  .forEach(setupAdafruitSearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="rs-components"] .product-search-form')
  .forEach(setupRSComponentsSearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="element14"] .product-search-form')
  .forEach(setupElement14SearchForm)
document
  .querySelectorAll<HTMLFormElement>('[data-search-provider="mouser"] .product-search-form')
  .forEach(setupMouserSearchForm)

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
