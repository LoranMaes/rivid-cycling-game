import type { RouteSummary } from "../../ride/profile";
import { routeFootage, type World } from "../../world/worlds";

/** Riders who have asked their system for less motion get the still, not the clip. */
const prefersStillness = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface BackdropProps {
  world: World;
  routes: readonly RouteSummary[];
  /** The route whose footage shows. */
  chosen: string | null;
}

/**
 * Footage of the world's routes, recorded from the game, behind the page. Only the chosen route's
 * plays; the others wait, faded out, so that choosing another is a cross-fade and not a cut. A
 * still stands in until a clip loads. With no routes to show, the brand's own picture is there.
 */
export function Backdrop({ world, routes, chosen }: BackdropProps) {
  return (
    <div data-testid="backdrop" aria-hidden="true" class={`absolute inset-0 -z-10 bg-deep ${routes.length === 0 ? "bg-hero bg-cover bg-center" : ""}`}>
      {routes.map((route) => {
        const footage = routeFootage(world, route.id);
        const showing = route.id === chosen;
        return (
          <video
            key={`${world.id}/${route.id}`}
            data-route={route.id}
            data-showing={showing}
            class="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-1200 ease-in-out data-[showing=true]:opacity-100"
            src={footage.video}
            poster={footage.still}
            muted
            loop
            playsInline
            preload={showing ? "auto" : "metadata"}
            ref={(video) => {
              if (!video) return;
              if (showing && !prefersStillness()) void video.play?.()?.catch(() => {});
              else video.pause?.();
            }}
          />
        );
      })}
      <div class="bg-scrim absolute inset-0" />
    </div>
  );
}
