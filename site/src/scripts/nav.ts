// The navigation: firms up once the hero has scrolled away, opens and closes the phone menu, and
// sends "Join early access" straight into the hero's email field.

export function mountNav(): void {
  const nav = document.querySelector<HTMLElement>("[data-site-nav]");
  const hero = document.querySelector<HTMLElement>("[data-hero]");
  if (nav && hero) {
    new IntersectionObserver(([entry]) => nav.toggleAttribute("data-condensed", !entry?.isIntersecting), { rootMargin: "-15% 0% 0% 0%" }).observe(hero);
  }

  const menu = document.querySelector<HTMLDialogElement>("[data-menu]");
  document.querySelector("[data-menu-open]")?.addEventListener("click", () => menu?.showModal());
  document.querySelector("[data-menu-close]")?.addEventListener("click", () => menu?.close());
  menu?.addEventListener("click", (event) => {
    // A click on the backdrop (the dialog itself, outside its content) closes the menu.
    if (event.target === menu) menu.close();
  });
  for (const link of document.querySelectorAll("[data-menu-link]")) link.addEventListener("click", () => menu?.close());

  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-focus-form]")) {
    link.addEventListener("click", () => {
      const input = document.querySelector<HTMLInputElement>("#email-hero");
      // Let the scroll start, then put the cursor in the field without jumping again.
      if (input && !input.disabled) setTimeout(() => input.focus({ preventScroll: true }), 350);
    });
  }
}
