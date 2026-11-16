import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { createRef } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./Button";

afterEach(cleanup);

describe("the start screen's button", () => {
  it("does what it is for when pressed", () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Join</Button>);
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("says how loudly it asks, so there can be one main action on a screen", () => {
    render(
      <>
        <Button emphasis="main" onClick={() => {}}>Start riding</Button>
        <Button emphasis="quiet" onClick={() => {}}>Settings</Button>
        <Button onClick={() => {}}>Join</Button>
      </>,
    );
    expect(screen.getAllByRole("button").map((button) => button.dataset.emphasis)).toEqual(["main", "quiet", "plain"]);
  });

  it("does nothing while disabled", () => {
    const onClick = vi.fn();
    render(<Button disabled onClick={onClick}>Start riding</Button>);
    const button = screen.getByRole("button", { name: "Start riding" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    button.click();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("hands out its element, so a screen can put the keyboard on it", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<Button buttonRef={ref} onClick={() => {}}>Start riding</Button>);
    ref.current?.focus();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Start riding" }));
  });

  it("never submits a form it happens to sit in", () => {
    render(<Button onClick={() => {}}>Join</Button>);
    expect(screen.getByRole("button", { name: "Join" }).getAttribute("type")).toBe("button");
  });
});
