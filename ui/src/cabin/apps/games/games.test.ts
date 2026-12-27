import { describe, expect, it } from 'vitest'
import {
  COLUMNS,
  crawl,
  FIELD,
  four,
  landing,
  layMines,
  merge,
  MINES,
  minesRound,
  newSnake,
  openCell,
  reply,
  ROWS,
  slideRow,
  stuck,
  withTile,
} from './games'

describe('2048', () => {
  it('joins each tile once', () => {
    expect(slideRow([2, 2, 2, 2])).toEqual({ row: [4, 4, 0, 0], points: 8 })
    expect(slideRow([4, 2, 2, 0])).toEqual({ row: [4, 4, 0, 0], points: 4 })
    expect(slideRow([0, 2, 0, 4])).toEqual({ row: [2, 4, 0, 0], points: 0 })
  })
  it('slides every way', () => {
    const board = [2, 0, 0, 2, ...Array<number>(12).fill(0)]
    expect(merge(board, 'left').board[0]).toBe(4)
    expect(merge(board, 'right').board[3]).toBe(4)
    expect([merge(board, 'down').board[12], merge(board, 'down').board[15]]).toEqual([2, 2])
    expect(merge(board, 'up').moved).toBe(false)
  })
  it('knows when it is stuck', () => {
    const full = Array.from({ length: 16 }, (_, i) => ((i + Math.floor(i / 4)) % 2 ? 2 : 4))
    expect(stuck(full)).toBe(true)
    expect(stuck(withTile(Array<number>(16).fill(0)))).toBe(false)
  })
})

describe('mines', () => {
  it('never puts one at the first press, and opens the empty round it', () => {
    for (let i = 0; i < 50; i++) {
      const at = Math.floor(Math.random() * MINES.columns * MINES.rows)
      const mines = layMines(at)
      expect(mines.size).toBe(MINES.mines)
      expect(minesRound(at, mines)).toBe(0)
      const open = openCell(at, new Set(), mines)
      expect(open.size).toBeGreaterThan(3)
      expect([...open].some((cell) => mines.has(cell))).toBe(false)
    }
  })
})

describe('snake', () => {
  it('eats, grows, and ends at a wall', () => {
    let snake = { ...newSnake(), food: newSnake().body[0] + 1 }
    snake = crawl(snake, 'right')
    expect(snake.body).toHaveLength(4)
    // Straight back isn't a way.
    expect(crawl(snake, 'left').way).toBe('right')
    snake = { ...snake, food: -1 }
    for (let i = 0; i < FIELD.columns; i++) snake = crawl(snake, 'right')
    expect(snake.over).toBe(true)
  })
})

describe('four in a row', () => {
  const play = (moves: string) => {
    const board = Array<number>(COLUMNS * ROWS).fill(0)
    ;[...moves].forEach((column, i) => (board[landing(board, Number(column))!] = i % 2 === 0 ? 1 : 2))
    return board
  }
  it('sees one', () => {
    expect(four(play('0101010'))).not.toBeNull()
    expect(four(play('010101'))).toBeNull()
  })
  it('stops the player, and takes a win', () => {
    // The player has three in column 0.
    expect(reply(play('01020'))).toBe(0)
    // The truck has three in column 1, and the player three in column 0: it wins.
    expect(reply(play('0101016'))).toBe(1)
  })
})
