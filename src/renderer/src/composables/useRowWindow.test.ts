import { describe, expect, it } from 'vitest'
import { computed, ref } from 'vue'
import { useRowWindow } from './useRowWindow'

describe('useRowWindow', () => {
  const scrollTop = ref(0)
  const rows = useRowWindow({ scrollTop, viewHeight: ref(205), rowHeight: ref(20), overscan: 8 })

  it('always covers what is in sight with the rows beyond it', () => {
    for (let top = 0; top < 3000; top += 7) {
      scrollTop.value = top
      expect(rows.first.value).toBeLessThanOrEqual(Math.max(0, Math.floor(top / 20) - 8))
      expect(rows.first.value).toBeGreaterThanOrEqual(0)
      expect(rows.last.value).toBeGreaterThanOrEqual(Math.ceil((top + 205) / 20) + 8)
      expect(rows.last.value - rows.first.value).toBeLessThanOrEqual(11 + 2 * 8 + 10)
    }
  })

  it('draws anew only every few rows', () => {
    let drawn = 0
    const list = computed(() => [rows.first.value, rows.last.value, ++drawn])
    for (let top = 0; top < 1000; top++) {
      scrollTop.value = top
      void list.value
    }
    expect(drawn).toBeLessThanOrEqual(21)
  })
})
