import { record } from 'rrweb'
import { privateNode } from './elements'
import { scrubRecord } from './privacy'
import type { EventData } from './transport'

export interface Capture {
  stop: () => void
  id: (n: Element) => number
  checkpoint: () => void
}
export function capture(
  block: string,
  mask: boolean,
  moveMs: number,
  emit: (data: EventData) => void,
): Capture | undefined {
  let active = true
  // Also check the live mirror. A previously public ancestor may gain a
  // private class between the initial snapshot and a descendant mutation.
  const hidden = (id: number) => {
    const node = record.mirror.getNode(id)
    return !node?.isConnected || privateNode(node, block + ',textarea,option')
  }
  const dispose = record({
    emit(event) {
      if (!active) return
      try {
        const clean = scrubRecord(event, mask, hidden)
        if (clean) emit(clean)
      } catch {
        /* Drop unsupported frames. */
      }
    },
    blockSelector: block,
    ignoreSelector: block,
    maskAllInputs: true,
    maskInputFn: () => '••••',
    maskTextSelector: mask ? '*' : undefined,
    maskTextFn: () => '••••',
    slimDOMOptions: true,
    inlineStylesheet: true,
    inlineImages: false,
    recordCrossOriginIframes: false,
    collectFonts: false,
    recordCanvas: false,
    sampling: { mousemove: moveMs, scroll: 150, input: 'last' },
    checkoutEveryNms: 120_000,
    recordAfter: 'DOMContentLoaded',
    errorHandler: () => true,
  })
  if (!dispose) return
  return {
    stop() {
      active = false
      dispose()
    },
    id: (n) => record.mirror.getId(n),
    checkpoint: () => record.takeFullSnapshot(true),
  }
}
