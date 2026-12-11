import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import type { Camp, Facility } from "../types";

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

async function shareFile(name: string, content: string, mimeType: string): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true, intermediates: true });
  file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
  return true;
}

export async function shareFacilitiesGeoJSON(
  facilities: Facility[],
  camps: Camp[],
): Promise<boolean> {
  const features = [
    ...facilities.map((facility) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [facility.lng, facility.lat] },
      properties: {
        layer: "facility",
        id: facility.id,
        osm_id: facility.osm_id,
        name_en: facility.name_en,
        name_local: facility.name_local,
        type: facility.type,
        operational_status: facility.operational_status,
        phone: facility.phone,
        beds_total: facility.beds_total,
        beds_available: facility.beds_available,
        adm1_pcode: facility.adm1_pcode,
        adm2_pcode: facility.adm2_pcode,
        adm3_pcode: facility.adm3_pcode,
      },
    })),
    ...camps.map((camp) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [camp.lng, camp.lat] },
      properties: {
        layer: "camp",
        id: camp.id,
        name: camp.name,
        kind: camp.kind,
        status: camp.status,
        capacity: camp.capacity,
        sheltered_count: camp.sheltered_count,
        board: camp.board ?? {},
        adm1_pcode: camp.adm1_pcode,
        adm2_pcode: camp.adm2_pcode,
        adm3_pcode: camp.adm3_pcode,
      },
    })),
  ];
  const payload = JSON.stringify({ type: "FeatureCollection", features }, null, 2);
  return shareFile(
    `sanjivni-${new Date().toISOString().slice(0, 10)}.geojson`,
    payload,
    "application/geo+json",
  );
}

export async function shareFacilitiesCSV(facilities: Facility[], camps: Camp[]): Promise<boolean> {
  const header = [
    "layer",
    "id",
    "name_en",
    "name_local",
    "type_or_kind",
    "status",
    "lat",
    "lng",
    "phone",
    "beds_total",
    "beds_available",
    "sheltered_count",
    "adm1_pcode",
    "adm2_pcode",
    "adm3_pcode",
  ];
  const rows = [
    ...facilities.map((facility) => [
      "facility",
      facility.id,
      facility.name_en,
      facility.name_local,
      facility.type,
      facility.operational_status,
      facility.lat,
      facility.lng,
      facility.phone,
      facility.beds_total,
      facility.beds_available,
      "",
      facility.adm1_pcode,
      facility.adm2_pcode,
      facility.adm3_pcode,
    ]),
    ...camps.map((camp) => [
      "camp",
      camp.id,
      camp.name,
      "",
      camp.kind,
      camp.status,
      camp.lat,
      camp.lng,
      camp.contact_phone,
      "",
      "",
      camp.sheltered_count,
      camp.adm1_pcode,
      camp.adm2_pcode,
      camp.adm3_pcode,
    ]),
  ];
  const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  return shareFile(
    `sanjivni-${new Date().toISOString().slice(0, 10)}.csv`,
    `\uFEFF${csv}`,
    "text/csv",
  );
}
