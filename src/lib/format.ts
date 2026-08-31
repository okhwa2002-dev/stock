type Currency = 'USD' | 'KRW'

const LOCALE: Record<Currency, string> = { KRW: 'ko-KR', USD: 'en-US' }
const FRACTION_DIGITS: Record<Currency, number> = { KRW: 0, USD: 2 }

export function formatPrice(price: number, currency: Currency): string {
  return new Intl.NumberFormat(LOCALE[currency], {
    style: 'currency',
    currency,
    minimumFractionDigits: FRACTION_DIGITS[currency],
    maximumFractionDigits: FRACTION_DIGITS[currency],
  }).format(price)
}

export function formatChange(change: number, currency: Currency): string {
  const sign = change > 0 ? '+' : ''
  const amount = new Intl.NumberFormat(LOCALE[currency], {
    minimumFractionDigits: FRACTION_DIGITS[currency],
    maximumFractionDigits: FRACTION_DIGITS[currency],
  }).format(change)
  return `${sign}${amount}`
}

export function formatChangePercent(percent: number): string {
  const sign = percent > 0 ? '+' : ''
  return `${sign}${percent.toFixed(2)}%`
}

export function formatAsOf(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}
