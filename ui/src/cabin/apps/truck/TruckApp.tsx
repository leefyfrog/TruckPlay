import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { formatGear, roadSpeed } from '../../../shared/format'
import { formatDeadline } from '../../dashboard/destination'
import { useClockStyle } from '../../state/hooks'
import { useLive } from '../../state/store'
import { useText } from '../../state/text'
import {
  achievements,
  clearDeliveries,
  damages,
  type Delivery,
  type Helpers,
  inConsumption,
  inDistance,
  inPressure,
  inTemperature,
  money,
  OVERS,
  resetTrip,
  scoreOf,
  setHelper,
  setOver,
  setSpoken,
  useDrive,
} from './drive'
import { Card, Choice, Empty, Meter, Page, Toggle, type Tone } from './parts'

const TABS = ['Drive', 'Truck', 'Job', 'Trip', 'Log', 'Records', 'Helpers'] as const
type Tab = (typeof TABS)[number]
/** The page shown last: the app opens on it again. */
let last: Tab = 'Drive'

/** From this much damage (0 to 1) a part's bar warns, and is bad. */
const WORN = 0.05
const BAD = 0.15

/**
 * Truck: the driving in big figures, how the truck is, the job, the trip and how well it's driven, the deliveries made
 * with their records, and the driving's helpers (drive.ts, helpers.ts).
 */
export function TruckApp() {
  const text = useText()
  const [tab, setTab] = useState<Tab>(last)
  const choose = (next: Tab) => {
    last = next
    setTab(next)
  }
  return (
    <Page name={text.apps.truck} tabs={TABS} tab={tab} onTab={choose}>
      {tab === 'Drive' && <Driving />}
      {tab === 'Truck' && <Gauges />}
      {tab === 'Job' && <JobPage />}
      {tab === 'Trip' && <TripPage />}
      {tab === 'Log' && <Deliveries />}
      {tab === 'Records' && <RecordsPage />}
      {tab === 'Helpers' && <HelpersPage />}
    </Page>
  )
}

const NO_TRUCK = <Empty title="No truck yet" text="Get in your truck and turn its electrics on." />

/** Minutes until something: "3:20", or "Now". */
const until = (minutes: number) =>
  minutes <= 0 ? 'Now' : `${Math.floor(minutes / 60)}:${String(Math.floor(minutes % 60)).padStart(2, '0')}`

/** The dial: three quarters of a circle, from the lower left round to the lower right. */
const RADIUS = 130
const ROUND = 2 * Math.PI * RADIUS
const SWEEP = 0.75

/** The driving: speed on a dial with the limit marked, gear, revs, cruise control, and the lamps. Whole figures only,
 * so it's drawn again as one changes, not with every word of the game's. */
