import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { bearingDegrees, compassLabel } from "../lib/geo";
import { useHeading } from "../hooks/useHeading";
import type { MapCanvasProps } from "./mapTypes";
import MapCanvasFallback from "./MapCanvasFallback";
import { AppText } from "./AppText";

const MAP_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <link href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" rel="stylesheet" />
  <style>
    html, body, #map { height: 100%; margin: 0; padding: 0; background: #F8FAFC; }
    #map { position: absolute; inset: 0; }
    .maplibregl-ctrl-attrib { font-size: 10px; }
    .sanjivni-me {
      width: 26px; height: 26px; border-radius: 50%;
      background: #FFFFFF; border: 2px solid #18181B;
      box-shadow: 0 1px 6px rgba(9, 9, 11, 0.35);
      display: flex; align-items: center; justify-content: center;
    }
    .sanjivni-me-arrow {
      width: 0; height: 0;
      border-left: 6px solid transparent;
      border-right: 6px solid transparent;
      border-bottom: 11px solid #DC2626;
      transform: translateY(-1px);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    function post(message) {
      try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); } catch (error) {}
    }
    var pending = null;
    window.__sanjivniReceive = function (json) {
      try {
        pending = JSON.parse(json);
        if (window.__sanjivniApply) { window.__sanjivniApply(pending); }
      } catch (error) {
        post({ type: 'error', message: 'payload' });
      }
    };
    window.onerror = function () { post({ type: 'error', message: 'javascript' }); };
  </script>
  <script
    src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"
    onerror="window.ReactNativeWebView.postMessage(JSON.stringify({type:'error',message:'maplibre'}))"
  ></script>
  <script>
    (function () {
      if (!window.maplibregl) { post({ type: 'error', message: 'maplibre' }); return; }

      var STYLES = {
        light: 'https://tiles.openfreemap.org/styles/positron',
        dark: 'https://tiles.openfreemap.org/styles/dark'
      };
      var state = {
        theme: 'light',
        center: [75.85, 26.77],
        facilities: [],
        camps: [],
        beacons: [],
        hazards: [],
        route: [],
        routeMode: 'road',
        heading: 0
      };
      var currentTheme = 'light';
      var mapReady = false;
      var bound = false;
      var lastCenter = null;
      var lastRouteKey = '';
      var pendingCenter = null;

      var map = new maplibregl.Map({
        container: 'map',
        style: STYLES.light,
        center: state.center,
        zoom: 11,
        attributionControl: false
      });
      map.setMaxZoom(19);
      map.setMinZoom(3);
      map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');

      var meElement = document.createElement('div');
      meElement.className = 'sanjivni-me';
      meElement.innerHTML = '<div class="sanjivni-me-arrow"></div>';
      var meMarker = new maplibregl.Marker({
        element: meElement,
        rotationAlignment: 'map',
        pitchAlignment: 'map'
      }).setLngLat(state.center).addTo(map);

      window.__sanjivniHeading = function (value) {
        state.heading = Number(value) || 0;
        meMarker.setRotation(state.heading);
      };

      window.__sanjivniLocate = function () {
        map.flyTo({
          center: state.center,
          zoom: Math.max(map.getZoom(), 14),
          duration: 700
        });
      };

      window.__sanjivniCenter = function (lng, lat) {
        pendingCenter = [Number(lng), Number(lat)];
        if (!mapReady) return;
        state.center = pendingCenter;
        pendingCenter = null;
        lastCenter = state.center;
        meMarker.setLngLat(state.center);
        map.easeTo({ center: state.center, duration: 400 });
      };

      function emptyCollection() {
        return { type: 'FeatureCollection', features: [] };
      }

      function featureCollection(items, toFeature) {
        return { type: 'FeatureCollection', features: (items || []).map(toFeature) };
      }

      function pointFeature(item, properties) {
        return {
          type: 'Feature',
          properties: properties,
          geometry: { type: 'Point', coordinates: [Number(item.lng), Number(item.lat)] }
        };
      }

      function setSource(id, data) {
        var source = map.getSource(id);
        if (source) { source.setData(data); return; }
        map.addSource(id, { type: 'geojson', data: data });
      }

      function ensureLayer(layer) {
        if (!map.getLayer(layer.id)) { map.addLayer(layer); }
      }

      function updateSources() {
        setSource('sanjivni-facilities', featureCollection(state.facilities, function (facility) {
          return pointFeature(facility, {
            id: facility.id,
            name: facility.name,
            type: facility.type,
            status: facility.status
          });
        }));
        setSource('sanjivni-camps', featureCollection(state.camps, function (camp) {
          return pointFeature(camp, {
            id: camp.id,
            name: camp.name,
            kind: camp.kind,
            sheltered: camp.sheltered
          });
        }));
        setSource('sanjivni-beacons', featureCollection(state.beacons, function (beacon) {
          return pointFeature(beacon, { id: beacon.id, kind: beacon.kind, status: beacon.status });
        }));
        setSource('sanjivni-hazards', featureCollection(state.hazards, function (hazard) {
          return pointFeature(hazard, { id: hazard.id, kind: hazard.kind, radius: hazard.radius });
        }));
        setSource('sanjivni-route', state.route && state.route.length > 1
          ? {
              type: 'Feature',
              properties: { mode: state.routeMode === 'direct' ? 'direct' : 'road' },
              geometry: { type: 'LineString', coordinates: state.route }
            }
          : emptyCollection());
      }

      function applyLayerStyles() {
        ensureLayer({
          id: 'sanjivni-facilities-circle',
          type: 'circle',
          source: 'sanjivni-facilities',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 14, 8],
            'circle-color': [
              'match', ['get', 'type'],
              'hospital', '#DC2626',
              'clinic', '#D97706',
              'health_post', '#D97706',
              'doctors', '#D97706',
              'pharmacy', '#059669',
              'shelter', '#0EA5E9',
              'assembly_point', '#0EA5E9',
              'police_station', '#3F3F46',
              'bus_station', '#71717A',
              'train_station', '#71717A',
              'fire_station', '#B91C1C',
              '#52525B'
            ],
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#FFFFFF',
            'circle-opacity': 0.95
          }
        });
        ensureLayer({
          id: 'sanjivni-camps-circle',
          type: 'circle',
          source: 'sanjivni-camps',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 5, 14, 11],
            'circle-color': '#059669',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#FFFFFF'
          }
        });
        ensureLayer({
          id: 'sanjivni-hazards-circle',
          type: 'circle',
          source: 'sanjivni-hazards',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['get', 'radius'], 100, 5, 20000, 26],
            'circle-color': '#D97706',
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#FFFFFF',
            'circle-opacity': 0.8
          }
        });
        ensureLayer({
          id: 'sanjivni-route-line',
          type: 'line',
          source: 'sanjivni-route',
          filter: ['!=', ['get', 'mode'], 'direct'],
          paint: { 'line-color': '#DC2626', 'line-width': 4, 'line-opacity': 0.9 }
        });
        ensureLayer({
          id: 'sanjivni-route-direct',
          type: 'line',
          source: 'sanjivni-route',
          filter: ['==', ['get', 'mode'], 'direct'],
          paint: {
            'line-color': '#DC2626',
            'line-width': 3,
            'line-dasharray': [2, 2],
            'line-opacity': 0.9
          }
        });
        ensureLayer({
          id: 'sanjivni-beacon-pulse',
          type: 'circle',
          source: 'sanjivni-beacons',
          paint: {
            'circle-radius': 16,
            'circle-color': '#DC2626',
            'circle-opacity': 0.35,
            'circle-stroke-width': 1,
            'circle-stroke-color': '#DC2626'
          }
        });
        ensureLayer({
          id: 'sanjivni-beacon-core',
          type: 'circle',
          source: 'sanjivni-beacons',
          paint: {
            'circle-radius': 7,
            'circle-color': '#DC2626',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#FFFFFF'
          }
        });
      }

      function bindInteractions() {
        if (bound) { return; }
        bound = true;
        map.on('click', 'sanjivni-facilities-circle', function (event) {
          var feature = event.features && event.features[0];
          if (feature) { post({ type: 'select', kind: 'facility', id: feature.properties.id }); }
        });
        map.on('click', 'sanjivni-camps-circle', function (event) {
          var feature = event.features && event.features[0];
          if (feature) { post({ type: 'select', kind: 'camp', id: feature.properties.id }); }
        });
        ['sanjivni-facilities-circle', 'sanjivni-camps-circle'].forEach(function (layerId) {
          map.on('mouseenter', layerId, function () {
            map.getCanvas().style.cursor = 'pointer';
          });
          map.on('mouseleave', layerId, function () {
            map.getCanvas().style.cursor = '';
          });
        });
      }

      function render() {
        if (!mapReady) { return; }
        try {
          updateSources();
          applyLayerStyles();
          bindInteractions();
        } catch (error) {
          setTimeout(render, 300);
          return;
        }

        meMarker.setLngLat([state.center[0], state.center[1]]);
        meMarker.setRotation(state.heading || 0);

        var center = state.center;
        var moved = !lastCenter ||
          Math.abs(lastCenter[0] - center[0]) > 0.0015 ||
          Math.abs(lastCenter[1] - center[1]) > 0.0015;
        lastCenter = center;

        var routeKey = state.route && state.route.length
          ? String(state.route.length) + ':' + String(state.route[0][0]) + ',' + String(state.route[0][1])
          : '';
        if (state.route && state.route.length > 1 && routeKey !== lastRouteKey) {
          lastRouteKey = routeKey;
          var bounds = new maplibregl.LngLatBounds();
          state.route.forEach(function (coordinate) { bounds.extend(coordinate); });
          map.fitBounds(bounds, { padding: 44, maxZoom: 14, duration: 600 });
        } else if (moved) {
          map.easeTo({ center: center, duration: 500 });
        }
      }

      function apply(payload) {
        if (!payload) { return; }
        var nextTheme = payload.theme || state.theme;
        state = Object.assign({}, state, payload);
        state.theme = nextTheme;
        if (!mapReady) { return; }
        if (nextTheme !== currentTheme) {
          currentTheme = nextTheme;
          map.setStyle(STYLES[nextTheme] || STYLES.light);
          setTimeout(function () { render(); }, 200);
          setTimeout(function () { render(); }, 900);
          setTimeout(function () { render(); }, 2500);
          return;
        }
        render();
      }

      map.on('style.load', function () {
        if (mapReady) { render(); }
      });
      map.on('styledata', function () {
        if (mapReady && !map.getLayer('sanjivni-me-ring')) { render(); }
      });
      map.on('idle', function () {
        if (mapReady && !map.getLayer('sanjivni-me-ring')) { render(); }
      });

      map.on('load', function () {
        mapReady = true;
        window.__sanjivniApply = apply;
        if (pending) { apply(pending); }
        if (pendingCenter) {
          state.center = pendingCenter;
          pendingCenter = null;
          meMarker.setLngLat(state.center);
          map.jumpTo({ center: state.center });
          lastCenter = state.center;
        }
        post({ type: 'ready' });
      });

      setInterval(function () {
        if (!map.getLayer('sanjivni-beacon-pulse')) { return; }
        var pulse = (Math.floor(Date.now() / 800) % 2) === 0;
        map.setPaintProperty('sanjivni-beacon-pulse', 'circle-radius', pulse ? 18 : 26);
        map.setPaintProperty('sanjivni-beacon-pulse', 'circle-opacity', pulse ? 0.4 : 0.12);
      }, 800);
    })();
  </script>
