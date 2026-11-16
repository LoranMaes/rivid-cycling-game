import { useEffect, useRef } from "preact/hooks";
import { BRAND } from "../brand/brand";
import { Logo } from "../brand/Logo";
import type { Profile } from "../profile/profile";
import type { RouteSummary } from "../ride/profile";
import type { TrainerLink } from "../trainer/link";
import { describeConditions } from "../world/conditions";
import type { TimeOfDay } from "../world/sun";
import type { Weather } from "../world/weather";
import type { World, Worlds } from "../world/worlds";
import { Backdrop } from "./home/Backdrop";
import { Button } from "./home/Button";
import { HOME_COPY, type Instruction } from "./home/copy";
import { Devices } from "./home/Devices";
import { deviceReadiness } from "./home/readiness";
import { RouteHero } from "./home/RouteHero";
import { RoutePicker } from "./home/RoutePicker";
import { Together } from "./home/Together";
import { WorldPicker } from "./home/WorldPicker";

export interface HomeScreenProps {
  link: TrainerLink;
  /** Every world there is to ride in. */
  worlds: Worlds;
  /** The world being looked at. */
  world: World;
  onChooseWorld: (id: string) => void;
  /** That world's routes; `null` while loading; an Error when the world has not been built. */
  routes: RouteSummary[] | Error | null;
  /** The route that Start riding will open. */
  routeId: string | null;
  onChooseRoute: (id: string) => void;
  profile: Profile;
  onRide: () => void;
  onDevices: () => void;
  onProfile: () => void;
  onSettings: () => void;
  /** The time of day the rider has chosen for the world. */
  timeOfDay: TimeOfDay;
  /** The weather that will be ridden in. */
  weather: Weather;
  /** The room to ride in with others, or `null` to ride alone. */
  room: string | null;
  onRoom: (room: string | null) => void;
}

/** What went wrong and what to type to put it right. */
function Problem({ instruction }: { instruction: Instruction }) {
  return (
    <p role="alert" class="max-w-[34em] border-l-4 border-picon bg-deep/72 px-4.5 py-3.5">
      {instruction.map((part) => (typeof part === "string" ? part : <code>{part.command}</code>))}
    </p>
  );
}

/**
 * The first screen. It is read in the order a ride is prepared, and each part answers one
 * question: where (the world, then the route, down the left), then along the foot of the page
 * whether the rider is ready (the devices), alone or with others (the room), and the way in.
 * The keyboard starts on whichever of those is the next thing to do.
 */
export function HomeScreen({
  link,
  worlds,
  world,
  onChooseWorld,
  routes,
  routeId,
  onChooseRoute,
  profile,
  onRide,
  onDevices,
  onProfile,
  onSettings,
  timeOfDay,
  weather,
  room,
  onRoom,
}: HomeScreenProps) {
  const copy = HOME_COPY;
  const list = Array.isArray(routes) ? routes : [];
  const route = list.find((entry) => entry.id === routeId) ?? list[0] ?? null;
  const notBuilt = routes instanceof Error;

  const readiness = deviceReadiness(link.status.value, link.state.value);
  // With the bridge running and nothing to measure power, the devices come first. Riding stays possible.
  const next = readiness.online && !readiness.canRide ? "devices" : "ride";
  const rideButton = useRef<HTMLButtonElement>(null);
  const devicesButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Enter does the next thing to do, unless the rider has taken the keyboard somewhere else.
    const focused = document.activeElement;
    const free = !focused || focused === document.body || focused === rideButton.current || focused === devicesButton.current;
    if (free) (next === "devices" ? devicesButton : rideButton).current?.focus({ preventScroll: true });
  }, [next]);

  return (
    <main class="relative isolate grid min-h-screen grid-rows-[auto_1fr_auto] overflow-hidden text-base text-paper">
      <Backdrop world={world} routes={list} chosen={route?.id ?? null} />

      <header class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-gutter pt-8">
        <Logo size="2.75em" />
        <nav class="flex flex-wrap items-center justify-end gap-x-5" aria-label={copy.nav.label}>
          <Button emphasis="quiet" onClick={onProfile}>
            {profile.name ? copy.nav.profile(profile.name, profile.riderKg) : copy.nav.noProfile}
          </Button>
          <Button emphasis="quiet" onClick={onSettings}>
            {copy.nav.settings}
          </Button>
        </nav>
      </header>

      <section aria-label={copy.where.label} class="grid content-end justify-items-start gap-5 px-gutter pt-6 pb-7">
        <WorldPicker worlds={worlds} world={world} onChoose={onChooseWorld} titled={!route} conditions={describeConditions(new Date(), timeOfDay, weather)} />
        <RouteHero title={route?.name ?? world.name} about={route?.about || BRAND.line} route={route} />
        {route && <RoutePicker routes={list} chosen={route} onChoose={onChooseRoute} />}
        {notBuilt && <Problem instruction={copy.where.notBuilt} />}
      </section>

      <div class="grid items-center gap-x-12 gap-y-5 border-t border-line bg-deep/55 px-gutter py-5 backdrop-blur-xl backdrop-saturate-150 md:grid-cols-2 xl:grid-cols-[auto_auto_1fr]">
        <Devices readiness={readiness} next={next === "devices"} onSetUp={onDevices} buttonRef={devicesButton} />
        <Together room={room} onRoom={onRoom} />
        <Button emphasis={next === "ride" ? "main" : "plain"} size="large" disabled={notBuilt} onClick={onRide} buttonRef={rideButton} class="md:col-span-2 xl:col-span-1 xl:justify-self-end">
          {copy.start}
        </Button>
      </div>
    </main>
  );
}
