import type { ReactNode } from 'react'

export const metadata = {
  title: '관심종목',
  description: '국내·미국 주식 시세 대시보드',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  )
}
