import type { ComponentChildren } from "preact";
import { Logo } from "../brand/Logo";

export type SettingsTab = "devices" | "profile" | "display";

const TABS: { tab: SettingsTab; label: string }[] = [
  { tab: "devices", label: "Devices" },
  { tab: "profile", label: "Rider" },
  { tab: "display", label: "Display" },
];

export interface SettingsShellProps {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  onBack: () => void;
  /** Devices need the bridge; without it that tab cannot be opened. */
  devicesAvailable: boolean;
  children: ComponentChildren;
}

/** The frame around everything the rider sets up once: devices, their own numbers, the display. */
export function SettingsShell({ tab, onTab, onBack, devicesAvailable, children }: SettingsShellProps) {
  return (
    <main class="settings">
      <aside class="settings-rail">
        <Logo size={30} />
        <nav class="settings-tabs" aria-label="Settings">
          {TABS.map((entry) => (
            <button
              key={entry.tab}
              type="button"
              class="settings-tab"
              aria-current={entry.tab === tab ? "page" : undefined}
              disabled={entry.tab === "devices" && !devicesAvailable}
              title={entry.tab === "devices" && !devicesAvailable ? "The bridge is not running" : undefined}
              onClick={() => onTab(entry.tab)}
            >
              {entry.label}
            </button>
          ))}
        </nav>
        <button type="button" class="quiet settings-back" onClick={onBack}>
          Back
        </button>
      </aside>
      <section class="settings-body" key={tab}>
        {children}
      </section>
    </main>
  );
}
