import type { MapCanvasProps } from "./mapTypes";
import MapWebView from "./MapWebView";

export default function MapCanvas(props: MapCanvasProps) {
  return <MapWebView {...props} />;
}