function Driving() {
  const mph = useLive((state) => state.mph)
  const now = useLive(
    useShallow((state) => {
      const t = state.telemetry
      if (!t) return null
      return {
        speed: roadSpeed(t.speed, state.mph),
        limit: t.navigationSpeedLimit > 0 ? roadSpeed(t.navigationSpeedLimit, state.mph) : 0,
        cruise: t.cruiseControlSpeed > 0 ? roadSpeed(t.cruiseControlSpeed, state.mph) : 0,
        rpm: Math.round(t.engineRpm / 50) * 50,
        gear: formatGear(t.displayedGear),
        left: t.leftBlinker,
        right: t.rightBlinker,
        low: t.lowBeam,
        high: t.highBeam,
        brake: t.parkingBrake,
        engine: t.engineEnabled,
      }
    }),
  )
  const over = useDrive((state) => state.over)
  const score = useDrive((state) => scoreOf(state.trip))
  if (!now) return NO_TRUCK
  const top = mph ? 90 : 140
  const along = (value: number) => Math.min(1, Math.max(0, value / top))
  const fast = now.limit > 0 && now.speed > now.limit + (mph ? over / 1.609344 : over)
  const mark = (0.375 + along(now.limit) * SWEEP) * 2 * Math.PI
  const at = (radius: number) => [150 + Math.cos(mark) * radius, 150 + Math.sin(mark) * radius]
  const [[x1, y1], [x2, y2]] = [at(RADIUS - 16), at(RADIUS + 16)]
  return (
    <div className="truck-drive">
      <div className="truck-dial" data-fast={fast || undefined}>
        <svg viewBox="0 0 300 300" aria-hidden="true">
          <g fill="none" strokeWidth="20" strokeLinecap="round" transform="rotate(135 150 150)">
            <circle
              cx="150"
              cy="150"
              r={RADIUS}
              className="truck-dial-back"
              strokeDasharray={`${ROUND * SWEEP} ${ROUND}`}
            />
            <circle
              cx="150"
              cy="150"
              r={RADIUS}
              className="truck-dial-now"
              strokeDasharray={`${Math.max(0.1, ROUND * SWEEP * along(now.speed))} ${ROUND}`}
            />
          </g>
          {now.limit > 0 && <line x1={x1} y1={y1} x2={x2} y2={y2} className="truck-dial-limit" />}
        </svg>
        <div className="truck-dial-words">
          <strong>{now.speed}</strong>
          <span>{mph ? 'mph' : 'km/h'}</span>
          <b>{now.gear}</b>
        </div>
      </div>
      <div className="truck-drive-side">
        <div className="truck-lamps">
          <Lamp on={now.left} colour="#30d158" name="Left signal" path="M13 5 5 12l8 7v-4h6V9h-6Z" />
          <Lamp
            on={now.low}
            colour="#30d158"
            name="Headlights"
            path="M12 5c5 0 8 3 8 7s-3 7-8 7ZM9 7 3 9M9 11l-6 2M9 15l-6 2"
          />
          <Lamp
            on={now.high}
            colour="#0a84ff"
            name="High beam"
            path="M12 5c5 0 8 3 8 7s-3 7-8 7ZM9 7H3M9 12H3M9 17H3"
          />
          <Lamp
            on={now.brake}
            colour="#ff453a"
            name="Parking brake"
            path="M10 16V8h2.5a2.5 2.5 0 0 1 0 5H10M4.5 6a9 9 0 0 0 0 12M19.5 6a9 9 0 0 1 0 12"
            line
          />
          <Lamp on={now.right} colour="#30d158" name="Right signal" path="m11 5 8 7-8 7v-4H5V9h6Z" />
        </div>
        <div className="truck-cards">
          <Card title="Limit" value={now.limit > 0 ? String(now.limit) : '–'} tone={fast ? 'bad' : undefined} />
          <Card title="Cruise" value={now.cruise > 0 ? String(now.cruise) : 'Off'} />
          <Card
            title="Engine"
            value={now.engine ? `${now.rpm.toLocaleString('en-US')} rpm` : 'Off'}
            share={now.rpm / 2500}
            // The green band of a truck's engine; past it, it's only noise and fuel.
            tone={now.rpm > 1900 ? 'warn' : undefined}
          />
          <Card title="Driving score" value={score === null ? '–' : String(score)} tone={toneOf(score)} />
        </div>
      </div>
    </div>
  )
}

const toneOf = (score: number | null): Tone | undefined =>
  score === null ? undefined : score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad'

