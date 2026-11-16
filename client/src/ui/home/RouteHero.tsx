import type { RouteSummary } from "../../ride/profile";
import { HOME_COPY } from "./copy";

export interface RouteHeroProps {
  /** The page's title: the route's name, or the world's while its routes are not known. */
  title: string;
  about: string;
  route: RouteSummary | null;
}

/** The three numbers a rider wants before setting off. */
function facts(route: RouteSummary): { id: string; value: string; label: string }[] {
  const copy = HOME_COPY.where.facts;
  // A loop ends where it starts, so its average says nothing; its steepest ramp does.
  const grade = route.closed ? { ...copy.steepestGrade, percent: route.maxGradePct } : { ...copy.averageGrade, percent: route.averageGradePct };
  return [
    { id: "length", value: copy.length.value(route.lengthM), label: copy.length.label },
    { id: "climb", value: copy.climb.value(route.climbM), label: copy.climb.label },
    { id: "grade", value: grade.value(grade.percent), label: grade.label },
  ];
}

/** What the rider is about to ride, large enough to read from the saddle: its name, a line, its numbers. */
export function RouteHero({ title, about, route }: RouteHeroProps) {
  return (
    <>
      {/* Remade for each title, so the name settles into place whenever the choice changes. */}
      <h1 key={title} class="font-wide animate-settle text-display font-extrabold tracking-display motion-reduce:animate-none tall:max-w-[7em]">
        {title}
      </h1>
      <p data-testid="route-about" class="max-w-[32em] text-lg text-paper-dim">
        {about}
      </p>
      {route && (
        <ul class="flex list-none flex-wrap gap-x-12 gap-y-2">
          {facts(route).map((fact) => (
            <li key={fact.id} class="grid">
              <b data-testid={`route-${fact.id}`} class="font-wide text-3xl font-bold tabular-nums">
                {fact.value}
              </b>
              <span class="text-sm text-paper-dim">{fact.label}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
