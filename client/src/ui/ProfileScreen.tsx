import { useState } from "preact/hooks";
import { type Profile, PROFILE_LIMITS, validateProfile } from "../profile/profile";

export interface ProfileScreenProps {
  profile: Profile;
  onSave: (profile: Profile) => void;
  onBack: () => void;
}

/** The rider's own numbers. Weight sets how fast they climb; FTP is for workouts later. */
export function ProfileScreen({ profile, onSave, onBack }: ProfileScreenProps) {
  // Kept as text while typing, so a half-typed number is not corrected under the rider's fingers.
  const [name, setName] = useState(profile.name);
  const [riderKg, setRiderKg] = useState(String(profile.riderKg));
  const [bikeKg, setBikeKg] = useState(String(profile.bikeKg));
  const [ftpW, setFtpW] = useState(String(profile.ftpW));
  const [maxHeartRate, setMaxHeartRate] = useState(profile.maxHeartRateBpm === null ? "" : String(profile.maxHeartRateBpm));

  const number = (text: string): number | null => (text.trim() === "" ? null : Number(text));
  const save = (event: Event): void => {
    event.preventDefault();
    onSave(
      validateProfile({
        name,
        riderKg: number(riderKg) ?? profile.riderKg,
        bikeKg: number(bikeKg) ?? profile.bikeKg,
        ftpW: number(ftpW) ?? profile.ftpW,
        maxHeartRateBpm: number(maxHeartRate),
      }),
    );
  };
  const text = (set: (value: string) => void) => (event: Event) => set((event.currentTarget as HTMLInputElement).value);

  return (
    <main class="sheet">
      <form class="sheet-body" onSubmit={save}>
        <h1>Your profile</h1>
        <p class="sheet-note">
          Your weight and your bike's decide how fast a given power takes you up a climb. They stay on this computer.
        </p>
        <label class="field">
          <span>Name</span>
          <input type="text" aria-label="Name" value={name} maxLength={40} onInput={text(setName)} />
        </label>
        <div class="field-row">
          <label class="field">
            <span>Your weight (kg)</span>
            <input type="number" aria-label="Your weight (kg)" step="0.1" min={PROFILE_LIMITS.riderKg[0]} max={PROFILE_LIMITS.riderKg[1]} value={riderKg} onInput={text(setRiderKg)} />
          </label>
          <label class="field">
            <span>Bike weight (kg)</span>
            <input type="number" aria-label="Bike weight (kg)" step="0.1" min={PROFILE_LIMITS.bikeKg[0]} max={PROFILE_LIMITS.bikeKg[1]} value={bikeKg} onInput={text(setBikeKg)} />
          </label>
        </div>
        <div class="field-row">
          <label class="field">
            <span>FTP (W)</span>
            <input type="number" aria-label="FTP (W)" min={PROFILE_LIMITS.ftpW[0]} max={PROFILE_LIMITS.ftpW[1]} value={ftpW} onInput={text(setFtpW)} />
          </label>
          <label class="field">
            <span>Maximum heart rate (optional)</span>
            <input type="number" aria-label="Maximum heart rate (optional)" min={PROFILE_LIMITS.maxHeartRateBpm[0]} max={PROFILE_LIMITS.maxHeartRateBpm[1]} value={maxHeartRate} onInput={text(setMaxHeartRate)} />
          </label>
        </div>
        <div class="sheet-actions">
          {/* A plain button as well as the form's own submit, so both a click and Enter save. */}
          <button type="button" class="cta small" onClick={save}>
            Save
          </button>
          <button type="button" class="quiet" onClick={onBack}>
            Back
          </button>
        </div>
      </form>
    </main>
  );
}
