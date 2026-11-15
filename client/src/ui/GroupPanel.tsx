import type { SessionStatus } from "../multiplayer/session";
import type { VoiceStatus } from "../multiplayer/voice";

/** What the ride shows about riding together. */
export interface GroupHud {
  room: string;
  status: SessionStatus;
  /** Why the relay refused, in words; `null` when it did not. */
  problem: string | null;
  /** The other riders in the room. */
  riders: { id: string; name: string; colour: string }[];
  voice: VoiceStatus;
  muted: boolean;
}

function statusLine({ status, problem, riders }: GroupHud): string {
  if (status === "connecting") return "Joining…";
  if (status === "reconnecting") return "Reconnecting…";
  if (status === "refused") return problem ?? "The room would not let you in.";
  if (status === "closed") return "Left the room";
  return riders.length === 0 ? "Only you so far" : `${riders.length + 1} riding`;
}

/**
 * Who is riding along, and the switch for talking to them. Voice is by distance: riders close by
 * are heard, riders far up the road are not, so there is nothing to choose but on, off and mute.
 */
export function GroupPanel({ group, onVoice, onMute }: { group: GroupHud; onVoice: () => void; onMute: () => void }) {
  return (
    <section class="panel glass hud-group" aria-label="Riding together">
      <p class="hud-group-head">
        <b data-testid="group-room">Room {group.room}</b>
        <span data-testid="group-status">{statusLine(group)}</span>
      </p>
      {group.riders.length > 0 && (
        <ul class="hud-group-riders">
          {group.riders.map((rider) => (
            <li key={rider.id} style={{ "--rider": rider.colour }}>
              {rider.name}
            </li>
          ))}
        </ul>
      )}
      <p class="hud-group-voice" data-testid="group-voice">
        {group.voice === "off" && (
          <button type="button" onClick={onVoice}>
            Talk to riders nearby
          </button>
        )}
        {group.voice === "starting" && "Asking for the microphone…"}
        {group.voice === "on" && (
          <button type="button" aria-pressed={group.muted} onClick={onMute}>
            {group.muted ? "Unmute" : "Mute"}
          </button>
        )}
        {group.voice === "denied" && "The microphone was refused."}
        {group.voice === "unavailable" && "No voice here."}
      </p>
    </section>
  );
}
