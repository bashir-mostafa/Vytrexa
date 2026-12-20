let pending = 0
const listeners = new Set<() => void>()

export function subscribeToRequests(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getPendingRequests() {
  return pending
}

export function requestStarted() {
  pending += 1
  listeners.forEach((listener) => listener())
}

export function requestFinished() {
  pending = Math.max(0, pending - 1)
  listeners.forEach((listener) => listener())
}
