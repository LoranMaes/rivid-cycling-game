import type { ComponentChildren } from "preact";

export interface ChoiceRowProps<Option extends { id: string }> {
  /** What is being chosen, for those who cannot see the row. */
  label: string;
  options: readonly Option[];
  chosen: string | null;
  onChoose: (id: string) => void;
  /** Classes for the row itself: how its choices are laid out. */
  class?: string;
  /** Classes for one choice. */
  optionClass?: string | ((option: Option, chosen: boolean) => string);
  /** What a choice shows. */
  children: (option: Option, chosen: boolean) => ComponentChildren;
}

/** How far each key moves the choice; `Home` and `End` go to the ends. */
const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * One choice out of a few, side by side: a group of radio buttons. It is a single stop for the Tab
 * key, and the arrow keys move the choice and the focus together, as they do in a native group,
 * so a rider can work it from a keyboard or a remote without looking for a pointer.
 */
export function ChoiceRow<Option extends { id: string }>({ label, options, chosen, onChoose, class: rowClass, optionClass, children }: ChoiceRowProps<Option>) {
  const chosenIndex = Math.max(options.findIndex((option) => option.id === chosen), 0);
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = STEPS[event.key];
    const index = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : step === undefined ? null : (chosenIndex + step + options.length) % options.length;
    const next = index === null ? undefined : options[index];
    if (!next || index === null) return;
    event.preventDefault();
    onChoose(next.id);
    const buttons = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="radio"]');
    buttons[index]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} class={rowClass} onKeyDown={onKeyDown}>
      {options.map((option, index) => {
        const isChosen = index === chosenIndex;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isChosen}
            tabIndex={isChosen ? 0 : -1}
            class={typeof optionClass === "function" ? optionClass(option, isChosen) : optionClass}
            onClick={() => onChoose(option.id)}
          >
            {children(option, isChosen)}
          </button>
        );
      })}
    </div>
  );
}
