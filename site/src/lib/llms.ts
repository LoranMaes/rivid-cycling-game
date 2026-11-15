// /llms.txt: a plain-text summary of Rivid for AI answer engines, built from the page's own
// content so it can never disagree with the page.

import { compare } from "../content/compare";
import { faqs } from "../content/faq";
import { plans } from "../content/pricing";
import { roadmap, roadmapIntro } from "../content/roadmap";
import { sections } from "../content/sections";
import { site } from "../content/site";
import { formatEur } from "./format";

export function llmsText(): string {
  const lines = [
    `# ${site.name}`,
    "",
    `> ${site.definition}`,
    "",
    "## Facts",
    ...sections.whatItIs.specs.map((spec) => `- ${spec.label}: ${spec.value}`),
    "",
    "## Pricing (EUR, VAT included)",
    ...plans.map((plan) => `- ${plan.name}: ${formatEur(plan.priceEur)} a ${plan.period}. ${plan.blurb}`),
    `- ${compare.pricesNote} ${compare.prices.map((p) => `${p.name} ${formatEur(p.perMonthEur)}`).join(", ")}.`,
    "",
    "## Roadmap (nothing below 'Now' exists yet)",
    ...(["now", "next", "later"] as const).flatMap((stage) => [
      `### ${roadmapIntro.stages[stage]}`,
      ...roadmap.filter((item) => item.stage === stage).map((item) => `- ${item.title}: ${item.detail}`),
    ]),
    "",
    "## FAQ",
    ...faqs.flatMap((faq) => [`### ${faq.question}`, faq.answer, ""]),
    "## Links",
    `- Website: ${site.url}`,
    `- Early access: ${site.url}#early-access`,
    `- Privacy: ${new URL("privacy", site.url).href}`,
    `- Contact: ${site.contactEmail}`,
    "",
  ];
  return lines.join("\n");
}
