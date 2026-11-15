import { render } from "preact";
import { createWsTrainerLink } from "./trainer/wsLink";
import { App } from "./ui/App";
import "./ui/styles.css";

// The bridge listens on this machine only. Override the address with ?bridge=ws://host:port.
const bridgeUrl = new URLSearchParams(location.search).get("bridge") ?? "ws://127.0.0.1:8765";
const link = createWsTrainerLink({ url: bridgeUrl });

const root = document.getElementById("app");
if (!root) throw new Error("index.html has no #app element");
render(<App link={link} />, root);
