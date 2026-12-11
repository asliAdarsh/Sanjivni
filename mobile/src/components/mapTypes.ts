import type { Camp, Facility, LatLng, RoadBlock, SosBeacon } from "../types";

export interface MapCanvasProps {
  center: LatLng;
  theme: "light" | "dark";
  height?: number;
  facilities?: Facility[];
  camps?: Camp[];
  beacons?: SosBeacon[];
  hazards?: RoadBlock[];
  route?: Array<[number, number]>;
  routeMode?: "road" | "direct";
  onSelectFacility?: (facility: Facility) => void;
  onSelectCamp?: (camp: Camp) => void;
}
