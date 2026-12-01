import { describe, expect, it } from 'vitest'
import { isSpendLimit } from './spend-limit'

describe('isSpendLimit', () => {
  it('knows a used up budget or credit, also behind a gateway', () => {
    expect(isSpendLimit('API Error: 412 This API key, user or group has reached its monthly spend limit. An admin can raise the limit in the Requesty dashboard')).toBe(true)
    expect(isSpendLimit('Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.')).toBe(true)
    expect(isSpendLimit('API Error: 402 {"error":{"message":"Insufficient credits","code":402}}')).toBe(true)
    expect(isSpendLimit('Budget has been exceeded! Current cost: 10.2, Max budget: 10.0')).toBe(true)
    expect(isSpendLimit('You exceeded your current quota, please check your plan and billing details.')).toBe(true)
  })

  it('leaves other errors alone', () => {
    expect(isSpendLimit('API Error: 529 Overloaded')).toBe(false)
    expect(isSpendLimit('API Error: 400 prompt is too long')).toBe(false)
    expect(isSpendLimit('Der Turn ist fehlgeschlagen.')).toBe(false)
    expect(isSpendLimit(undefined)).toBe(false)
  })
})