</body>
</html>`;

interface MapMessage {
  type?: unknown;
  kind?: unknown;
  id?: unknown;
}

interface WebViewHandle {
  injectJavaScript(script: string): void;
  postMessage(data: string): void;
}

/**
 * react-native-webview 14 ships a FunctionComponent type without ref methods,
 * while the runtime component forwards a ref. Re-type it at the boundary.
 */
const WebViewWithRef = WebView as unknown as ComponentType<
  ComponentProps<typeof WebView> & { ref?: Ref<WebViewHandle | null> }
>;

export default function MapWebView({
  center,
  theme,
  height = 300,
  facilities = [],
  camps = [],
  beacons = [],
  hazards = [],
  route,
  routeMode = "road",
  onSelectFacility,
  onSelectCamp,
}: MapCanvasProps) {
  const { t } = useTranslation();
  const heading = useHeading();
  const routeBearing =
    route && route.length > 1
      ? bearingDegrees(
          { lat: center.lat, lng: center.lng },
          { lat: route[route.length - 1][1], lng: route[route.length - 1][0] },
        )
      : 0;
  const direction = heading > 0 ? heading : routeBearing;
  const webRef = useRef<WebViewHandle | null>(null);
  const [pageLoaded, setPageLoaded] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastSent = useRef("");
  const lastHeading = useRef(-1);

  const payload = useMemo(
    () => ({
      theme,
      facilities: facilities.map((facility) => ({
        id: facility.id,
        name: facility.name_en,
        type: facility.type,
        status: facility.operational_status,
        lng: facility.lng,
        lat: facility.lat,
      })),
      camps: camps.map((camp) => ({
        id: camp.id,
        name: camp.name,
        kind: camp.kind,
        sheltered: camp.sheltered_count,
        lng: camp.lng,
        lat: camp.lat,
      })),
      beacons: beacons
        .filter((beacon) => beacon.lat !== null && beacon.lng !== null)
        .map((beacon) => ({
          id: beacon.id,
          kind: beacon.kind,
          status: beacon.status,
          lng: beacon.lng as number,
          lat: beacon.lat as number,
        })),
      hazards: hazards.map((hazard) => ({
        id: hazard.id,
        kind: hazard.kind,
        radius: hazard.radius_m,
        lng: hazard.lng,
        lat: hazard.lat,
      })),
      route: route ?? [],
      routeMode,
    }),
    [theme, facilities, camps, beacons, hazards, route, routeMode],
  );

  const send = useCallback(() => {
    if (!pageLoaded) return;
    const json = JSON.stringify(payload);
    if (json === lastSent.current) return;
    lastSent.current = json;
    webRef.current?.injectJavaScript(
      `window.__sanjivniReceive && window.__sanjivniReceive(${JSON.stringify(json)}); true;`,
    );
  }, [pageLoaded, payload]);

  useEffect(() => {
    send();
  }, [send]);

  useEffect(() => {
    if (!pageLoaded) return;
    webRef.current?.injectJavaScript(
      `window.__sanjivniCenter && window.__sanjivniCenter(${center.lng}, ${center.lat}); true;`,
    );
  }, [center.lng, center.lat, pageLoaded]);

  useEffect(() => {
    if (!pageLoaded || direction === lastHeading.current) return;
    lastHeading.current = direction;
    webRef.current?.injectJavaScript(
      `window.__sanjivniHeading && window.__sanjivniHeading(${direction}); true;`,
    );
  }, [direction, pageLoaded]);

  useEffect(() => {
    if (failed || mapReady) return;
    const timer = setTimeout(() => setFailed(true), 20_000);
    return () => clearTimeout(timer);
  }, [failed, mapReady, attempt]);

  const handleMessage = (event: WebViewMessageEvent) => {
    let message: MapMessage;
    try {
      message = JSON.parse(event.nativeEvent.data) as MapMessage;
    } catch {
      return;
    }
    if (message.type === "ready") {
      setMapReady(true);
      send();
      return;
    }
    if (message.type === "error") {
      setFailed(true);
      return;
    }
    if (message.type === "select" && typeof message.id === "string") {
      if (message.kind === "facility") {
        const facility = facilities.find((item) => item.id === message.id);
        if (facility) onSelectFacility?.(facility);
      } else if (message.kind === "camp") {
        const camp = camps.find((item) => item.id === message.id);
        if (camp) onSelectCamp?.(camp);
      }
    }
  };

  const retry = () => {
    lastSent.current = "";
    lastHeading.current = -1;
    setFailed(false);
    setMapReady(false);
    setPageLoaded(false);
    setAttempt((value) => value + 1);
  };

  if (failed) {
    return (
      <View style={{ height }}>
        <MapCanvasFallback
          center={center}
          theme={theme}
          height={height}
          facilities={facilities}
          camps={camps}
          beacons={beacons}
          hazards={hazards}
          route={route}
          onSelectFacility={onSelectFacility}
          onSelectCamp={onSelectCamp}
        />
        <Pressable
          accessibilityRole="button"
          onPress={retry}
          className="absolute bottom-3 right-3 rounded-pill border border-line bg-paper px-3 py-1 dark:border-graphite dark:bg-charcoal"
        >
          <AppText variant="caption" className="font-semibold text-crimson">
            {t("common.retry")}
          </AppText>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={{ height }}
      className="overflow-hidden rounded-card border border-line dark:border-graphite"
    >
      <WebViewWithRef
        key={attempt}
        ref={webRef}
        source={{ html: MAP_HTML }}
        originWhitelist={["*"]}
        javaScriptEnabled
        domStorageEnabled
        cacheEnabled
        setSupportMultipleWindows={false}
        scrollEnabled={false}
        onLoadEnd={() => {
          setPageLoaded(true);
          send();
        }}
        onMessage={handleMessage}
        onError={() => setFailed(true)}
        style={{
          flex: 1,
          backgroundColor: theme === "dark" ? "#09090B" : "#F8FAFC",
        }}
      />
      {!mapReady ? (
        <View
          pointerEvents="none"
          className="absolute inset-0 items-center justify-center gap-2"
          style={{ backgroundColor: theme === "dark" ? "#09090B99" : "#F8FAFC99" }}
        >
          <ActivityIndicator color="#DC2626" />
          <AppText variant="caption">{t("common.loading")}</AppText>
        </View>
      ) : null}

      {mapReady ? (
        <View
          pointerEvents="none"
          className="absolute left-2 top-2 h-11 w-11 items-center justify-center rounded-full border border-line bg-paper/90 dark:border-graphite dark:bg-obsidian/90"
        >
          <View style={{ transform: [{ rotate: `${-direction}deg` }] }} className="items-center">
            <View className="h-2 w-0.5 bg-crimson" />
            <AppText variant="caption" className="text-[9px] font-bold leading-3">
              N
            </AppText>
          </View>
          <AppText variant="caption" className="text-[8px] leading-3">
            {compassLabel(direction)}
          </AppText>
        </View>
      ) : null}

      {mapReady ? (
        <View
          pointerEvents="none"
          className="absolute bottom-2 left-2 max-w-[220px] rounded-lg border border-line bg-paper/90 px-2 py-1.5 dark:border-graphite dark:bg-obsidian/90"
        >
          <View className="flex-row flex-wrap gap-x-2 gap-y-0.5">
            <LegendRow color="#DC2626" label={t("facilityTypes.hospital")} />
            <LegendRow color="#D97706" label={t("facilityTypes.clinic")} />
            <LegendRow color="#059669" label={t("facilityTypes.pharmacy")} />
            <LegendRow color="#0EA5E9" label={t("facilityTypes.shelter")} />
            <LegendRow color="#71717A" label={t("explore.services")} />
            <LegendRow color="#059669" label={t("explore.camps")} ring />
            {beacons.length > 0 ? <LegendRow color="#DC2626" label={t("sos.title")} /> : null}
            {hazards.length > 0 ? <LegendRow color="#D97706" label={t("tactical.road_blocks")} /> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

function LegendRow({ color, label, ring }: { color: string; label: string; ring?: boolean }) {
  return (
    <View className="flex-row items-center gap-1">
      <View
        className="h-2 w-2 rounded-full"
        style={{
          backgroundColor: ring ? undefined : color,
          borderColor: color,
          borderWidth: ring ? 2 : 0,
        }}
      />
      <AppText variant="caption" className="text-[9px] leading-3">
        {label}
      </AppText>
    </View>
  );
}
