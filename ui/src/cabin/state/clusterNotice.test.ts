import { describe, expect, it } from 'vitest'
import { clusterNotice } from './clusterNotice'

describe('a notice on the cluster', () => {
  it.each([
    ['Slow down. The limit is 80.', { icon: 'speed', title: 'Slow down', words: 'The limit is 80' }],
    ['Achievement: Night owl', { icon: 'award', title: 'Achievement', words: 'Night owl' }],
    ['Fuel is low. The nearest gas station is 12 km away.', { icon: 'fuel', title: 'Fuel is low', words: 'The nearest gas station is 12 km away' }],
    ['Alarm. It’s 6:30.', { icon: 'bell', title: 'Alarm', words: 'It’s 6:30' }],
    ['Average 58.5 a second', { icon: 'bell', title: 'Average 58.5 a second', words: '' }],
  ])('%s', (text, shown) => expect(clusterNotice(text)).toEqual(shown))
})
