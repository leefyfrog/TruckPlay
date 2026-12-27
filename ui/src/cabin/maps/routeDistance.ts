import type { Point } from './route'

/**
 * How far it is along the game's route to one of its nodes, as the game counts distances.
 *
 * Each node carries the game's own distance left from it, and the SDK says the truck's. On most routes the one less
 * the other is the distance between them. Not on a route with a ferry: its nodes before the crossing count more left
 * than the SDK does, and the nodes' own distances rise at it, so every turn before the ferry came out behind the
 * truck ("now"), and a stop before it as passed. So it's counted node to node, only what the distance left falls by
 * between them; the SDK's figure says only how far the next node is, and only where it's possible.
 */

/** How far the SDK's distance left may lie outside the leg the truck is on and still be taken, metres as the game
 * counts them: the node ahead is read twice a second, a few hundred metres of the game's out of town. */
const SLACK = 500

/** The way from node `from` to node `to`: what the distance left falls by, each rise (a ferry's) counting nothing. */
export function fallBetween(distances: readonly number[], from: number, to: number): number {
  let fallen = 0
  for (let i = Math.max(from, 0); i < to && i + 1 < distances.length; i++) {
    fallen += Math.max(0, distances[i] - distances[i + 1])
  }
  return fallen
}

/**
 * The way from the truck to node `node`, the node ahead of it being `next` and `left` the SDK's distance left; 0 for
 * a node behind. `legLeft` (0 to 1): how much of the leg to `next` is still ahead (`legLeftOf`).
 */
export function routeAhead(
  distances: readonly number[],
  next: number,
  node: number,
  left: number,
  legLeft: number,
): number {
  if (node < next) return 0
  const told = left - (distances[next] ?? 0)
  // Before the first node there's no leg to hold the figure against.
  const leg = next > 0 ? fallBetween(distances, next - 1, next) : Infinity
  const possible = told >= -SLACK && told <= leg + SLACK
  const toNext = possible ? Math.max(0, told) : leg === Infinity ? 0 : leg * legLeft
  return toNext + fallBetween(distances, next, node)
}

/** How much of the leg from the node behind to node `next` is ahead of the truck, by where it stands (0 to 1). */
export function legLeftOf(nodes: readonly { position: Point }[], next: number, truck: Point | null): number {
  const [from, to] = [nodes[next - 1]?.position, nodes[next]?.position]
  if (!from || !to || !truck) return 1
  const leg = Math.hypot(to[0] - from[0], to[1] - from[1])
  if (leg === 0) return 0
  return Math.min(1, Math.hypot(to[0] - truck[0], to[1] - truck[1]) / leg)
}
