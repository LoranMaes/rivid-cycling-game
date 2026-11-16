import type { Faq } from "./types";

export const faqIntro = {
  title: "Questions riders ask",
} as const;

export const faqs: Faq[] = [
  {
    question: "What is Rivid?",
    answer:
      "Rivid is an indoor cycling game in which you ride photorealistic worlds on your smart trainer, and your trainer feels every climb of the road. The first world is a volcanic island; more are on the way.",
  },
  {
    question: "Is Rivid a video of real roads?",
    answer:
      "No. Rivid is a game world, so you choose where to ride, the light changes with your day and the picture stays smooth at any speed. Video apps play back footage filmed on one road.",
  },
  {
    question: "Which smart trainers work with Rivid?",
    answer:
      "Most smart trainers from the last few years: Rivid connects over Bluetooth using FTMS, the standard they share. Your trainer gets harder on climbs and easier on descents, as far as it can simulate.",
  },
  {
    question: "Do I need a power meter to ride Rivid?",
    answer: "No. Rivid reads power and cadence from your smart trainer. A Bluetooth heart-rate strap is optional and shows on the ride display.",
  },
  {
    question: "Which computers will Rivid run on?",
    answer:
      "Rivid launches as a desktop app for macOS and Windows. We publish the system requirements before launch. Phones and tablets are on the roadmap.",
  },
  {
    question: "When does Rivid launch?",
    answer:
      "We invite early-access riders to test builds in batches before launch. Join the list to hear first. We announce a launch date once the game is ready for it.",
  },
  {
    question: "What does early access cost?",
    answer:
      "Joining the list is free. You leave your email, we invite you to test builds in batches, and you can claim the founding price at launch. We take no payment before launch.",
  },
  {
    question: "What is the founding-rider price?",
    answer:
      "€69 a year, VAT included, for the first 500 people on the early-access list. You keep that price for as long as your subscription stays active. The regular price is €9.99 a month or €89 a year.",
  },
  {
    question: "Can I upload my Rivid rides to Strava?",
    answer:
      "Yes. Save a ride as a .FIT file with your route on the map, then upload it to Strava or Garmin Connect. Rivid also writes a title and a description and makes a picture for your post.",
  },
];
