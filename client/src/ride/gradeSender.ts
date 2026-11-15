// Tells the trainer the gradient of the road, so resistance follows the terrain.

import type { TrainerLink } from "../trainer/link";
import { latestThrottle } from "../ui/throttle";
import { DEFAULT_RIDE_PARAMS } from "./physics";

/**
 * Returns a function to call every frame with the gradient under the rider.
 *
 * It sends only when the gradient has changed by a tenth of a percent, and at most once per
 * `intervalMs`. Whenever the trainer may have lost the gradient (the bridge went away, the
 * trainer was disconnected, or a command was refused) the next call sends it again, so the
 * resistance never stays wrong on an unchanging slope.
 */
export function createGradeSender(link: TrainerLink, intervalMs = 1000): (gradePct: number) => void {
  let sent = Number.NaN;
  const send = latestThrottle(
    (gradePct: number) =>
      link
        .setSimulation({ gradePct, windMps: 0, crr: DEFAULT_RIDE_PARAMS.crr, cda: DEFAULT_RIDE_PARAMS.cda })
        .catch(() => {
          sent = Number.NaN;
        }),
    intervalMs,
  );
  return (gradePct) => {
    if (link.status.value !== "open" || !link.state.value?.sources.control) {
      sent = Number.NaN;
      return;
    }
    const grade = Math.round(gradePct * 10) / 10;
    if (grade !== sent) {
      sent = grade;
      send(grade);
    }
  };
}
