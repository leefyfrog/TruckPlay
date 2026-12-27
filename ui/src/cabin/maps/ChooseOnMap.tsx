import { useEffect, useState } from 'react'
import { useText } from '../state/text'
import { nearestCity } from '../dashboard/destination'
import { liveMapCentre, onMapSettled } from './liveMap'
import { useMapData } from './mapData'
import { chosenOnMap, openSearch, stopChoosing, useMapPanel } from './mapPanel'
import { PinGlyph } from './PlaceBadge'
import { useMapWords } from './words'

/**
 * Choose on map: a pin stands in the map's middle, the map is moved under it, and the card below says near which city it is.
 * Choosing takes the road nearest the pin (or the map's own place right under it) to its card, where Go is.
 */
export function ChooseOnMap() {
  const choosing = useMapPanel((state) => state.choosing)
  return choosing ? <Choosing /> : null
}

function Choosing() {
  const text = useText()
  const words = useMapWords()
  const labels = useMapData()?.labels
  const [city, setCity] = useState<string | null>(null)
  const [state, setState] = useState<'choose' | 'asking' | 'noRoad'>('choose')
  useEffect(() => {
    const settled = () => {
      const centre = liveMapCentre()
      setCity(centre && labels ? nearestCity(centre, labels) : null)
      setState((now) => (now === 'noRoad' ? 'choose' : now))
    }
    settled()
    return onMapSettled(settled)
  }, [labels])

  const choose = async () => {
    setState('asking')
    const place = await chosenOnMap()
    // Cancelled meanwhile.
    if (!useMapPanel.getState().choosing) return
    if (place) openSearch(place)
    else setState('noRoad')
  }

  return (
    <>
      <div className="choose-pin" aria-hidden>
        <PinGlyph />
        <i />
      </div>
      <div className="choose-card glass" role="dialog" aria-label={words.chooseOnMap}>
        <div className="choose-words">
          <b>{state === 'noRoad' ? words.noRoad : city ? words.near(city) : text.mapPoint}</b>
          <span>{words.moveMap}</span>
        </div>
        <div className="choose-actions">
          <button type="button" className="destination-action" onClick={stopChoosing}>
            {words.cancel}
          </button>
          <button
            type="button"
            className="destination-action primary"
            disabled={state === 'asking'}
            onClick={choose}
          >
            {words.choose}
          </button>
        </div>
      </div>
    </>
  )
}
