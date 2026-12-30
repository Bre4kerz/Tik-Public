import { describe, expect, it } from 'vitest'
import { fetchAll } from './fetchAll'

const source = (total: number) => async (from: number, to: number) => ({
  data: Array.from({ length: total }, (_, index) => index).slice(from, to + 1),
  error: null,
})

describe('fetchAll', () => {
  it('trae más de 1000 filas sin repetir ni saltar', async () => {
    const { data } = await fetchAll<number>(source(2500))
    expect(data).toHaveLength(2500)
    expect(new Set(data).size).toBe(2500)
  })
  it('termina con exactamente 1000', async () => {
    expect((await fetchAll<number>(source(1000))).data).toHaveLength(1000)
  })
  it('regresa el error', async () => {
    expect((await fetchAll(async () => ({ data: null, error: { message: 'x' } }))).error?.message).toBe('x')
  })
})
