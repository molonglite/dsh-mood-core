import { test } from 'node:test'
import assert from 'node:assert/strict'
import { 松弛 } from '../lib/index.js'

const 态 = (o = {}, 他 = Date.now() - 3 * 3600e3) => ({
  分数: {
    relaxed: 26, happy: 22, curious: 20, focused: 22, tired: 15,
    annoyed: 9, wronged: 9, lonely: 8, expect: 9, proud: 9,
    ...o,
  },
  上次他说话: 他,
  上次更新: 他,
})

test('闲着越久越松弛：三小时没说话，松弛往上走', () => {
  const s = 态({})
  const 前 = s.分数.relaxed
  松弛(s)
  assert.ok(s.分数.relaxed > 前, '应该往上走')
})

test('别的情绪一高就把它压下去：开心 40 时松弛掉到基线以下', () => {
  const s = 态({ happy: 40 })
  松弛(s)
  assert.ok(s.分数.relaxed < 26, '应该被压到基线以下')
})

test('刚说完话（空闲 0）不该凭空涨', () => {
  const s = 态({}, Date.now())
  松弛(s)
  assert.ok(s.分数.relaxed <= 26.01, '不该高于基线')
})
