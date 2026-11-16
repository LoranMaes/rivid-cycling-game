import type { RouteSummary } from "../../ride/profile";
import { ChoiceRow } from "./ChoiceRow";
import { HOME_COPY } from "./copy";
import { sharedRangeM, Silhouette } from "./Silhouette";

export interface RoutePickerProps {
  routes: readonly RouteSummary[];
  chosen: RouteSummary;
  onChoose: (id: string) => void;
}

/**
 * The world's routes, each drawn as its height along the way and all to one scale, so the flat
 * one and the mountain are told apart at a glance from the saddle. A world with a single route
 * has nothing to choose: its profile is shown alone.
 */
export function RoutePicker({ routes, chosen, onChoose }: RoutePickerProps) {
  const copy = HOME_COPY.where;
  const rangeM = sharedRangeM(routes);
  if (routes.length < 2) return <Silhouette route={chosen} rangeM={rangeM} lit label={copy.profile} class="h-14 w-full max-w-[38em]" />;
  return (
    <ChoiceRow
      label={copy.routes}
      options={routes}
      chosen={chosen.id}
      onChoose={onChoose}
      class="flex flex-wrap gap-x-9 gap-y-5"
      optionClass="group grid w-[14.5em] max-w-full cursor-pointer justify-items-start gap-0.5 rounded-none border-0 bg-transparent p-0 text-left"
    >
      {(route, isChosen) => (
        <>
          <Silhouette route={route} rangeM={rangeM} lit={isChosen} class="mb-2 h-12 w-full" />
          <b class={`font-wide text-lg font-bold tracking-tight transition-colors duration-150 ${isChosen ? "text-paper" : "text-paper/72 group-hover:text-paper"}`}>{route.name}</b>
          <span class="text-sm text-paper-dim">{copy.routeInShort(route.lengthM, route.climbM, route.closed)}</span>
        </>
      )}
    </ChoiceRow>
  );
}
