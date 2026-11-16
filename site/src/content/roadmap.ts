// What exists, what comes next, what comes later. No dates: we ship when it's right.

export type Stage = "now" | "next" | "later";

export interface RoadmapItem {
  stage: Stage;
  title: string;
  detail: string;
}

export const roadmapIntro = {
  title: "One world to start. Many more to come.",
  lede: "Early-access riders vote on the order.",
  stages: { now: "Now", next: "Next", later: "Later" } satisfies Record<Stage, string>,
} as const;

export const roadmap: RoadmapItem[] = [
  { stage: "now", title: "The first world", detail: "An island with a coast road and a climb." },
  { stage: "now", title: "Light that changes with your day", detail: "Morning, evening, whenever you ride." },
  { stage: "now", title: "Rides on Strava", detail: "With your map, ready to share." },
  { stage: "next", title: "New worlds", detail: "More places to ride, each with its own roads." },
  { stage: "next", title: "The app for Mac and Windows", detail: "One download and you're riding." },
  { stage: "next", title: "Workouts", detail: "Build a session; your trainer sets the effort." },
  { stage: "next", title: "Your Garmin workouts", detail: "Ride the sessions you already planned." },
  { stage: "later", title: "Ride together", detail: "Group rides first, races after." },
  { stage: "later", title: "See yourself ride", detail: "A camera behind your rider." },
  { stage: "later", title: "iPhone, iPad and Android", detail: "On the screen on your handlebars." },
  { stage: "later", title: "Exploring VR", detail: "If it holds up at full effort." },
];
