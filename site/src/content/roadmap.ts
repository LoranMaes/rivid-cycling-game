// What exists, what comes next, what comes later. No dates: we ship when it's right.

export type Stage = "now" | "next" | "later";

export interface RoadmapItem {
  stage: Stage;
  title: string;
  detail: string;
}

export const roadmapIntro = {
  title: "One island, done properly. Then more.",
  lede: "Early-access riders vote on the order.",
  stages: { now: "Now", next: "Next", later: "Later" } satisfies Record<Stage, string>,
} as const;

export const roadmap: RoadmapItem[] = [
  { stage: "now", title: "Open rides on the island", detail: "The coast loop and the volcano climb." },
  { stage: "now", title: "Light that follows your clock", detail: "Matched to when you ride." },
  { stage: "now", title: "Ride files with a map", detail: "For Strava and Garmin Connect." },
  { stage: "next", title: "Desktop app for macOS and Windows", detail: "One download, trainer included." },
  { stage: "next", title: "Structured workouts", detail: "Built from blocks, resistance set for you." },
  { stage: "next", title: "Garmin workout import", detail: "The sessions you already planned." },
  { stage: "later", title: "Ride together", detail: "Group rides first, races after." },
  { stage: "later", title: "Third-person view", detail: "See your rider on the road." },
  { stage: "later", title: "iPhone, iPad and Android", detail: "The island on the screen on your bars." },
  { stage: "later", title: "Exploring VR", detail: "If it holds up at full effort." },
];
