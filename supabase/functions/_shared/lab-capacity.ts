import { parseSlotCapacities, type CollectionSlotId } from "./slot-capacity.ts";
import type { LabScheduleRow } from "./partner-schedule.ts";

/**
 * Visits the lab takes in one collection slot on a day (IST weekday), from its saved
 * schedule (Partner lab_time_slots): 0 when the lab is closed that day or doesn't
 * collect at that time.
 */
export function slotCapacityOn(rows: LabScheduleRow[], date: string, slotId: CollectionSlotId): number {
  const row = rows.find((r) => r.day_of_week === new Date(`${date}T12:00:00+05:30`).getUTCDay());
  if (row?.is_open !== true) return 0;
  return Math.max(0, Number(parseSlotCapacities(row.slot_capacities)[slotId] ?? 0) || 0);
}
