/**
 * items를 최대 limit개씩 동시에 처리하고, 입력 순서대로 결과를 돌려준다.
 * 외부 API의 분당 호출 한도를 넘지 않기 위해 쓴다.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const workerCount = Math.min(limit, items.length)
  const workers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) return
      results[index] = await fn(items[index] as T)
    }
  })

  await Promise.all(workers)
  return results
}
