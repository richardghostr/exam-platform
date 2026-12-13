import { expect, type Browser, type Page } from "@playwright/test";

export const DEMO_PASSWORD = "Demo-ExamSafe-2026";
export const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:8025";

export async function login(page: Page, email: string, password = DEMO_PASSWORD, { expectSuccess = true } = {}) {
  await page.goto("/login");
  await page.getByLabel("Adresse e-mail").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  // Attendre la fin de la connexion (cookie posé) avant toute autre navigation.
  if (expectSuccess) await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

/** Sur petit écran, la navigation est repliée derrière le bouton de menu. */
export async function openNavIfCollapsed(page: Page) {
  const menu = page.getByRole("button", { name: "Ouvrir le menu" });
  if (await menu.isVisible()) await menu.click();
}

/** Collecte les erreurs console (hors bruit réseau attendu, ex. 401 avant connexion). */
export function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Failed to load resource")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function latestMailTo(address: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
    const data = (await res.json()) as { messages: { ID: string }[] };
    if (data.messages.length) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${data.messages[0].ID}`)).json();
      return msg.Text as string;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Aucun e-mail reçu pour ${address}`);
}

export async function expectNoErrors(errors: string[]) {
  expect(errors, errors.join("\n---\n")).toEqual([]);
}

/** Contexte de navigateur isolé pour un rôle, confirmations acceptées, erreurs console suivies. */
export async function session(browser: Browser, email: string): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on("dialog", (d) => d.accept()); // confirmations (commencer, remettre, fermer)
  const errors = trackConsoleErrors(page);
  await login(page, email);
  return { page, errors };
}

/** Ouvre la préparation d'un examen depuis sa carte (espace étudiant) et renvoie la fenêtre. */
export async function openPreparation(page: Page, examTitle: string) {
  const card = page.locator("li", { has: page.getByRole("heading", { name: examTitle }) });
  await card.getByRole("button", { name: /^(Commencer l'examen|Nouvelle tentative)$/ }).click();
  const dialog = page.getByRole("dialog", { name: examTitle });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Remet la copie en cours : bouton, puis confirmation (récapitulatif des réponses). */
export async function submitCopy(page: Page) {
  await page.getByRole("button", { name: "Remettre ma copie" }).click();
  await page.getByRole("dialog", { name: "Remettre votre copie ?" }).getByRole("button", { name: "Remettre définitivement" }).click();
}

/** Valeur d'un champ datetime-local (heure locale). */
export function localInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
