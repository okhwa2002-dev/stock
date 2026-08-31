export function requireEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`환경변수 ${name}가 설정되지 않았습니다. .env.example을 참고해 .env.local을 채우세요.`)
  }
  return value
}
