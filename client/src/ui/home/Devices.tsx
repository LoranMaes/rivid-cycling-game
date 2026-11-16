import type { Ref } from "preact";
import { Button } from "./Button";
import { HOME_COPY } from "./copy";
import type { Readiness } from "./readiness";

export interface DevicesProps {
  readiness: Readiness;
  /** Setting up devices is the next thing to do, so its button is the loud one. */
  next: boolean;
  onSetUp: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}

/** Is the rider ready: which device does each job, and the way to the devices when one is missing. */
export function Devices({ readiness, next, onSetUp, buttonRef }: DevicesProps) {
  const copy = HOME_COPY.devices;
  const hint = !readiness.online ? copy.hints.noBridge : readiness.canRide ? null : copy.hints.noTrainer;
  return (
    <section aria-label={copy.label} class="flex flex-wrap items-center gap-x-7 gap-y-3">
      <div class="grid gap-1">
        <dl class="m-0 grid grid-cols-[auto_1fr] gap-x-5 gap-y-0.5">
          {readiness.devices.map(({ id, device }) => (
            <div key={id} data-testid={`ready-${id}`} class="contents">
              <dt class="text-paper-dim">{copy.roles[id]}</dt>
              <dd class={`inline-flex items-center gap-[0.55em] font-semibold ${device ? "text-glass" : "text-paper-dim"}`}>
                {device && <span class="animate-breathe size-[0.5em] rounded-full bg-current motion-reduce:animate-none" />}
                {device ?? (readiness.online ? copy.notConnected : copy.bridgeNotRunning)}
              </dd>
            </div>
          ))}
        </dl>
        {hint && (
          <p data-testid="ready-hint" class="max-w-[24em] text-sm text-paper-dim">
            {hint}
          </p>
        )}
      </div>
      <Button emphasis={next ? "main" : "quiet"} disabled={!readiness.online} onClick={onSetUp} {...(buttonRef ? { buttonRef } : {})}>
        {copy.setUp}
      </Button>
    </section>
  );
}
