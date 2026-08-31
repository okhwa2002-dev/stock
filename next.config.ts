import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // better-sqlite3는 네이티브 모듈이라 번들링하지 않고 런타임에 로드한다.
  serverExternalPackages: ['better-sqlite3'],
}

export default nextConfig