function Lamp({
  on,
  colour,
  name,
  path,
  line,
}: {
  on: boolean
  colour: string
  name: string
  path: string
  line?: boolean
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="truck-lamp"
      role="img"
      aria-label={`${name}, ${on ? 'on' : 'off'}`}
      style={on ? { color: colour } : undefined}
    >
      <path
        d={path}
        fill={line ? 'none' : 'currentColor'}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function Gauges() {
  const vehicle = useDrive((state) => state.vehicle)
  const mph = useLive((state) => state.mph)
  // Whole figures: drawn again as they change, not with every word of the game's.
  const fuel = useLive((state) => Math.round(state.telemetry?.fuel ?? 0))
  const range = useLive((state) => Math.round(state.telemetry?.fuelRange ?? 0))
  if (!vehicle) return NO_TRUCK
  const { restIn, fuelCapacity, adBlueCapacity } = vehicle
  const consumption = inConsumption(vehicle.consumption, 1, mph)
  const full = fuelCapacity > 0 ? fuel / fuelCapacity : undefined
  return (
    <>
      <div className="truck-cards">
        <Card
          title="Fuel"
          value={mph ? `${Math.round(fuel / 3.785412)} gal` : `${fuel} L`}
          note={range > 0 ? `${inDistance(range, mph)} left` : null}
          share={full}
          tone={full !== undefined && full < 0.1 ? 'bad' : full !== undefined && full < 0.2 ? 'warn' : undefined}
        />
        {vehicle.restKnown && (
          <Card
            title="Rest in"
            value={until(restIn)}
            note="Hours of driving left"
            share={restIn / 660}
            tone={restIn <= 30 ? 'bad' : restIn <= 90 ? 'warn' : undefined}
          />
        )}
        <Card
          title="Engine"
          value={inTemperature(vehicle.waterTemperature, mph)}
          note={`Oil ${inTemperature(vehicle.oilTemperature, mph)}`}
          tone={vehicle.waterTemperature > 105 ? 'bad' : undefined}
        />
        <Card
          title="Air pressure"
          value={inPressure(vehicle.airPressure, mph)}
          note={vehicle.airPressure < 65 ? 'Too low for the brakes' : 'Brakes ready'}
          tone={vehicle.airPressure < 65 ? 'bad' : undefined}
        />
        {adBlueCapacity > 0 && (
          <Card
            title="AdBlue"
            value={mph ? `${Math.round(vehicle.adBlue / 3.785412)} gal` : `${Math.round(vehicle.adBlue)} L`}
            share={vehicle.adBlue / adBlueCapacity}
            tone={vehicle.adBlue / adBlueCapacity < 0.1 ? 'warn' : undefined}
          />
        )}
        <Card title="Battery" value={`${vehicle.batteryVoltage.toFixed(1)} V`} />
        <Card
          title="Odometer"
          value={inDistance(vehicle.odometer, mph)}
          note={consumption && `Average ${consumption}`}
        />
      </div>
      <h3>Damage</h3>
      <ul className="truck-damage">
        {damages(vehicle).map(({ part, share }) => (
          <li key={part} data-tone={share >= BAD ? 'bad' : share >= WORN ? 'warn' : undefined}>
            <span>{part}</span>
            <Meter share={share} />
            <b>{Math.round(share * 100)}%</b>
          </li>
        ))}
      </ul>
    </>
  )
}

function JobPage() {
  const text = useText()
  const clock = useClockStyle()
  const job = useLive((state) => state.job)
  const mph = useLive((state) => state.mph)
  const time = useLive((state) => state.telemetry?.gameTime ?? 0)
  // To the kilometre, and the minute.
  const left = useLive((state) => Math.round((state.telemetry?.navigationDistance ?? 0) / 1000))
  const minutes = useLive((state) => Math.round((state.telemetry?.navigationTime ?? 0) / 60))
  const vehicle = useDrive((state) => state.vehicle)
  const game = useDrive((state) => state.game)
  if (!job) return <Empty title="No job right now" text="Take one in the game, and it’s shown here." />
  const { cargo, cargoMass, cargoLoaded, plannedDistanceKm: planned, income, deliveryTime } = job
  const due = deliveryTime - time
  const spare = cargoLoaded && left > 0 ? due - minutes : null
  const company = (name: string, city: string) => [name, city].filter(Boolean).join(', ')
  return (
    <>
      <article className="truck-card truck-job">
        <div className="truck-value">{cargo || 'Special transport'}</div>
        <div className="truck-note">
          {company(job.sourceCompany, job.sourceCity)} to {company(job.destinationCompany, job.destinationCity)}
        </div>
        {cargoLoaded && planned > 0 && left > 0 && <Meter share={1 - left / planned} />}
        <div className="truck-note">
          {!cargoLoaded
            ? 'On the way to pick it up'
            : left > 0
              ? `${inDistance(left, mph)} to go`
              : 'Set the job as your destination to see how far it is'}
        </div>
      </article>
      <div className="truck-cards">
        <Card
          title="Pays"
          value={money(income, game)}
          note={
            planned > 0
              ? `${money(income / (mph ? planned / 1.609344 : planned), game)} a ${mph ? 'mile' : 'km'}`
              : null
          }
        />
        <Card
          title="Due"
          value={due <= 0 ? 'Late' : until(due)}
          note={formatDeadline(deliveryTime, time, text.days, clock)}
          tone={due <= 0 ? 'bad' : undefined}
        />
        {spare !== null && (
          <Card
            title={spare >= 0 ? 'Time to spare' : 'Late by'}
            value={until(Math.max(1, Math.abs(spare)))}
            note="Not counting rest"
            tone={spare < 0 ? 'bad' : spare < 60 ? 'warn' : 'good'}
          />
        )}
        {cargoMass > 0 && (
          <Card
            title="Weight"
            value={
              mph
                ? `${Math.round(cargoMass * 2.204623).toLocaleString('en-US')} lb`
                : `${(cargoMass / 1000).toFixed(1)} t`
            }
          />
        )}
        {planned > 0 && <Card title="Distance" value={inDistance(planned, mph)} />}
        {vehicle && (
          <Card
            title="Cargo damage"
            value={`${Math.round(vehicle.cargoDamage * 100)}%`}
            tone={vehicle.cargoDamage >= WORN ? 'bad' : vehicle.cargoDamage > 0.005 ? 'warn' : 'good'}
          />
        )}
      </div>
    </>
  )
}

function TripPage() {
  const trip = useDrive((state) => state.trip)
  const mph = useLive((state) => state.mph)
  const hours = trip.minutes / 60
  const speed = (perHour: number) => `${Math.round(mph ? perHour / 1.609344 : perHour)} ${mph ? 'mph' : 'km/h'}`
  const score = scoreOf(trip)
  const share = trip.seconds > 0 ? Math.round((trip.speeding / trip.seconds) * 100) : 0
  return (
    <>
      <div className="truck-cards">
        <Card
          title="Driving score"
          value={score === null ? '–' : `${score} of 100`}
          note={score === null ? 'After 10 km' : null}
          share={score === null ? undefined : score / 100}
          tone={toneOf(score)}
        />
        <Card title="Hard braking" value={String(trip.hardBrakes)} note={trip.hardBrakes === 1 ? 'Time' : 'Times'} />
        <Card
          title="Speeding"
          value={`${share}%`}
          note="Of your driving"
          tone={share >= 20 ? 'bad' : share >= 5 ? 'warn' : undefined}
        />
        <Card title="Distance" value={inDistance(trip.distance, mph)} />
        <Card title="Driving time" value={until(Math.max(0.01, trip.minutes))} note="Game time" />
        <Card title="Average speed" value={hours > 0.02 ? speed(trip.distance / hours) : '–'} />
        <Card title="Top speed" value={speed(trip.topSpeed * 3.6)} />
        <Card
          title="Fuel used"
          value={mph ? `${(trip.fuel / 3.785412).toFixed(1)} gal` : `${trip.fuel.toFixed(1)} L`}
          note={trip.distance >= 1 ? inConsumption(trip.fuel, trip.distance, mph) : null}
        />
      </div>
      <button type="button" className="truck-action" onClick={resetTrip}>
        Start a new trip
      </button>
    </>
  )
}

/** The bars show this many deliveries. */
const BARS = 14

function Deliveries() {
  const deliveries = useDrive((state) => state.deliveries)
  const totals = useDrive((state) => state.totals)
  const mph = useLive((state) => state.mph)
  const [asking, setAsking] = useState(false)
  const game = deliveries[0]?.game ?? null
  const nothing = deliveries.length === 0 && totals.fines === 0 && totals.tolls === 0
  if (nothing)
    return <Empty title="No deliveries yet" text="Finish a job, and it’s listed here with what you earned." />
  const bars = deliveries.slice(0, BARS).reverse()
  const most = Math.max(1, ...bars.map(({ amount }) => amount))
  return (
    <>
      <div className="truck-cards">
        <Card
          title="Earned"
          value={money(totals.earned, game)}
          note={count(totals.deliveries, 'delivery', 'deliveries')}
        />
        <Card title="Driven on jobs" value={inDistance(totals.distance, mph)} />
        <Card title="Fines" value={money(totals.fined, game)} note={count(totals.fines, 'fine', 'fines')} />
        <Card title="Tolls" value={money(totals.tolls, game)} />
      </div>
      {bars.length >= 3 && (
        <article className="truck-card truck-earnings">
          <h2>What your last {bars.length} deliveries paid</h2>
          <div
            className="truck-bars"
            role="img"
            aria-label={`From ${money(Math.min(...bars.map((b) => b.amount)), game)} to ${money(most, game)}`}
          >
            {bars.map(({ amount, at }, i) => (
              <i key={`${at}:${i}`} style={{ height: `${Math.max(3, (amount / most) * 100)}%` }} />
            ))}
          </div>
          <div className="truck-note">Most: {money(most, game)}</div>
        </article>
      )}
      <ul className="truck-list">
        {deliveries.map((delivery, i) => (
          <DeliveryRow key={`${delivery.at}:${i}`} delivery={delivery} mph={mph} />
        ))}
      </ul>
      <button
        type="button"
        className="truck-action"
        onClick={() => {
          if (asking) clearDeliveries()
          setAsking(!asking)
        }}
      >
        {asking ? 'Press again to clear it and your records' : 'Clear the list'}
      </button>
    </>
  )
}

const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

function DeliveryRow({ delivery, mph }: { delivery: Delivery; mph: boolean }) {
  const text = useText()
  const clock = useClockStyle()
  const { cargo, from, to, amount, distance, damage, at, game } = delivery
  // The day by its name, whatever today is (another day's asked for, so it's always said).
  const when = formatDeadline(at, at + 1440, text.days, clock)
  const detail = [
    when,
    inDistance(distance, mph),
    damage >= 0.005 ? `${Math.round(damage * 100)}% damage` : 'No damage',
  ]
  return (
    <li>
      <span>
        <b>{cargo || 'Delivery'}</b>
        <small>{[from && to ? `${from} to ${to}` : to || from, ...detail].filter(Boolean).join(' · ')}</small>
      </span>
      <strong>{money(amount, game)}</strong>
    </li>
  )
}

function RecordsPage() {
  const totals = useDrive((state) => state.totals)
  const records = useDrive((state) => state.records)
  const game = useDrive((state) => state.game ?? state.deliveries[0]?.game ?? null)
  const mph = useLive((state) => state.mph)
  const all = achievements({ totals, records })
  const done = all.filter(({ have, need }) => have >= need)
  const rate = mph ? records.bestRate * 1.609344 : records.bestRate
  return (
    <>
      <div className="truck-cards">
        <Card title="Best payday" value={money(records.bestPay, game)} />
        <Card
          title="Best rate"
          value={money(rate, game)}
          note={`A ${mph ? 'mile' : 'km'}, jobs over ${inDistance(50, mph)}`}
        />
        <Card title="Longest job" value={inDistance(records.longest, mph)} />
        <Card title="Top speed" value={`${roadSpeed(records.topSpeed, mph)} ${mph ? 'mph' : 'km/h'}`} />
        <Card
          title="Best driving score"
          value={records.bestScore > 0 ? String(records.bestScore) : '–'}
          note={`Trips over ${inDistance(100, mph)}`}
        />
        <Card title="Cities delivered to" value={String(records.cities.length)} />
      </div>
      <h3>
        Achievements, {done.length} of {all.length}
      </h3>
      <ul className="truck-badges">
        {all.map(({ name, detail, have, need }) => (
          <li key={name} data-done={have >= need || undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M7 4h10v5a5 5 0 0 1-10 0ZM7 5.5H4c0 3 1.2 4.7 3.4 5M17 5.5h3c0 3-1.2 4.7-3.4 5M12 14v4M8 20h8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>
              <b>{name}</b>
              <small>{detail}</small>
              {have < need && <Meter share={have / need} />}
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

const SPOKEN: [keyof Helpers, string, string][] = [
  ['directions', 'Directions', 'Says each turn before you get to it.'],
  ['speeding', 'Speeding', 'Tells you when you’re over the limit for a few seconds.'],
  ['reminders', 'Rest and fuel', 'Tells you when you must rest soon, and when fuel is low.'],
  ['warnings', 'Truck warnings', 'New damage, a hot engine, low air, the parking brake, no headlights at night.'],
  ['signals', 'Turn signal', 'Tells you when you left it on.'],
  ['jobs', 'Jobs', 'New jobs, what a delivery paid, fines, and when you’ll be late.'],
  ['weather', 'Weather', 'Tells you when rain is coming and when it clears.'],
  ['welcome', 'Greeting', 'Says hello and your plan as you start the engine.'],
  ['breaks', 'Real breaks', 'Reminds you to stretch after 2 hours of playing.'],
]

const SILENT: [keyof Helpers, string, string][] = [
  ['louder', 'Louder at speed', 'Turns the music up a little as you go faster.'],
  ['radioOn', 'Radio on start', 'Plays your last station as you start the engine.'],
  ['nightDim', 'Dim at night', 'Makes this screen darker from 21:00 to 6:00.'],
  ['widget', 'Dashboard card', 'Shows rest, fuel and your score on the Dashboard where there’s room.'],
]

function HelpersPage() {
  const helpers = useDrive((state) => state.helpers)
  const over = useDrive((state) => state.over)
  const mph = useLive((state) => state.mph)
  const rows = (list: typeof SPOKEN) =>
    list.map(([id, name, detail]) => (
      <Toggle key={id} name={name} detail={detail} on={helpers[id]} onChange={() => setHelper(id, !helpers[id])} />
    ))
  const all = SPOKEN.every(([id]) => helpers[id])
  return (
    <>
      <h3>Spoken, in English</h3>
      <ul className="truck-list">{rows(SPOKEN)}</ul>
      <button type="button" className="truck-action" onClick={() => setSpoken(!all)}>
        {all ? 'Turn them all off' : 'Turn them all on'}
      </button>
      <h3>Speeding counts from</h3>
      <Choice
        label="Speeding counts from"
        options={OVERS.map(
          (each) => [each, each === 0 ? 'The limit' : `${mph ? Math.round(each / 1.609344) : each} over`] as const,
        )}
        value={over as (typeof OVERS)[number]}
        onChange={setOver}
      />
      <h3>More</h3>
      <ul className="truck-list">{rows(SILENT)}</ul>
    </>
  )
}

/** The Dashboard's card (Helpers › Dashboard card): rest, fuel and score, where the column has room. */
export function TruckWidget() {
  const text = useText()
  const mph = useLive((state) => state.mph)
  const range = useLive((state) => Math.round(state.telemetry?.fuelRange ?? 0))
  const rest = useDrive(({ vehicle }) => (vehicle?.restKnown ? vehicle.restIn : null))
  const score = useDrive((state) => scoreOf(state.trip))
  return (
    <article className="widget glass lg-system job">
      <div className="kicker">{text.apps.truck}</div>
      <div className="destination">{range > 0 ? `${inDistance(range, mph)} of fuel` : 'Fuel unknown'}</div>
      <div className={rest !== null && rest <= 30 ? 'deadline late' : 'deadline'}>
        {[
          rest !== null ? (rest <= 0 ? 'Rest now' : `Rest in ${until(rest)}`) : null,
          score !== null ? `Score ${score}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </div>
    </article>
  )
}
