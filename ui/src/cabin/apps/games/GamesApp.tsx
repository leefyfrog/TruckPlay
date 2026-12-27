import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useDriving } from '../../state/driving'
import { useLive } from '../../state/store'
import { useText } from '../../state/text'
import { Page } from '../truck/parts'
import {
  COLUMNS,
  crawl,
  FIELD,
  four,
  type GameId,
  keepBest,
  landing,
  layMines,
  merge,
  MINES,
  minesRound,
  newSnake,
  openCell,
  reply,
  ROWS,
  shuffled,
  type Snake,
  stuck,
  useScores,
  type Way,
  withTile,
} from './games'
import '../clock/clock.css'
import './games.css'

const GAMES: { id: GameId; name: string; how: string; colour: string; sign: string; best(score: number): string }[] = [
  {
    id: 'merge',
    name: '2048',
    how: 'Slide the tiles, join the equal ones',
    colour: '#e8a13a',
    sign: '2048',
    best: (n) => `Best ${n.toLocaleString('en-US')}`,
  },
  {
    id: 'four',
    name: 'Four in a row',
    how: 'You against your truck',
    colour: '#3f7df0',
    sign: '4',
    best: (n) => `${n} in a row won`,
  },
  {
    id: 'mines',
    name: 'Mines',
    how: 'Open every cell without a mine',
    colour: '#6a7484',
    sign: '✹',
    best: (n) => `Best ${n} s`,
  },
  {
    id: 'pairs',
    name: 'Pairs',
    how: 'Find the two that match',
    colour: '#b45cf0',
    sign: '?',
    best: (n) => `Best ${n} moves`,
  },
  { id: 'snake', name: 'Snake', how: 'Eat, grow, don’t bump', colour: '#36a853', sign: '§', best: (n) => `Best ${n}` },
]

/** Games for the rest stop. Everything's played with the mouse; nothing runs but the snake, and it waits with the game. */
export function GamesApp() {
  const text = useText()
  const [game, setGame] = useState<GameId | null>(null)
  const best = useScores((state) => state.best)
  const shown = GAMES.find(({ id }) => id === game)
  if (!shown) {
    return (
      <Page name={text.apps.games}>
        <div className="games-list">
          {GAMES.map(({ id, name, how, colour, sign, best: say }) => (
            <button key={id} type="button" onClick={() => setGame(id)}>
              <i style={{ background: colour }}>{sign}</i>
              <span>
                <b>{name}</b>
                <small>{how}</small>
                <small>{best[id] !== undefined ? say(best[id]) : 'Not played yet'}</small>
              </span>
            </button>
          ))}
        </div>
      </Page>
    )
  }
  return (
    <section className="app-panel truck-app games-play" aria-label={shown.name}>
      <button type="button" className="clock-small games-back" onClick={() => setGame(null)}>
        ‹ Games
      </button>
      {game === 'merge' && <Merge />}
      {game === 'four' && <Four />}
      {game === 'mines' && <Mines />}
      {game === 'pairs' && <Pairs />}
      {game === 'snake' && <SnakeGame />}
    </section>
  )
}

/** A game's board, and beside it its name, how it stands and its buttons. */
function Table({
  name,
  state,
  again,
  board,
  children,
}: {
  name: string
  state: string
  again(): void
  board: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="games-table">
      <div className="games-board">{board}</div>
      <div className="games-side">
        <h2>{name}</h2>
        <p role="status">{state}</p>
        {children}
        <button type="button" className="truck-action" onClick={again}>
          New game
        </button>
      </div>
    </div>
  )
}

