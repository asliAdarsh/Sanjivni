import Constants, { ExecutionEnvironment } from "expo-constants";
import type { ComponentType } from "react";

import MapCanvasFallback from "./MapCanvasFallback";
import type { MapCanvasProps } from "./mapTypes";

let NativeMap: ComponentType<MapCanvasProps> | null = null;

if (Constants.executionEnvironment !== ExecutionEnvironment.StoreClient) {
  try {
    const nativeModule = require("./MapCanvasNative") as {
      default: ComponentType<MapCanvasProps>;
    };
    NativeMap = nativeModule.default;
  } catch {
    NativeMap = null;
  }
}

/**
 * Expo Go has no MapLibre native module. In the sandbox we render a coordinate
 * plot from cached data instead; a development build renders the real vector map.
 */
export default function MapCanvas(props: MapCanvasProps) {
  return NativeMap ? <NativeMap {...props} /> : <MapCanvasFallback {...props} />;
}
