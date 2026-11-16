import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChoiceRow } from "./ChoiceRow";

afterEach(cleanup);

const OPTIONS = [
  { id: "a", name: "Alder" },
  { id: "b", name: "Birch" },
  { id: "c", name: "Cedar" },
];

function Trees({ onChange = () => {} }: { onChange?: (id: string) => void }) {
  const [chosen, setChosen] = useState("a");
  return (
    <ChoiceRow
      label="Tree"
      options={OPTIONS}
      chosen={chosen}
      onChoose={(id) => {
        setChosen(id);
        onChange(id);
      }}
    >
      {(option) => option.name}
    </ChoiceRow>
  );
}
const radios = (): HTMLElement[] => screen.getAllByRole("radio");
const checked = (): string[] => radios().filter((radio) => radio.getAttribute("aria-checked") === "true").map((radio) => radio.textContent ?? "");
const press = (key: string): boolean => fireEvent.keyDown(document.activeElement ?? document.body, { key });

describe("a row of choices", () => {
  it("is a group of radio buttons with a name, one of them chosen", () => {
    render(<Trees />);
    expect(screen.getByRole("radiogroup", { name: "Tree" })).toBeTruthy();
    expect(radios().map((radio) => radio.textContent)).toEqual(["Alder", "Birch", "Cedar"]);
    expect(checked()).toEqual(["Alder"]);
  });

  it("chooses what is clicked", () => {
    const onChange = vi.fn();
    render(<Trees onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Cedar" }));
    expect(checked()).toEqual(["Cedar"]);
    expect(onChange).toHaveBeenCalledWith("c");
  });

  it("is one stop for the Tab key: only the chosen one can be tabbed to", () => {
    render(<Trees />);
    expect(radios().map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
    fireEvent.click(screen.getByRole("radio", { name: "Birch" }));
    expect(radios().map((radio) => radio.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("moves the choice, and the focus with it, on the arrow keys, round the ends", () => {
    render(<Trees />);
    screen.getByRole("radio", { name: "Alder" }).focus();
    press("ArrowRight");
    expect(checked()).toEqual(["Birch"]);
    expect(document.activeElement?.textContent).toBe("Birch");
    press("ArrowDown");
    expect(checked()).toEqual(["Cedar"]);
    press("ArrowRight");
    expect(checked()).toEqual(["Alder"]);
    press("ArrowLeft");
    expect(checked()).toEqual(["Cedar"]);
    press("ArrowUp");
    expect(checked()).toEqual(["Birch"]);
    expect(document.activeElement?.textContent).toBe("Birch");
  });

  it("jumps to the first and the last on Home and End", () => {
    render(<Trees />);
    screen.getByRole("radio", { name: "Alder" }).focus();
    press("End");
    expect(checked()).toEqual(["Cedar"]);
    press("Home");
    expect(checked()).toEqual(["Alder"]);
  });

  it("leaves other keys alone", () => {
    const onChange = vi.fn();
    render(<Trees onChange={onChange} />);
    screen.getByRole("radio", { name: "Alder" }).focus();
    expect(press("Tab")).toBe(true);
    expect(press("a")).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});
