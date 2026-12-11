import type { Pillar, PillarBoardEntry, PillarStatus, SupplySnapshot } from "../types";

export const PILLAR_ORDER: Pillar[] = ["food", "water", "medicine", "blankets", "volunteers"];

/** Mirrors public.hours_to_zero / backend burn_rate.py. */
export function hoursLeft(
  quantity: number | null | undefined,
  perPersonDaily: number | null | undefined,
  people: number | null | undefined,
): number | null {
  if (quantity === null || quantity === undefined) return null;
  if (perPersonDaily === null || perPersonDaily === undefined) return null;
  if (people === null || people === undefined) return null;
  if (perPersonDaily <= 0 || people <= 0) return null;
  return Math.round((quantity / (perPersonDaily * people)) * 24 * 10) / 10;
}

export function pillarStatus(input: {
  pillar: Pillar;
  quantity: number;
  perPersonDaily: number | null | undefined;
  people: number;
  availableVolunteers?: number;
  requiredVolunteers?: number;
  override?: PillarStatus | null;
}): PillarStatus {
  if (input.override) return input.override;
  if (input.pillar === "volunteers") {
    const required = input.requiredVolunteers ?? 0;
    const available = input.availableVolunteers ?? 0;
    if (required <= 0 || available >= required) return "stable";
    if (available >= Math.ceil(required / 2)) return "low";
    return "critical";
  }
  const hours = hoursLeft(input.quantity, input.perPersonDaily, input.people);
  if (hours === null) return "stable";
  if (input.quantity <= 0 || hours <= 24) return "critical";
  if (hours <= 72) return "low";
  return "stable";
}

export function buildBoard(
  shelteredCount: number,
  stock: Array<{
    pillar: Pillar;
    quantity: number;
    unit: string;
    per_person_daily: number | null;
    available_volunteers?: number;
    required_volunteers?: number;
    status_override?: PillarStatus | null;
  }>,
): PillarBoardEntry[] {
  return PILLAR_ORDER.map((pillar) => {
    const item = stock.find((row) => row.pillar === pillar);
    const quantity = item?.quantity ?? 0;
    const perPerson = item?.per_person_daily ?? null;
    const available = item?.available_volunteers ?? 0;
    const required = item?.required_volunteers ?? 0;
    return {
      pillar,
      quantity,
      unit: item?.unit ?? "",
      per_person_daily: perPerson,
      available_volunteers: available,
      required_volunteers: required,
      hours_left: pillar === "volunteers" ? null : hoursLeft(quantity, perPerson, shelteredCount),
      status: pillarStatus({
        pillar,
        quantity,
        perPersonDaily: perPerson,
        people: shelteredCount,
        availableVolunteers: available,
        requiredVolunteers: required,
        override: item?.status_override ?? null,
      }),
    };
  });
}

export function survivalHours(snapshot: SupplySnapshot): number {
  const waterHours = snapshot.water_l / 3 > 0 ? (snapshot.water_l / 3) * 24 : 0;
  const foodHours = snapshot.food_days * 24;
  const batteryHours =
    snapshot.battery_drain_pct_per_hour > 0
      ? (snapshot.battery_pct / snapshot.battery_drain_pct_per_hour) * 1
      : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.round(Math.min(waterHours, foodHours, batteryHours) * 10) / 10);
}

export function supplyRisk(status: PillarStatus): number {
  return status === "critical" ? 0 : status === "low" ? 1 : 2;
}
