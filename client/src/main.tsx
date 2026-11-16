import { render } from "preact";
import { createWsTrainerLink } from "./trainer/wsLink";
import { App } from "./ui/App";
import { createWeatherSource } from "./world/weather";
import "@fontsource-variable/archivo/wdth.css";
import "./ui/tailwind.css";
import { chooseRelay } from "./multiplayer/config";

// The bridge listens on this machine only. Override the address with ?bridge=ws://host:port.
const bridgeUrl = new URLSearchParams(location.search).get("bridge") ?? "ws://127.0.0.1:8765";
const link = createWsTrainerLink({ url: bridgeUrl });

const root = document.getElementById("app");
if (!root) throw new Error("index.html has no #app element");

// Pages for looking at one modelled thing by itself: /?preview=cockpit opens world/previews/cockpit.ts.
const previews = import.meta.glob<{ start: (root: HTMLElement) => void | Promise<void> }>("./world/previews/*.ts");
const preview = previews[`./world/previews/${new URLSearchParams(location.search).get("preview")}.ts`];

if (preview) {
  void preview().then(({ start }) => start(root));
} else if (new URLSearchParams(location.search).has("world")) {
  // Look-development viewer: the world alone, from a fixed point on the road.
  void import("./world/viewer").then(({ startViewer }) => startViewer(root));
} else {
  const params = new URLSearchParams(location.search);
  const start = params.has("ride") ? "ride" : params.has("devices") ? "devices" : "home";
  // In development only, /?worlds=fixture adds worlds that do not exist, to see the start screen hold several.
  const worlds = import.meta.env.DEV && params.get("worlds") === "fixture" ? (await import("./ui/home/testing/fixtureWorlds")).fixtureWorlds() : undefined;
  render(<App link={link} start={start} startAtM={Number(params.get("s")) || 0} routeId={params.get("route")} relayUrl={chooseRelay(params.get("relay"), { configured: import.meta.env.VITE_RELAY_URL as string | undefined, dev: import.meta.env.DEV })} room={params.get("room")} weatherSource={createWeatherSource()} {...(worlds ? { worlds } : {})} />, root);
}
