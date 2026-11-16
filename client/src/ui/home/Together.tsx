import { useState } from "preact/hooks";
import { generateRoomCode, normaliseRoomCode } from "../../multiplayer/protocol";
import { Button } from "./Button";
import { HOME_COPY } from "./copy";

export interface TogetherProps {
  /** The room to ride in with others, or `null` to ride alone. */
  room: string | null;
  onRoom: (room: string | null) => void;
}

/** Alone or with others: a room is a short code, and whoever has it rides in the same world. */
export function Together({ room, onRoom }: TogetherProps) {
  const copy = HOME_COPY.together;
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState(false);
  const join = (): void => {
    const code = normaliseRoomCode(typed);
    setProblem(code === null);
    if (code) onRoom(code);
  };
  return (
    <section aria-label={copy.label} class="grid justify-items-start gap-1.5">
      {room ? (
        <>
          <p class="text-paper-dim">{copy.inRoom}</p>
          <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
            <b data-testid="room" class="font-wide text-xl font-bold tracking-code">
              {room}
            </b>
            <Button emphasis="quiet" onClick={() => onRoom(null)}>
              {copy.leave}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p class="font-semibold">{copy.alone}</p>
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <input
              type="text"
              class="w-[9.5em] rounded-lg border-[1.5px] border-line bg-deep/50 px-3.5 py-2.5 tracking-code uppercase backdrop-blur-md placeholder:tracking-normal placeholder:text-paper-dim placeholder:normal-case"
              aria-label={copy.code}
              placeholder={copy.code}
              maxLength={14}
              value={typed}
              onInput={(event) => setTyped(event.currentTarget.value)}
              onKeyDown={(event) => event.key === "Enter" && join()}
            />
            <Button onClick={join}>{copy.join}</Button>
            <Button emphasis="quiet" onClick={() => onRoom(generateRoomCode())}>
              {copy.newRoom}
            </Button>
          </div>
          {problem && (
            <p role="alert" class="text-sm text-picon">
              {copy.notACode}
            </p>
          )}
        </>
      )}
    </section>
  );
}
