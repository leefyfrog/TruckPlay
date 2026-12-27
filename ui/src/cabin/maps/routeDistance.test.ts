import { describe, expect, it } from 'vitest'
import { guidanceOf, type Maneuver } from './guidance'
import { nextStop } from './nextStop'
import { fallBetween, legLeftOf, routeAhead } from './routeDistance'

// A route of 7 nodes with a ferry between nodes 3 and 4: those before it count 40 km more left than the SDK does,
// and the distance left rises at the crossing.
const ferry = [46_000, 45_000, 44_000, 43_000, 2_500, 1_000, 0]
const rising = [5_000, 4_000, 3_000, 2_000, 6_000, 3_000, 0]
const turn = (node: number): Maneuver => ({ node, turn: 'right', angle: 90, exit: null })

describe('distances along a route', () => {
  it('counts what the distance left falls by, never what it rises by', () => {
    expect(fallBetween(rising, 0, 3)).toBe(3_000)
    expect(fallBetween(rising, 2, 6)).toBe(1_000 + 6_000)
  })

  it('takes the SDK’s figure where it’s possible', () => {
    const plain = [3_000, 2_000, 1_000, 0]
    expect(routeAhead(plain, 1, 2, 2_600, 0)).toBe(1_600)
    expect(routeAhead(plain, 1, 0, 2_600, 0)).toBe(0)
  })

  it('goes by where the truck stands on its leg where it isn’t', () => {
    // 6 km left by the SDK, before node 1 whose own is 45 km: half way along the leg.
    expect(routeAhead(ferry, 1, 1, 6_000, 0.5)).toBe(500)
    expect(routeAhead(ferry, 1, 2, 6_000, 0.5)).toBe(1_500)
  })

  it('tells a turn before a ferry how far it is, not "now"', () => {
    const guidance = guidanceOf(ferry, [turn(2), turn(5)], 1, 6_000, 0.25)
    expect(guidance?.step).toEqual({ kind: 'turn', maneuver: turn(2) })
    expect(guidance?.distance).toBe(1_250)
  })

  it('has the time to a stop before a ferry', () => {
    const stop = nextStop([2], ferry, 1, 6_000, 3_600, 0.5)
    expect(stop?.distance).toBe(1_500)
    expect(stop?.minutes).toBe(15)
  })

  it('knows how much of its leg the truck has left', () => {
    const nodes = [{ position: [0, 0] as [number, number] }, { position: [100, 0] as [number, number] }]
    expect(legLeftOf(nodes, 1, [25, 0])).toBe(0.75)
    expect(legLeftOf(nodes, 0, [25, 0])).toBe(1)
    expect(legLeftOf(nodes, 1, null)).toBe(1)
  })
})
