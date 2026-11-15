// What exists, what comes next, what comes later. No dates: we ship when it's right.

export type Stage = "now" | "next" | "later";

export interface RoadmapItem {
  stage: Stage;
  title: string;
  detail: string;
}

export const roadmapIntro = {
  eyebrow: "Roadmap",
  title: "One island, done properly. Then more.",
  lede: "We start small and build in the open. Early-access riders vote on the order.",
  stages: { now: "Now", next: "Next", later: "Later" } satisfies Record<Stage, string>,
} as const;

export const roadmap: RoadmapItem[] = [
  { stage: "now", title: "Free rides on the island", detail: "The coastal loop and the volcano climb, with a choice at the junction." },
  { stage: "now", title: "Light that follows your clock", detail: "Morning, midday or golden hour, matched to when you ride." },
  { stage: "now", title: "Ride files with a map", detail: ".FIT export for Strava and Garmin Connect, with a picture for your post." },
  { stage: "next", title: "Desktop app for macOS and Windows", detail: "One download, with your trainer connected inside the app." },
  { stage: "next", title: "Structured workouts", detail: "Build sessions from blocks; Rivid sets your trainer's resistance for each one." },
  { stage: "next", title: "Garmin workout import", detail: "Ride the sessions you already planned in Garmin Connect." },
  { stage: "later", title: "Ride together", detail: "Other riders on the road with you: group rides first, races after." },
  { stage: "later", title: "Third-person view", detail: "See your rider on the road, with a camera you choose." },
  { stage: "later", title: "iPhone, iPad and Android", detail: "The same island on the screen you already prop on the handlebars." },
  { stage: "later", title: "Exploring VR", detail: "The island in a headset, if it holds up at full effort." },
];
