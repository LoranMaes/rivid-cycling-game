// Steepness as a text colour class, shared by the server-rendered ride display and its ticker so
// the number and its colour never disagree.

import { gradeBand, type GradeBand } from "./profile-path";

export const GRADE_TEXT: Record<GradeBand, string> = {
  down: "text-grade-down",
  flat: "text-grade-flat",
  "2": "text-grade-2",
  "4": "text-grade-4",
  "6": "text-grade-6",
  "8": "text-grade-8",
};

export const gradeTextClass = (gradePct: number): string => GRADE_TEXT[gradeBand(gradePct)];
