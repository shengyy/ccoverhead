import type { ClientModule } from 'claude-code'
import { ACTIVITY_FRAMES, ACTIVITY_FRAME_MS, activityGlyphs } from './activity'

// surface.every is canceled on unmount. Keep a single surface clock when the spinner count changes.
const Activity: ClientModule<{ color: string; count: number }, number> = (props, surface) => {
  if (surface.state === undefined) {
    surface.setState(0)
    surface.every(ACTIVITY_FRAME_MS, () => {
      surface.setState(((surface.state ?? 0) + 1) % ACTIVITY_FRAMES.length)
    })
  }
  return surface.elements.Text({ color: props.color, children: activityGlyphs(props.count, surface.state ?? 0) })
}

export default Activity
