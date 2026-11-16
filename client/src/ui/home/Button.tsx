import type { ComponentChildren, Ref } from "preact";

/** How loudly a button asks to be pressed. A screen has one `main` at a time: the next thing to do. */
export type Emphasis = "main" | "plain" | "quiet";
/** `large` is the way into a ride; `medium` is everything else. */
export type ButtonSize = "medium" | "large";

export interface ButtonProps {
  emphasis?: Emphasis;
  size?: ButtonSize;
  disabled?: boolean;
  onClick: () => void;
  /** Classes that place the button in its surroundings; its look is the emphasis and the size. */
  class?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  children: ComponentChildren;
}

const SHAPE =
  "inline-flex cursor-pointer items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,text-decoration-color,translate] duration-150 disabled:cursor-default disabled:opacity-45";

const SIZES: Record<ButtonSize, string> = {
  medium: "rounded-lg px-5 py-2.5 text-base font-semibold",
  large: "font-wide rounded-xl px-10 py-4.5 text-xl font-bold tracking-tight",
};

const EMPHASES: Record<Emphasis, string> = {
  main: "border-[1.5px] border-sulphur bg-sulphur text-deep hover:not-disabled:-translate-y-0.5 hover:not-disabled:border-sulphur-lit hover:not-disabled:bg-sulphur-lit",
  plain: "border-[1.5px] border-paper/45 bg-deep/45 text-paper backdrop-blur-md hover:not-disabled:border-paper hover:not-disabled:bg-deep/70",
  quiet: "border-[1.5px] border-transparent bg-transparent px-1 text-paper underline decoration-paper-dim underline-offset-[0.32em] hover:not-disabled:decoration-sulphur",
};

/** The start screen's button. What it says is its children; how much it matters is its emphasis. */
export function Button({ emphasis = "plain", size = "medium", disabled = false, onClick, class: placement = "", buttonRef, children }: ButtonProps) {
  return (
    <button
      type="button"
      ref={buttonRef}
      data-emphasis={emphasis}
      class={`${SHAPE} ${SIZES[size]} ${EMPHASES[emphasis]} ${placement}`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
