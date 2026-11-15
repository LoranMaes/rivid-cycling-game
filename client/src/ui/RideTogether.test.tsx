// Riding together, as far as the screens go: choosing a room on the start screen, and the panel
// in the ride that says who is there and switches voice on.

import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summariseRoute } from "../ride/profile";
import { createRoute } from "../ride/route";
import { App } from "./App";
import { GroupPanel, type GroupHud } from "./GroupPanel";
import type { RideViewProps } from "./RideView";
import { createFakeLink } from "./testing/fakeLink";

afterEach(cleanup);

const road = (() => {
  const samples = new Float32Array(1001 * 3);
  for (let i = 0; i <= 1000; i++) samples.set([i, 20, 0], i * 3);
  return createRoute(samples, 1);
})();
const loadSummaries = () => Promise.resolve([summariseRoute(road, "loop", "Coastal loop")]);
const settle = (): Promise<void> => act(async () => {});
/** A stand-in ride that shows which room it was told to join. */
const Ride = ({ group }: RideViewProps) => <p data-testid="ride-group">{group ? `${group.room} at ${group.url}` : "alone"}</p>;

async function startScreen() {
  render(<App link={createFakeLink()} loadSummaries={loadSummaries} Ride={Ride} relayUrl="ws://relay.test:8787" />);
  await settle();
}
const codeField = (): HTMLInputElement => screen.getByRole("textbox", { name: "Room code" }) as HTMLInputElement;

describe("riding together, on the start screen", () => {
  it("rides alone unless a room is chosen", async () => {
    await startScreen();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-group").textContent).toBe("alone");
  });

  it("joins the room whose code is typed, whatever its case, and rides in it", async () => {
    await startScreen();
    fireEvent.input(codeField(), { target: { value: " k7qf2m " } });
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(screen.getByTestId("room").textContent).toBe("K7QF2M");
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-group").textContent).toBe("K7QF2M at ws://relay.test:8787");
  });

  it("makes a new room with a code to pass on", async () => {
    await startScreen();
    fireEvent.click(screen.getByRole("button", { name: "New room" }));
    expect(screen.getByTestId("room").textContent).toMatch(/^[A-Z0-9]{6}$/);
  });

  it("says what a code looks like when what was typed is not one", async () => {
    await startScreen();
    fireEvent.input(codeField(), { target: { value: "no!" } });
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(screen.getByRole("alert").textContent).toBe("A room code is 4 to 12 letters and digits.");
    expect(screen.queryByTestId("room")).toBeNull();
  });

  it("opens in the room named in the page's address, so a link can be passed on", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} Ride={Ride} relayUrl="ws://relay.test:8787" room="k7qf2m" />);
    await settle();
    expect(screen.getByTestId("room").textContent).toBe("K7QF2M");
  });

  it("ignores a room in the address that is not a code", async () => {
    render(<App link={createFakeLink()} loadSummaries={loadSummaries} Ride={Ride} relayUrl="ws://relay.test:8787" room="<script>" />);
    await settle();
    expect(screen.queryByTestId("room")).toBeNull();
  });

  it("leaves the room again", async () => {
    await startScreen();
    fireEvent.click(screen.getByRole("button", { name: "New room" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave room" }));
    expect(screen.queryByTestId("room")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start riding" }));
    expect(screen.getByTestId("ride-group").textContent).toBe("alone");
  });
});

describe("the riders' panel in the ride", () => {
  const group = (change: Partial<GroupHud> = {}): GroupHud => ({
    room: "K7QF2M",
    status: "open",
    problem: null,
    riders: [
      { id: "a", name: "Ann", colour: "#e8503a" },
      { id: "b", name: "Bo", colour: "#2f7fd6" },
    ],
    voice: "off",
    muted: false,
    ...change,
  });

  it("names the room and everyone in it", () => {
    render(<GroupPanel group={group()} onVoice={() => {}} onMute={() => {}} />);
    expect(screen.getByTestId("group-room").textContent).toBe("Room K7QF2M");
    expect(screen.getByTestId("group-status").textContent).toBe("3 riding");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Ann", "Bo"]);
  });

  it("says where the connection stands", () => {
    const status = (change: Partial<GroupHud>): string => {
      cleanup();
      render(<GroupPanel group={group(change)} onVoice={() => {}} onMute={() => {}} />);
      return screen.getByTestId("group-status").textContent ?? "";
    };
    expect(status({ status: "connecting", riders: [] })).toBe("Joining…");
    expect(status({ riders: [] })).toBe("Only you so far");
    expect(status({ status: "reconnecting" })).toBe("Reconnecting…");
    expect(status({ status: "refused", problem: "The room is full." })).toBe("The room is full.");
  });

  it("turns voice on from a click, then offers to mute", () => {
    const onVoice = vi.fn();
    const onMute = vi.fn();
    const view = render(<GroupPanel group={group()} onVoice={onVoice} onMute={onMute} />);
    fireEvent.click(screen.getByRole("button", { name: "Talk to riders nearby" }));
    expect(onVoice).toHaveBeenCalledTimes(1);
    view.rerender(<GroupPanel group={group({ voice: "on" })} onVoice={onVoice} onMute={onMute} />);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(onMute).toHaveBeenCalledTimes(1);
    view.rerender(<GroupPanel group={group({ voice: "on", muted: true })} onVoice={onVoice} onMute={onMute} />);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeTruthy();
  });

  it("says so when the microphone was refused or there is none", () => {
    const view = render(<GroupPanel group={group({ voice: "denied" })} onVoice={() => {}} onMute={() => {}} />);
    expect(screen.getByTestId("group-voice").textContent).toBe("The microphone was refused.");
    view.rerender(<GroupPanel group={group({ voice: "unavailable" })} onVoice={() => {}} onMute={() => {}} />);
    expect(screen.getByTestId("group-voice").textContent).toBe("No voice here.");
  });
});
