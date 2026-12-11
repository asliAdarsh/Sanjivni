import {
  Camera,
  GeoJSONSource,
  Layer,
  Map as MapLibreMap,
  Marker,
  type CircleLayerSpecification,
  type LineLayerSpecification,
} from "@maplibre/maplibre-react-native";
import type { FeatureCollection, LineString, Point } from "geojson";
import { useMemo } from "react";
import { View } from "react-native";

import { MAP_STYLE_URLS } from "../lib/theme";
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
  onSelectFacility?: (facility: Facility) => void;
  onSelectCamp?: (camp: Camp) => void;
}

const FACILITY_PAINT: CircleLayerSpecification["paint"] = {
  "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3, 14, 8],
  "circle-color": [
    "match",
    ["get", "type"],
    "hospital",
    "#DC2626",
    "clinic",
    "#D97706",
    "health_post",
    "#D97706",
    "pharmacy",
    "#059669",
    "shelter",
    "#0EA5E9",
    "assembly_point",
    "#0EA5E9",
    "#52525B",
  ],
  "circle-stroke-width": 1.5,
  "circle-stroke-color": "#FFFFFF",
  "circle-opacity": 0.95,
};

const CAMP_PAINT: CircleLayerSpecification["paint"] = {
  "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 5, 14, 11],
  "circle-color": "#059669",
  "circle-stroke-width": 2,
  "circle-stroke-color": "#FFFFFF",
};

const BEACON_PAINT: CircleLayerSpecification["paint"] = {
  "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 7, 14, 14],
  "circle-color": "#DC2626",
  "circle-stroke-width": 2.5,
  "circle-stroke-color": "#FFFFFF",
  "circle-opacity": 0.9,
};

const HAZARD_PAINT: CircleLayerSpecification["paint"] = {
  "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 4, 14, 10],
  "circle-color": "#D97706",
  "circle-stroke-width": 1.5,
  "circle-stroke-color": "#FFFFFF",
  "circle-opacity": 0.8,
};

const ROUTE_PAINT: LineLayerSpecification["paint"] = {
  "line-color": "#DC2626",
  "line-width": 3.5,
  "line-opacity": 0.9,
};

function points<T extends { lat: number; lng: number }>(
  items: T[],
  properties: (item: T) => Record<string, unknown>,
): FeatureCollection<Point> {
  return {
    type: "FeatureCollection",
    features: items.map((item, index) => ({
      type: "Feature",
      id: index,
      geometry: { type: "Point", coordinates: [item.lng, item.lat] },
      properties: properties(item),
    })),
  };
}

export default function MapCanvas({
  center,
  theme,
  height = 300,
  facilities = [],
  camps = [],
  beacons = [],
  hazards = [],
  route,
  onSelectFacility,
  onSelectCamp,
}: MapCanvasProps) {
  const facilityData = useMemo(
    () =>
      points(facilities, (facility) => ({
        kind: "facility",
        id: facility.id,
        name: facility.name_en,
        type: facility.type,
      })),
    [facilities],
  );
  const campData = useMemo(
    () =>
      points(camps, (camp) => ({
        kind: "camp",
        id: camp.id,
        name: camp.name,
        kindLabel: camp.kind,
      })),
    [camps],
  );
  const beaconData = useMemo(
    () =>
      points(
        beacons.filter((beacon) => beacon.lat !== null && beacon.lng !== null) as Array<
          SosBeacon & { lat: number; lng: number }
        >,
        (beacon) => ({
          kind: "beacon",
          id: beacon.id,
          status: beacon.status,
          sosKind: beacon.kind,
        }),
      ),
    [beacons],
  );
  const hazardData = useMemo(
    () =>
      points(hazards, (hazard) => ({
        kind: "hazard",
        id: hazard.id,
        hazardKind: hazard.kind,
      })),
    [hazards],
  );
  const routeData = useMemo<FeatureCollection<LineString> | null>(
    () =>
      route && route.length > 1
        ? {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: { type: "LineString", coordinates: route },
                properties: {},
              },
            ],
          }
        : null,
    [route],
  );

  const facilityIndex = useMemo(() => new Map(facilities.map((item) => [item.id, item])), [facilities]);
  const campIndex = useMemo(() => new Map(camps.map((item) => [item.id, item])), [camps]);

  return (
    <View
      className="overflow-hidden rounded-card border border-line dark:border-graphite"
      style={{ height }}
    >
      <MapLibreMap
        mapStyle={MAP_STYLE_URLS[theme]}
        logo={false}
        attribution
        attributionPosition={{ bottom: 6, right: 6 }}
        compass
        compassPosition={{ top: 8, right: 8 }}
        scaleBar
        scaleBarPosition={{ bottom: 6, left: 6 }}
      >
        <Camera center={[center.lng, center.lat]} zoom={11} />

        <Marker lngLat={[center.lng, center.lat]}>
          <View
            style={{
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: "#DC2626",
              borderWidth: 3,
              borderColor: "#FFFFFF",
            }}
          />
        </Marker>

        {facilities.length > 0 ? (
          <>
            <GeoJSONSource
              id="sanjivni-facilities"
              data={facilityData}
              onPress={(event) => {
                const feature = event.nativeEvent.features[0];
                const id = feature?.properties?.id;
                if (typeof id === "string") {
                  const facility = facilityIndex.get(id);
                  if (facility && onSelectFacility) onSelectFacility(facility);
                }
              }}
            />
            <Layer
              id="sanjivni-facilities-circle"
              type="circle"
              source="sanjivni-facilities"
              paint={FACILITY_PAINT}
            />
          </>
        ) : null}

        {camps.length > 0 ? (
          <>
            <GeoJSONSource
              id="sanjivni-camps"
              data={campData}
              onPress={(event) => {
                const feature = event.nativeEvent.features[0];
                const id = feature?.properties?.id;
                if (typeof id === "string") {
                  const camp = campIndex.get(id);
                  if (camp && onSelectCamp) onSelectCamp(camp);
                }
              }}
            />
            <Layer
              id="sanjivni-camps-circle"
              type="circle"
              source="sanjivni-camps"
              paint={CAMP_PAINT}
            />
          </>
        ) : null}

        {beacons.length > 0 ? (
          <>
            <GeoJSONSource id="sanjivni-beacons" data={beaconData} />
            <Layer
              id="sanjivni-beacons-circle"
              type="circle"
              source="sanjivni-beacons"
              paint={BEACON_PAINT}
            />
          </>
        ) : null}

        {hazards.length > 0 ? (
          <>
            <GeoJSONSource id="sanjivni-hazards" data={hazardData} />
            <Layer
              id="sanjivni-hazards-circle"
              type="circle"
              source="sanjivni-hazards"
              paint={HAZARD_PAINT}
            />
          </>
        ) : null}

        {routeData ? (
          <>
            <GeoJSONSource id="sanjivni-route" data={routeData} />
            <Layer
              id="sanjivni-route-line"
              type="line"
              source="sanjivni-route"
              paint={ROUTE_PAINT}
            />
          </>
        ) : null}
      </MapLibreMap>
    </View>
  );
}
