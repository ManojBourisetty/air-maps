import type { Place, SlotWindow } from '@air-maps/core';

export const SLOT_MINUTES = 10;
/** Each pad turns around an aircraft in ~5 minutes → 2 movements per pad per window. */
const MOVES_PER_PAD = 2;

/** Vertiport arrival slot book (gap A7 — the "parking + reservations" of the sky). */
export class SlotBook {
  private bookings = new Map<string, number>(); // `${placeId}|${windowStart}` → count

  windowStart(t: number): number {
    const ms = SLOT_MINUTES * 60_000;
    return Math.floor(t / ms) * ms;
  }

  window(place: Place, t: number, extraBooked = 0): SlotWindow {
    const start = this.windowStart(t);
    const capacity = (place.pads ?? 0) * MOVES_PER_PAD;
    const booked = (this.bookings.get(`${place.id}|${start}`) ?? 0) + extraBooked;
    return { start, end: start + SLOT_MINUTES * 60_000, capacity, booked: Math.min(booked, capacity) };
  }

  windows(place: Place, from: number, count: number, extra: (start: number) => number = () => 0): SlotWindow[] {
    const out: SlotWindow[] = [];
    let t = this.windowStart(from);
    for (let i = 0; i < count; i++, t += SLOT_MINUTES * 60_000) out.push(this.window(place, t, extra(t)));
    return out;
  }

  book(place: Place, t: number, extraBooked = 0): SlotWindow {
    const w = this.window(place, t, extraBooked);
    if (w.booked >= w.capacity) throw new Error('Slot window is full');
    const key = `${place.id}|${w.start}`;
    this.bookings.set(key, (this.bookings.get(key) ?? 0) + 1);
    return this.window(place, t, extraBooked);
  }
}
