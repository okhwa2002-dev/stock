/**
 * 로그에 요청 URL을 남기면 data.go.kr serviceKey가 그대로 새어 나간다.
 * 그래서 어떤 실패 로그도 URL이나 옵션 객체를 통째로 찍지 않고 개별 필드만 남기며,
 * 예외 메시지는 혹시라도 URL을 품고 있을 경우에 대비해 키를 지운 뒤 남긴다.
 */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return message.replace(/serviceKey=[^&\s]*/gi, 'serviceKey=***')
}
