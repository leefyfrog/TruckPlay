/** The share of the brightness chosen that the screen has now: less at night with the Truck app's helper on
 * (apps/truck/helpers.ts sets it; the store sends the brightness with it). */
let share = 1

export const dimmed = (level: number) => level * share

/** Sets it: whether that changed it. */
export function setDim(next: number): boolean {
  if (next === share) return false
  share = next
  return true
}
