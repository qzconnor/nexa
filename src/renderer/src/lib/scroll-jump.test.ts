import { describe, expect, it } from 'vitest'
import { easeOutQuart, planJump } from './scroll-jump'

describe('planJump', () => {
  it('glides a short way all along', () => {
    const plan = planJump(300, 800)
    expect(plan.skip).toBe(0)
    expect(plan.glide).toBe(300)
  })

  it('skips most of a long way and glides the last screens, either way', () => {
    expect(planJump(-10_000, 800)).toMatchObject({ skip: -8800, glide: -1200 })
    expect(planJump(5000, 800)).toMatchObject({ skip: 3800, glide: 1200 })
  })

  it('takes longer for a longer glide, within bounds', () => {
    const short = planJump(40, 800).duration
    const long = planJump(-50_000, 800).duration
    expect(short).toBeGreaterThanOrEqual(260)
    expect(long).toBeLessThanOrEqual(560)
    expect(long).toBeGreaterThan(short)
  })

  it('stays put without a way to go', () => {
    expect(planJump(0, 800)).toMatchObject({ skip: 0, glide: 0 })
  })
})

describe('easeOutQuart', () => {
  it('runs from 0 to 1, fast first', () => {
    expect(easeOutQuart(0)).toBe(0)
    expect(easeOutQuart(1)).toBe(1)
    expect(easeOutQuart(0.5)).toBeGreaterThan(0.9)
  })
})
