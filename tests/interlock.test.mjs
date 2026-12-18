import { test } from 'node:test'
import assert from 'node:assert/strict'
import { 互扣 } from '../lib/index.js'

const 状 = (o) => ({
  分数: {
    relaxed: 26, happy: 22, curious: 20, focused: 22, tired: 15,
    annoyed: 9, wronged: 9, lonely: 8, expect: 9, proud: 9,
    ...o,
  },
})

test('开心冲高 → 委屈往基线压，但不压穿基线', () => {
  const s = 状({ happy: 40, wronged: 30 })
  互扣(s)
  assert.ok(s.分数.wronged < 30, '委屈该被压下去')
  assert.ok(s.分数.wronged >= 9, '不许压穿基线')
})

test('对方已经在基线 → 不再往下凹', () => {
  const s = 状({ happy: 40, wronged: 9 })
  互扣(s)
  assert.equal(s.分数.wronged, 9)
})

test('反向也成立：委屈高时开心被压', () => {
  const s = 状({ happy: 30, wronged: 40 })
  互扣(s)
  assert.ok(s.分数.happy < 30)
})

test('三对都生效：期待↔孤单、烦躁↔松弛', () => {
  const s = 状({ expect: 40, lonely: 20, annoyed: 40, relaxed: 34 })
  互扣(s)
  assert.ok(s.分数.lonely < 20 && s.分数.relaxed < 34)
})
