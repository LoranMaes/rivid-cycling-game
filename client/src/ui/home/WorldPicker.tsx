import type { World, Worlds } from "../../world/worlds";
import { ChoiceRow } from "./ChoiceRow";
import { HOME_COPY } from "./copy";

export interface WorldPickerProps {
  worlds: Worlds;
  world: World;
  onChoose: (id: string) => void;
  /** The page's title is already the world's name, so a lone world need not be named again. */
  titled: boolean;
  /** The light and the weather there now, in a few words. */
  conditions: string;
}

const NAME = "font-wide text-2xl font-bold tracking-tight";
const CHOICE = `${NAME} cursor-pointer rounded-none border-0 border-b-[3px] bg-transparent px-0 pt-0 pb-1 transition-colors duration-150`;

/**
 * Which world to ride in, and a line about it. One world is simply named; several are a row of
 * names to choose from, in the same place and the same type, so the page does not change shape
 * the day a second world arrives.
 */
export function WorldPicker({ worlds, world, onChoose, titled, conditions }: WorldPickerProps) {
  const copy = HOME_COPY.where;
  return (
    <div class="grid justify-items-start gap-2">
      {worlds.length > 1 ? (
        <ChoiceRow
          label={copy.worlds}
          options={worlds}
          chosen={world.id}
          onChoose={onChoose}
          class="flex flex-wrap gap-x-9 gap-y-1"
          optionClass={(_, chosen) => `${CHOICE} ${chosen ? "border-sulphur text-paper" : "border-transparent text-paper-dim hover:text-paper"}`}
        >
          {(option) => option.name}
        </ChoiceRow>
      ) : (
        !titled && (
          <p data-testid="world-name" class={NAME}>
            {world.name}
          </p>
        )
      )}
      <div class="flex max-w-[52em] flex-wrap items-baseline gap-x-8 gap-y-1">
        <p data-testid="world-about" class="text-paper-dim">
          {world.about} {copy.modelledOn(world.modelledOn)}
        </p>
        <p data-testid="island-light" class="inline-flex items-center gap-[0.7em]">
          <span class="animate-breathe size-[0.62em] rounded-full bg-current text-sulphur motion-reduce:animate-none" />
          {copy.light(conditions, world.whereabouts)}
        </p>
      </div>
    </div>
  );
}
