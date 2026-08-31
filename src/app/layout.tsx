import type { ReactNode } from 'react'
import './globals.css'
import { Providers } from './providers'

export const metadata = {
  title: '관심종목',
  description: '국내·미국 주식 시세 대시보드',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ko">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
