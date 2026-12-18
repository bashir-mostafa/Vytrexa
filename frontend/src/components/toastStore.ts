import type { ReactNode } from 'react'

export interface ToastMessage { id: number; content: ReactNode }
const duration = 5000
let messages: ToastMessage[] = []
let nextId = 0
const listeners = new Set<() => void>()
const timers = new Map<number, number>()

function publish() { listeners.forEach((listener) => listener()) }

export function subscribeToToasts(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getToasts() { return messages }

export function dismissToast(id: number) {
  const timer = timers.get(id)
  if (timer !== undefined) window.clearTimeout(timer)
  timers.delete(id)
  messages = messages.filter((message) => message.id !== id)
  publish()
}

export function showSuccessToast(content: ReactNode) {
  if (!content) return
  if (messages.length >= 4) dismissToast(messages[0].id)
  const id = ++nextId
  messages = [...messages, { id, content }]
  timers.set(id, window.setTimeout(() => dismissToast(id), duration))
  publish()
}
