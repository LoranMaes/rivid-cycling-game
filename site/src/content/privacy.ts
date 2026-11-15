import { site } from "./site";

export const privacy = {
  title: "Privacy",
  metaTitle: `Privacy · ${site.name}`,
  description: "How Rivid handles the email address you give us for early access.",
  updated: "15 November 2026",
  back: "Back to Rivid",
  sections: [
    {
      heading: "Who we are",
      body: [
        `${site.name} is made by ${site.legal.owner}. Enterprise number ${site.legal.kbo}. Address: ${site.legal.address}.`,
        `Questions about your data go to ${site.contactEmail}.`,
      ],
    },
    {
      heading: "What we collect",
      body: [
        "Your email address, and which sign-up form you used on this page (the top of the page, pricing, or the end of the page). Nothing else: this site sets no cookies and runs no analytics.",
      ],
    },
    {
      heading: "Why we use it",
      body: [
        "To invite you to early test builds, to tell you when Rivid launches, and to give you the founding-rider price. We use your consent as the legal basis, which you give by confirming your address.",
        "We send no advertising for anything else and never sell or share your address.",
      ],
    },
    {
      heading: "Where it is kept",
      body: [
        "Buttondown, our newsletter service, stores the list and sends the emails for us as our processor. Buttondown is based in the United States, so your address is kept outside the EU; Buttondown's privacy policy describes the safeguards it uses for that transfer.",
      ],
    },
    {
      heading: "How long we keep it",
      body: ["Until you unsubscribe, which every email lets you do in one click, or until you ask us to delete it."],
    },
    {
      heading: "Your rights",
      body: [
        `You can ask to see, correct or delete your data, or object to its use, by writing to ${site.contactEmail}. You can also complain to the Belgian Data Protection Authority (gegevensbeschermingsautoriteit.be).`,
      ],
    },
  ],
} as const;
