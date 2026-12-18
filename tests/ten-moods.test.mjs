// 2026-12-18 换的十节点：好奇/开心/委屈/专注/烦躁/疲惫/期待/孤单/松弛/成就感
import test from 'node:test'
import assert from 'node:assert/strict'
import { 判定, 迁移旧心情, 生成, 吃宠物事件 } from '../lib/index.js'

const 新底 = () => ({
  分数: { curious: 20, happy: 22, wronged: 9, focused: 22, annoyed: 9, tired: 15, expect: 9, lonely: 8, relaxed: 26, proud: 9 },
  当前: 'relaxed', 疲倦: 15, 想说话: 50, 亲近: 30, 闷气: 0,
  上次更新: Date.now(), 上次他说话: Date.now(), 上次切换: 0, 今日轮数: 0, 上次被碰: 0, 宠物序号: 0,
  攒账: { 好话: 0, 难听: 0 },
})

test('夸「厉害」→ 成就感涨，近因记在 proud', () => {
  const s = 新底()
  判定(s, '好厉害，你做得真好', Date.now())
  assert.ok(s.分数.proud > 9, `成就感该涨，实际 ${s.分数.proud}`)
  assert.equal(s.近因.心情, 'proud')
  assert.match(s.近因.因, /他夸我做得好/)
})

test('被凶 → 委屈和烦躁都涨，近因记在 wronged', () => {
  const s = 新底()
  判定(s, '滚开 闭嘴 别烦我', Date.now())
  assert.ok(s.分数.wronged > 9 && s.分数.annoyed > 9)
  assert.equal(s.近因.心情, 'wronged')
})

test('他说到之后的事 → 期待涨', () => {
  const s = 新底()
  判定(s, '明天带你去买大米饭', Date.now())
  assert.ok(s.分数.expect > 9, `期待该涨，实际 ${s.分数.expect}`)
  assert.equal(s.近因.心情, 'expect')
})

test('旧心情表迁移：calm/soft/down/sulk 折到新键，当前也换名', () => {
  const s = {
    分数: { calm: 30, happy: 22, soft: 30, sulk: 15, down: 10, lonely: 8 },
    当前: 'soft',
    近因: { 心情: 'soft', 因: '他逗我', 时间: 1 },
    本轮意图: ['soft', 'sulk'],
    上轮分数: { calm: 30 },
  }
  assert.equal(迁移旧心情(s), true)
  assert.equal(s.分数.relaxed, 30)
  assert.equal(s.分数.happy, 30, 'soft 并进 happy 取大')
  assert.equal(s.分数.wronged, 15, 'down 和 sulk 合并取大')
  assert.equal(s.当前, 'happy')
  assert.equal(s.近因.心情, 'happy')
  assert.deepEqual(s.本轮意图, ['happy', 'wronged'])
  assert.equal(Object.keys(s.分数).length, 10)
  assert.equal(s.分数.expect, 9, '缺的按基线补')
  assert.equal(迁移旧心情(s), false, '迁移过就不再改')
})

test('被摸头 → 松弛和开心涨', () => {
  const s = 新底()
  吃宠物事件(s, [{ sequence: 1, kind: 'click', secondsAgo: 1, detail: { zone: 'head' } }], Date.now())
  assert.ok(s.分数.relaxed > 26 && s.分数.happy > 22)
})

test('生成的第一句跟着新心情走', () => {
  const s = 新底()
  s.当前 = 'proud'
  const 话 = 生成(s, { 语气: 'plain' })
  assert.match(话, /成就感/)
})
