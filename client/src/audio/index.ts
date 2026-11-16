// The sound of the game. Everything is made by code as it plays: no recordings, no downloads.
//
//   const audio = createRideAudio();
//   button.onclick = () => void audio.start();     // browsers only allow sound after a click or key
//   each frame:      audio.update(rideSoundState, dtS);
//   from settings:   audio.setVolumes({ master, music, effects });
//   leaving:         audio.stop();

export { createRideAudio, DEFAULT_VOLUMES } from "./rideAudio";
export type { AudioEnvironment, RideAudio, RideAudioOptions, RideSoundState, SoundReport, SoundSample, Volumes } from "./types";
