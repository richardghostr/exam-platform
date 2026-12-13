import { expect, test } from "@playwright/test";
import { expectNoErrors, latestMailTo, login, openNavIfCollapsed, trackConsoleErrors } from "./helpers";

test("chaque rôle arrive dans son espace, sans erreur console", async ({ page }) => {
  const cases = [
    { email: "admin.demo@example.com", url: /\/admin$/, heading: "Lycée de démonstration" },
    { email: "prof.demo@example.com", url: /\/teacher$/, heading: "Bonjour Paul" },
    { email: "etudiant.demo@example.com", url: /\/student$/, heading: "Bonjour Emma" },
  ];
  for (const c of cases) {
    const errors = trackConsoleErrors(page);
    await login(page, c.email);
    await expect(page).toHaveURL(c.url);
    await expect(page.getByRole("heading", { level: 1, name: c.heading })).toBeVisible();
    await expectNoErrors(errors);
    await page.context().clearCookies();
  }
});

test("un étudiant qui ouvre /admin est renvoyé vers son espace", async ({ page }) => {
  await login(page, "etudiant.demo@example.com");
  await expect(page).toHaveURL(/\/student$/);
  await page.goto("/admin/members");
  await expect(page).toHaveURL(/\/student$/);
});

test("sans session, un espace protégé redirige vers la connexion puis y revient", async ({ page }) => {
  await page.goto("/admin/members");
  await expect(page).toHaveURL(/\/login\?next=%2Fadmin%2Fmembers/);
  await page.getByLabel("Adresse e-mail").fill("admin.demo@example.com");
  await page.getByLabel("Mot de passe", { exact: true }).fill("Demo-ExamSafe-2026");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/admin\/members$/);
});

test("mauvais mot de passe : message clair, pas de connexion", async ({ page }) => {
  await login(page, "prof.demo@example.com", "mauvais-mot-de-passe", { expectSuccess: false });
  await expect(page.getByRole("alert").filter({ hasText: "Adresse e-mail ou mot de passe incorrect." })).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("déconnexion : la session est révoquée", async ({ page }) => {
  await login(page, "prof.demo@example.com");
  await expect(page).toHaveURL(/\/teacher$/);
  await openNavIfCollapsed(page);
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/teacher");
  await expect(page).toHaveURL(/\/login/);
});

test("invitation : l'admin ajoute un enseignant qui active son compte et se connecte", async ({ page, browser }) => {
  const email = `invite.${Date.now()}@example.com`;
  await login(page, "admin.demo@example.com");
  await page.goto("/admin/members");
  await page.getByRole("button", { name: "Ajouter un membre" }).click();
  const form = page.getByRole("form", { name: "Ajouter un membre" });
  await form.getByLabel("Prénom").fill("Inès");
  await form.getByLabel("Nom", { exact: true }).fill("Invitée");
  await form.getByLabel("Adresse e-mail").fill(email);
  await form.getByLabel("Rôle").selectOption("teacher");
  await form.getByRole("button", { name: "Ajouter et envoyer l'invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation envoyée à ${email}` })).toBeVisible();

  const link = (await latestMailTo(email)).match(/http\S+invitation\?token=\S+/)![0];
  const invited = await browser.newPage();
  await invited.goto(new URL(link).pathname + new URL(link).search);
  await invited.getByLabel("Nouveau mot de passe").fill("Ines-Prof-2026!");
  await invited.getByLabel("Confirmation").fill("Ines-Prof-2026!");
  await invited.getByRole("button", { name: "Activer mon compte" }).click();
  await expect(invited.getByText("Compte activé")).toBeVisible();

  await login(invited, email, "Ines-Prof-2026!");
  await expect(invited).toHaveURL(/\/teacher$/);
  await invited.close();
});
