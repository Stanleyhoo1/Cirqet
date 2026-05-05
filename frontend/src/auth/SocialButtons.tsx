export type SocialProvider = 'google' | 'github'

interface ProviderConfig {
  id: SocialProvider
  label: string
  src: string
}

const providers: ProviderConfig[] = [
  { id: 'google', label: 'Google', src: '/brands/google.svg' },
  { id: 'github', label: 'GitHub', src: '/brands/github.svg' },
]

export interface SocialButtonsProps {
  onSelect: (provider: SocialProvider) => void
}

export default function SocialButtons({ onSelect }: SocialButtonsProps) {
  return (
    <div className="auth-social-row" role="group" aria-label="Continue with provider">
      {providers.map((p) => (
        <button
          key={p.id}
          type="button"
          className="auth-social-btn"
          onClick={() => onSelect(p.id)}
          aria-label={`Continue with ${p.label}`}
        >
          <img src={p.src} alt="" aria-hidden="true" className="auth-social-icon" />
          <span>{p.label}</span>
        </button>
      ))}
    </div>
  )
}
