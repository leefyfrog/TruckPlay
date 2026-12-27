import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { keptStorage } from '../../state/keptStorage'

/** The games' rules (Games.tsx draws them): pure, a board in and a board out. */

export type GameId = 'merge' | 'mines' | 'pairs' | 'snake' | 'four'

/** The best of each: points (more is better), or seconds and moves (fewer is). */
export const useScores = create<{ best: Partial<Record<GameId, number>> }>()(
  persist(() => ({ best: {} }), {
    name: 'truckplay.games',
    version: 1,
    storage: keptStorage(),
    merge: (stored, current) => {
      const best = (stored as { best?: Record<string, unknown> } | null)?.best ?? {}
      const kept = Object.entries(best).filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
      return { ...current, best: Object.fromEntries(kept) }
    },
  }),
)

/** Keeps `score` if it's better. */
export function keepBest(game: GameId, score: number, fewer = false): void {
  const { best } = useScores.getState()
  const was = best[game]
  if (was === undefined || (fewer ? score < was : score > was)) useScores.setState({ best: { ...best, [game]: score } })
}

export type Way = 'up' | 'down' | 'left' | 'right'
export type Random = () => number

// ---------- 2048 ----------

/** A row slid to its start, equal neighbours made one, and the points that makes. */
export function slideRow(row: readonly number[]): { row: number[]; points: number } {
  const tiles = row.filter((value) => value > 0)
  const out: number[] = []
  let points = 0
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === tiles[i + 1]) {
      out.push(tiles[i] * 2)
      points += tiles[i] * 2
      i++
    } else out.push(tiles[i])
  }
  return { row: [...out, ...Array<number>(row.length - out.length).fill(0)], points }
}

/** The four lines of a 4 by 4 board, each from the side it slides to. */
function lines(way: Way): number[][] {
  return [0, 1, 2, 3].map((line) =>
    [0, 1, 2, 3].map((at) => {
      const back = way === 'right' || way === 'down' ? 3 - at : at
      return way === 'left' || way === 'right' ? line * 4 + back : back * 4 + line
    }),
  )
}

export function merge(board: readonly number[], way: Way): { board: number[]; points: number; moved: boolean } {
  const next = [...board]
  let points = 0
  for (const line of lines(way)) {
    const slid = slideRow(line.map((at) => board[at]))
    line.forEach((at, i) => (next[at] = slid.row[i]))
    points += slid.points
  }
  return { board: next, points, moved: next.some((value, i) => value !== board[i]) }
}

export function withTile(board: readonly number[], random: Random = Math.random): number[] {
  const free = board.flatMap((value, i) => (value === 0 ? [i] : []))
  if (free.length === 0) return [...board]
  const at = free[Math.floor(random() * free.length)]
  const tile = random() < 0.9 ? 2 : 4
  return board.map((value, i) => (i === at ? tile : value))
}

export const stuck = (board: readonly number[]) =>
  (['up', 'down', 'left', 'right'] as const).every((way) => !merge(board, way).moved)

// ---------- Mines ----------

export const MINES = { columns: 10, rows: 8, mines: 12 }

/** The cells round `at`. */
export function around(at: number, { columns, rows } = MINES): number[] {
  const [x, y] = [at % columns, Math.floor(at / columns)]
  const cells: number[] = []
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [cx, cy] = [x + dx, y + dy]
      if ((dx || dy) && cx >= 0 && cy >= 0 && cx < columns && cy < rows) cells.push(cy * columns + cx)
    }
  }
  return cells
}

/** The mines, none at the first cell pressed or round it. */
export function layMines(first: number, random: Random = Math.random): Set<number> {
  const clear = new Set([first, ...around(first)])
  const cells = Array.from({ length: MINES.columns * MINES.rows }, (_, i) => i).filter((i) => !clear.has(i))
  const mines = new Set<number>()
  while (mines.size < MINES.mines) mines.add(cells.splice(Math.floor(random() * cells.length), 1)[0])
  return mines
}

export const minesRound = (at: number, mines: ReadonlySet<number>) => around(at).filter((i) => mines.has(i)).length

/** What's open after `at` is opened: with no mines round it, all round it too, and so on. */
export function openCell(at: number, open: ReadonlySet<number>, mines: ReadonlySet<number>): Set<number> {
  const next = new Set(open)
  const waiting = [at]
  while (waiting.length > 0) {
    const cell = waiting.pop()!
    if (next.has(cell)) continue
    next.add(cell)
    if (!mines.has(cell) && minesRound(cell, mines) === 0) waiting.push(...around(cell).filter((i) => !next.has(i)))
  }
  return next
}

// ---------- Pairs ----------

export function shuffled<T>(list: readonly T[], random: Random = Math.random): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// ---------- Snake ----------

