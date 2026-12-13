import { expect, test } from "@playwright/test";
import { expectNoErrors, login, openNavIfCollapsed, trackConsoleErrors } from "./helpers";

test("l'administrateur règle la conservation ; sans fournisseur d'IA, les fonctions IA restent masquées", async ({ page }, info) => {
  const errors = trackConsoleErrors(page);
  await login(page, "admin.demo@example.com");
  await openNavIfCollapsed(page);
  await page.getByRole("link", { name: "Réglages" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Réglages" })).toBeVisible();
  await expect(page.getByText(/Aucun fournisseur d'IA n'est configuré/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Consommation IA" })).toBeVisible();

  const field = page.getByLabel(/^Conservation des signaux/);
  // L'enregistrement n'est joué qu'une fois (desktop) : les deux projets partagent la même base.
  if (info.project.name !== "mobile") {
    const before = await field.inputValue();
    await field.fill("45");
    await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Réglages enregistrés." })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel(/^Conservation des signaux/)).toHaveValue("45");
    await page.getByLabel(/^Conservation des signaux/).fill(before);
    await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Réglages enregistrés." })).toBeVisible();
  }
  await expectNoErrors(errors);
});

test("une question en brouillon est signalée, puis marquée prête par l'enseignant", async ({ page }) => {
  const stem = `Brouillon E2E ${Date.now()} ${Math.random().toString(36).slice(2, 6)} : citez un fleuve.`;
  await login(page, "prof.demo@example.com");
  await page.goto("/teacher/questions");
  await expect(page.getByRole("button", { name: /Générer avec l'IA/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Nouvelle question" }).click();
  await page.getByLabel("Type").selectOption({ label: "Rédaction" });
  await page.getByLabel("Énoncé").fill(stem);
  await page.getByLabel(/^Brouillon : à relire avant usage/).check();
  await page.getByRole("button", { name: "Créer la question" }).click();
  await expect(page.getByText("Question créée.")).toBeVisible();

  await page.getByLabel("Rechercher").fill(stem);
  const row = page.getByRole("listitem").filter({ hasText: stem });
  await expect(row.getByText("Brouillon", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Modifier" }).click();
  await page.getByLabel(/^Brouillon : à relire avant usage/).uncheck();
  await page.getByRole("button", { name: /Enregistrer/ }).click();
  await expect(page.getByText("Question enregistrée.")).toBeVisible();
  await page.getByLabel("Rechercher").fill(stem);
  await expect(page.getByRole("listitem").filter({ hasText: stem })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: stem }).getByText("Brouillon", { exact: true })).toHaveCount(0);
});
