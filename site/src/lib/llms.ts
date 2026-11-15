// /llms.txt: a plain-text summary of Rivid for AI answer engines, built from the page's own content.

import { site } from "../content/site";

export function llmsText(): string {
  return [`# ${site.name}`, "", `> ${site.definition}`, "", `- Website: ${site.url}`, `- Contact: ${site.contactEmail}`, ""].join("\n");
}