export const FIELD = { columns: 20, rows: 13 }

export interface Snake {
  /** Head first. */
  body: number[]
  way: Way
  food: number
  over: boolean
}

const OPPOSITE: Record<Way, Way> = { up: 'down', down: 'up', left: 'right', right: 'left' }

export function food(body: readonly number[], random: Random = Math.random): number {
  const free = Array.from({ length: FIELD.columns * FIELD.rows }, (_, i) => i).filter((i) => !body.includes(i))
  return free[Math.floor(random() * free.length)] ?? -1
}

export function newSnake(random: Random = Math.random): Snake {
  const head = 6 * FIELD.columns + 8
  const body = [head, head - 1, head - 2]
  return { body, way: 'right', food: food(body, random), over: false }
}

/** One step the way `turn` says (never straight back); through a wall or itself, it's over. */
export function crawl(snake: Snake, turn: Way, random: Random = Math.random): Snake {
  if (snake.over) return snake
  const way = turn === OPPOSITE[snake.way] ? snake.way : turn
  const [x, y] = [snake.body[0] % FIELD.columns, Math.floor(snake.body[0] / FIELD.columns)]
  const nx = x + (way === 'right' ? 1 : way === 'left' ? -1 : 0)
  const ny = y + (way === 'down' ? 1 : way === 'up' ? -1 : 0)
  const head = ny * FIELD.columns + nx
  const ate = head === snake.food
  // The tail moves on as the head comes: only what stays is in the way.
  const rest = ate ? snake.body : snake.body.slice(0, -1)
  if (nx < 0 || ny < 0 || nx >= FIELD.columns || ny >= FIELD.rows || rest.includes(head))
    return { ...snake, way, over: true }
  const body = [head, ...rest]
  return { body, way, food: ate ? food(body, random) : snake.food, over: false }
}

// ---------- Four in a row ----------

/** 7 columns, 6 rows, from the top left: 0 free, 1 the player, 2 the truck. */
export const COLUMNS = 7
export const ROWS = 6
export type Side = 1 | 2

/** Where a disc in `column` lands; `null`: it's full. */
export function landing(board: readonly number[], column: number): number | null {
  for (let row = ROWS - 1; row >= 0; row--) if (board[row * COLUMNS + column] === 0) return row * COLUMNS + column
  return null
}

const FOURS: number[][] = []
for (let y = 0; y < ROWS; y++) {
  for (let x = 0; x < COLUMNS; x++) {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
      [-1, 1],
    ]) {
      const [ex, ey] = [x + dx * 3, y + dy * 3]
      if (ex < 0 || ex >= COLUMNS || ey >= ROWS) continue
      FOURS.push([0, 1, 2, 3].map((i) => (y + dy * i) * COLUMNS + x + dx * i))
    }
  }
}

/** The four in a row there is, or none. */
export const four = (board: readonly number[]) =>
  FOURS.find((cells) => board[cells[0]] !== 0 && cells.every((at) => board[at] === board[cells[0]])) ?? null

function worth(board: readonly number[]): number {
  let sum = 0
  for (const cells of FOURS) {
    const mine = cells.filter((at) => board[at] === 2).length
    const theirs = cells.filter((at) => board[at] === 1).length
    if (theirs === 0) sum += [0, 1, 6, 30, 0][mine]
    else if (mine === 0) sum -= [0, 1, 6, 36, 0][theirs]
  }
  return sum
}

/** The middle first: the best moves are found sooner, and the rest passed over. */
const ORDER = [3, 2, 4, 1, 5, 0, 6]
const WIN = 100_000

function look(board: number[], side: Side, depth: number, low: number, high: number): number {
  if (four(board)) return side === 2 ? -WIN - depth : WIN + depth
  if (depth === 0) return worth(board)
  let best = side === 2 ? -Infinity : Infinity
  for (const column of ORDER) {
    const at = landing(board, column)
    if (at === null) continue
    board[at] = side
    const value = look(board, side === 2 ? 1 : 2, depth - 1, low, high)
    board[at] = 0
    if (side === 2) low = Math.max(low, (best = Math.max(best, value)))
    else high = Math.min(high, (best = Math.min(best, value)))
    if (low >= high) break
  }
  // Full: a draw.
  return Number.isFinite(best) ? best : 0
}

/** The truck's column; `null`: the board is full. Four moves deep: a few milliseconds. */
export function reply(board: readonly number[]): number | null {
  let choice: { column: number; value: number } | null = null
  const copy = [...board]
  for (const column of ORDER) {
    const at = landing(copy, column)
    if (at === null) continue
    copy[at] = 2
    const value = look(copy, 1, 4, -Infinity, Infinity)
    copy[at] = 0
    if (!choice || value > choice.value) choice = { column, value }
  }
  return choice?.column ?? null
}
