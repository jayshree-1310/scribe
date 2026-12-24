import { useSyncExternalStore } from 'react'
import { request } from './api-client'

/**
 * The festivals an administrator has switched off (I-74). Kept here, outside
 * React, so `seasonsOffered` and `nextSeason` can leave them out wherever they
 * are called; components that depend on the answer read it with
 * `useSeasonsOff` so they draw again when it arrives. Until it does, and if
 * it cannot be read, nothing is off: a switch that failed would otherwise
 * take every theme with it.
 */
let off: readonly string[] = []
const listeners = new Set<() => void>()

export function seasonsOff(): readonly string[] {
  return off
}

export function setSeasonsOff(next: readonly string[]): void {
  if (next.length === off.length && next.every((id, index) => id === off[index])) return
  off = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useSeasonsOff(): readonly string[] {
  return useSyncExternalStore(subscribe, seasonsOff, seasonsOff)
}

/** Reads the switches once. A failure leaves every season on. */
export async function loadSeasonsOff(): Promise<void> {
  try {
    const { off: ids } = await request<{ off: string[] }>('/seasons')
    setSeasonsOff([...ids].sort())
  } catch {
    // Left as it was.
  }
}
