const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

interface WaitlistResponse {
  message: string
}

interface WaitlistErrorDetail {
  detail: string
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

// Initialise all waitlist forms on the page
document.querySelectorAll<HTMLFormElement>('.waitlist-form').forEach(setupWaitlistForm)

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
const nav = document.querySelector<HTMLElement>('.nav')!
window.addEventListener('scroll', () => {
  nav.style.boxShadow = window.scrollY > 10 ? '0 4px 32px rgba(0,0,0,0.4)' : ''
}, { passive: true })
