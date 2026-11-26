import { describe, expect, it } from 'vitest'
describe('legacy analytics track endpoint', () => {
  it('rejects legacy tracking writes without persisting client-supplied analytics data', async () => {
    const { POST } = await import('@/app/api/track/route')
    const response = await POST()

    expect(response.status).toBe(410)
    expect(await response.json()).toEqual({
      error: 'This analytics endpoint has been retired',
    })
  })
})