/** The four ways, for the games that slide. */
function Arrows({ onWay }: { onWay(way: Way): void }) {
  const turn = { up: 0, right: 90, down: 180, left: 270 }
  return (
    <div className="games-arrows">
      {(['up', 'left', 'down', 'right'] as const).map((way) => (
        <button key={way} type="button" className={way} aria-label={way} onPointerDown={() => onWay(way)}>
          <svg viewBox="0 0 24 24" aria-hidden="true" style={{ rotate: `${turn[way]}deg` }}>
            <path
              d="M12 6v13M6 12l6-6 6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ))}
    </div>
  )
}

/** A swipe over the board, as on a touch screen. */
function useSwipe(onWay: (way: Way) => void) {
  const from = useRef<[number, number] | null>(null)
  return {
    'data-own-drag': true,
    onPointerDown: (event: PointerEvent) => {
      from.current = [event.clientX, event.clientY]
    },
    onPointerMove: (event: PointerEvent) => {
      if (!from.current) return
      const [dx, dy] = [event.clientX - from.current[0], event.clientY - from.current[1]]
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 36) return
      from.current = null
      onWay(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up')
    },
    onPointerUp: () => {
      from.current = null
    },
  }
}

const freshBoard = () => ({ board: withTile(withTile(Array<number>(16).fill(0))), points: 0 })

function Merge() {
  const [now, setNow] = useState(freshBoard)
  const over = stuck(now.board)
  const go = (way: Way) =>
    setNow((was) => {
      const next = merge(was.board, way)
      return next.moved ? { board: withTile(next.board), points: was.points + next.points } : was
    })
  useEffect(() => {
    if (now.points > 0) keepBest('merge', now.points)
  }, [now.points])
  const swipe = useSwipe(go)
  return (
    <Table
      name="2048"
      state={
        over
          ? `No moves left. ${now.points.toLocaleString('en-US')} points`
          : `${now.points.toLocaleString('en-US')} points`
      }
      again={() => setNow(freshBoard())}
      board={
        <div className="games-merge" {...swipe}>
          {now.board.map((value, i) => {
            const step = value > 0 ? Math.log2(value) : 0
            const style =
              value > 0
                ? {
                    background: `hsl(${Math.max(0, 48 - step * 5)} 85% ${Math.max(42, 74 - step * 3.4)}%)`,
                    color: step > 5 ? '#fff' : '#3d2b10',
                  }
                : undefined
            return (
              <i key={i} style={style} data-long={value > 512 || undefined}>
                {value || ''}
              </i>
            )
          })}
        </div>
      }
    >
      <Arrows onWay={go} />
    </Table>
  )
}

const EMPTY_FOUR = Array<number>(COLUMNS * ROWS).fill(0)
/** Before the truck moves, ms: seen, not at once. */
const THINKING = 450

function Four() {
  const [board, setBoard] = useState<number[]>(EMPTY_FOUR)
  const [turn, setTurn] = useState<1 | 2>(1)
  const won = four(board)
  const full = !won && board.every((cell) => cell !== 0)
  const streak = useRef(0)
  const over = won !== null || full
  useEffect(() => {
    if (won) {
      streak.current = board[won[0]] === 1 ? streak.current + 1 : 0
      if (streak.current > 0) keepBest('four', streak.current)
    }
    // Once as it's won: the board stays as it is until the next game.
  }, [won !== null])
  useEffect(() => {
    if (turn !== 2 || over) return
    const timer = setTimeout(() => {
      const column = reply(board)
      const at = column === null ? null : landing(board, column)
      if (at !== null) setBoard(board.map((cell, i) => (i === at ? 2 : cell)))
      setTurn(1)
    }, THINKING)
    return () => clearTimeout(timer)
  }, [turn, over, board])
  const drop = (column: number) => {
    const at = landing(board, column)
    if (over || turn !== 1 || at === null) return
    setBoard(board.map((cell, i) => (i === at ? 1 : cell)))
    setTurn(2)
  }
  return (
    <Table
      name="Four in a row"
      state={
        won
          ? board[won[0]] === 1
            ? 'You won!'
            : 'Your truck won'
          : full
            ? 'A draw'
            : turn === 1
              ? 'Your turn: yellow'
              : 'Your truck is thinking'
      }
      again={() => {
        setBoard(EMPTY_FOUR)
        setTurn(1)
      }}
      board={
        <div className="games-four">
          {board.map((cell, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Column ${(i % COLUMNS) + 1}`}
              data-side={cell || undefined}
              data-won={won?.includes(i) || undefined}
              onClick={() => drop(i % COLUMNS)}
            />
          ))}
        </div>
      }
    />
  )
}

function Mines() {
  const [mines, setMines] = useState<Set<number> | null>(null)
  const [open, setOpen] = useState<Set<number>>(new Set())
  const [flags, setFlags] = useState<Set<number>>(new Set())
  const [flagging, setFlagging] = useState(false)
  const started = useRef(0)
  const [seconds, setSeconds] = useState(0)
  const hit = mines !== null && [...open].some((at) => mines.has(at))
  const won = mines !== null && !hit && open.size === MINES.columns * MINES.rows - MINES.mines
  const over = hit || won
  useEffect(() => {
    if (!mines || over) return
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - started.current) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [mines, over])
  useEffect(() => {
    if (won) keepBest('mines', Math.max(1, Math.round((Date.now() - started.current) / 1000)), true)
  }, [won])
  const mark = (at: number) => {
    if (over || open.has(at)) return
    const next = new Set(flags)
    if (!next.delete(at)) next.add(at)
    setFlags(next)
  }
  const press = (at: number) => {
    if (over) return
    if (flagging) return mark(at)
    if (flags.has(at)) return
    const laid = mines ?? layMines(at)
    if (!mines) {
      started.current = Date.now()
      setMines(laid)
    }
    setOpen(openCell(at, open, laid))
  }
  return (
    <Table
      name="Mines"
      state={
        hit
          ? 'Boom. Try again?'
          : won
            ? `Cleared in ${seconds} s`
            : `${MINES.mines - flags.size} mines left · ${seconds} s`
      }
      again={() => {
        setMines(null)
        setOpen(new Set())
        setFlags(new Set())
        setSeconds(0)
      }}
      board={
        <div className="games-mines">
          {Array.from({ length: MINES.columns * MINES.rows }, (_, at) => {
            const mine = mines?.has(at) ?? false
            const shown = open.has(at) || (hit && mine)
            const round = shown && !mine && mines ? minesRound(at, mines) : 0
            return (
              <button
                key={at}
                type="button"
                data-open={shown || undefined}
                data-round={round || undefined}
                data-mine={(shown && mine) || undefined}
                aria-label={shown ? (mine ? 'Mine' : String(round)) : flags.has(at) ? 'Flag' : 'Closed'}
                onClick={() => press(at)}
                onContextMenu={(event) => {
                  event.preventDefault()
                  mark(at)
                }}
              >
                {shown ? (mine ? '✹' : round || '') : flags.has(at) ? '⚑' : ''}
              </button>
            )
          })}
        </div>
      }
    >
      <div className="truck-choice" role="group" aria-label="What a press does">
        <button type="button" aria-pressed={!flagging} onClick={() => setFlagging(false)}>
          Open
        </button>
        <button type="button" aria-pressed={flagging} onClick={() => setFlagging(true)}>
          Flag
        </button>
      </div>
    </Table>
  )
}

const FACES = ['⛽', '🚚', '🛞', '🗺️', '☕', '🏨', '🚧', '🌧️', '📦', '🔑']
const deal = () => shuffled([...FACES, ...FACES])

function Pairs() {
  const [cards, setCards] = useState(deal)
  const [found, setFound] = useState<string[]>([])
  const [up, setUp] = useState<number[]>([])
  const [moves, setMoves] = useState(0)
  const won = found.length === FACES.length
  useEffect(() => {
    if (up.length < 2) return
    const timer = setTimeout(() => setUp([]), 900)
    return () => clearTimeout(timer)
  }, [up])
  useEffect(() => {
    if (won) keepBest('pairs', moves, true)
  }, [won, moves])
  const press = (at: number) => {
    if (found.includes(cards[at]) || (up.length < 2 && up.includes(at))) return
    // Two up already, and in a hurry: they go down as this comes up.
    if (up.length !== 1) return setUp([at])
    setMoves(moves + 1)
    if (cards[up[0]] === cards[at]) {
      setFound([...found, cards[at]])
      setUp([])
    } else setUp([up[0], at])
  }
  return (
    <Table
      name="Pairs"
      state={won ? `All found in ${moves} moves` : `${found.length} of ${FACES.length} found · ${moves} moves`}
      again={() => {
        setCards(deal())
        setFound([])
        setUp([])
        setMoves(0)
      }}
      board={
        <div className="games-pairs">
          {cards.map((face, at) => {
            const shown = up.includes(at) || found.includes(face)
            return (
              <button
                key={at}
                type="button"
                data-up={shown || undefined}
                data-found={found.includes(face) || undefined}
                aria-label={shown ? face : 'Card'}
                onClick={() => press(at)}
              >
                {shown ? face : ''}
              </button>
            )
          })}
        </div>
      }
    />
  )
}

/** The snake's step, ms: from the first down to the last, a little faster with each bite. */
const pace = (length: number) => Math.max(90, 210 - length * 4)

function SnakeGame() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [snake, setSnake] = useState<Snake>(newSnake)
  const [on, setOn] = useState(false)
  // Two turns quickly after each other: one a step.
  const turns = useRef<Way[]>([])
  const waits = useLive((state) => (state.telemetry?.paused ?? false) || !state.gameShown || !state.watched)
  const shut = useDriving((state) => state.shut)
  const length = snake.body.length
  const points = length - 3
  useEffect(() => {
    if (!on || snake.over || waits || shut) return
    const timer = setInterval(() => setSnake((was) => crawl(was, turns.current.shift() ?? was.way)), pace(length))
    return () => clearInterval(timer)
  }, [on, snake.over, waits, shut, length])
  useEffect(() => {
    if (snake.over && points > 0) keepBest('snake', points)
  }, [snake.over, points])
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    const cell = 30
    context.clearRect(0, 0, FIELD.columns * cell, FIELD.rows * cell)
    const put = (at: number, colour: string, less: number) => {
      context.fillStyle = colour
      context.beginPath()
      context.roundRect(
        (at % FIELD.columns) * cell + less,
        Math.floor(at / FIELD.columns) * cell + less,
        cell - less * 2,
        cell - less * 2,
        8,
      )
      context.fill()
    }
    if (snake.food >= 0) put(snake.food, '#ff453a', 5)
    snake.body.forEach((at, i) => put(at, i === 0 ? '#7ee094' : '#30b455', 1.5))
  }, [snake])
  const go = useCallback((way: Way) => {
    if (turns.current.length < 2) turns.current.push(way)
    setOn(true)
  }, [])
  const swipe = useSwipe(go)
  return (
    <Table
      name="Snake"
      state={snake.over ? `Ouch. ${points} eaten` : on ? `${points} eaten` : 'Press an arrow to start'}
      again={() => {
        turns.current = []
        setSnake(newSnake())
        setOn(false)
      }}
      board={
        <canvas ref={canvas} width={FIELD.columns * 30} height={FIELD.rows * 30} className="games-snake" {...swipe} />
      }
    >
      <Arrows onWay={go} />
    </Table>
  )
}
