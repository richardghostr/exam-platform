import { expect, test, type Browser } from "@playwright/test";
import { expectNoErrors, localInput, login, session, trackConsoleErrors } from "./helpers";

/**
 * Surveillance de bout en bout : l'enseignant active la surveillance → l'étudiant doit consentir avant de
 * commencer → les signaux de l'épreuve deviennent des incidents → l'enseignant les examine et décide.
 */

/** Classe avec l'étudiant et l'enseignant de démonstration, examen d'une question publié avec la surveillance demandée. */
async function supervisedExam(browser: Browser, sensors: string[]) {
  const tag = Date.now().toString(36);
  const className = `Classe surveillée ${tag}`;
  const examTitle = `Examen surveillé ${tag}`;
  const stem = `Combien font 6 × 7 ${tag} ?`;

  const admin = await session(browser, "admin.demo@example.com");
  await admin.page.goto("/admin/classes");
  await admin.page.getByLabel("Nom").fill(className);
  await admin.page.getByRole("button", { name: "Créer la classe" }).click();
  await expect(admin.page.getByRole("heading", { level: 2, name: new RegExp(className) })).toBeVisible();
  for (const [role, email] of [["Étudiants", "etudiant.demo@example.com"], ["Enseignants", "prof.demo@example.com"]]) {
    await admin.page.getByLabel("Rôle").selectOption({ label: role });
    await admin.page.getByLabel("Rechercher un membre").fill(email);
    await admin.page.locator("li", { hasText: email }).getByRole("button", { name: "Ajouter" }).click();
    await expect(admin.page.getByRole("status").filter({ hasText: "ajouté(e) à la classe" })).toBeVisible();
  }

  // ---- enseignant : examen surveillé (navigateur uniquement)
  const prof = await session(browser, "prof.demo@example.com");
  await prof.page.goto("/teacher/questions");
  await prof.page.getByRole("button", { name: "Nouvelle question" }).click();
  await prof.page.getByLabel("Énoncé").fill(stem);
  await prof.page.getByLabel("Proposition 1", { exact: true }).fill("42");
  await prof.page.getByLabel("Proposition 2", { exact: true }).fill("48");
  await prof.page.getByRole("button", { name: "Créer la question" }).click();
  await expect(prof.page.getByText("Question créée.")).toBeVisible();

  await prof.page.goto("/teacher/exams/new");
  await prof.page.getByLabel("Titre").fill(examTitle);
  await prof.page.getByLabel("Ouverture").fill(localInput(new Date(Date.now() - 5 * 60_000)));
  await prof.page.getByLabel("Fermeture").fill(localInput(new Date(Date.now() + 2 * 3600_000)));
  await prof.page.getByLabel("Surveiller cet examen").check();
  await expect(prof.page.getByLabel("Navigateur")).toBeChecked();
  for (const label of sensors) await prof.page.getByLabel(new RegExp(`^${label}`)).check();
  await prof.page.getByRole("button", { name: "Créer l'examen" }).click();
  await expect(prof.page.getByRole("heading", { level: 1, name: examTitle })).toBeVisible();
  const examUrl = prof.page.url().split("?")[0];
  await prof.page.getByLabel("Rechercher une question").fill(tag);
  await prof.page.getByRole("button", { name: new RegExp(`Combien font 6 × 7 ${tag}`) }).click();
  await prof.page.getByRole("button", { name: "Enregistrer le contenu" }).click();
  await expect(prof.page.getByText("Total : 1 point, 1 question.")).toBeVisible();
  await prof.page.getByRole("tab", { name: "Attribution" }).click();
  await prof.page.getByLabel(new RegExp(`^${className}`)).check();
  await prof.page.getByRole("button", { name: "Enregistrer l'attribution" }).click();
  await expect(prof.page.getByText(/Attribution enregistrée : 1 étudiant/)).toBeVisible();
  await prof.page.getByRole("button", { name: "Publier", exact: true }).click();
  await expect(prof.page.getByText("Examen publié")).toBeVisible();

  return { prof, examTitle, examUrl };
}

test("un signal de surveillance est examiné puis écarté par l'enseignant", async ({ browser }) => {
  test.setTimeout(120_000);
  const { prof, examTitle, examUrl } = await supervisedExam(browser, []);

  // ---- étudiant : consentement explicite, puis un copier pendant l'épreuve
  const student = await session(browser, "etudiant.demo@example.com");
  const card = student.page.locator("li", { has: student.page.getByRole("heading", { name: examTitle }) });
  await expect(card.getByText("Cet examen est surveillé.", { exact: false })).toBeVisible();
  const start = card.getByRole("button", { name: "Commencer l'examen" });
  await expect(start).toBeDisabled();
  await card.getByLabel("J'ai lu ces conditions et j'accepte la surveillance de cet examen.").check();
  await start.click();
  await expect(student.page).toHaveURL(/\/student\/attempts\//);
  await expect(student.page.getByRole("region", { name: "Surveillance de l'examen" })).toBeVisible();
  await student.page.getByText("42", { exact: true }).click();
  await student.page.evaluate(() => document.dispatchEvent(new ClipboardEvent("copy", { bubbles: true })));
  const sent = student.page.waitForResponse((r) => r.url().endsWith("/events") && r.request().method() === "POST");
  await student.page.getByRole("button", { name: "Remettre ma copie" }).click();
  expect((await sent).status()).toBe(200);
  await expect(student.page.getByText("Votre copie a été remise.")).toBeVisible();
  await expectNoErrors(student.errors);

  // ---- enseignant : l'incident attend une décision humaine
  await prof.page.goto(`${examUrl}?tab=attempts`);
  await expect(prof.page.getByText("1 signal à vérifier")).toBeVisible();
  await prof.page.getByRole("tab", { name: "Surveillance" }).click();
  await expect(prof.page.getByText("Signal automatique, à vérifier.", { exact: false })).toBeVisible();
  const row = prof.page.getByRole("row").filter({ hasText: "Copie de texte" });
  await expect(row.getByText("À examiner")).toBeVisible();
  await row.getByRole("button").click();
  // Confirmer sans motiver est impossible ; écarter l'est.
  await prof.page.getByLabel("Confirmer (grave)").check();
  await expect(prof.page.getByLabel("Motivation (obligatoire)")).toBeVisible();
  await prof.page.getByLabel("Écarter").check();
  await prof.page.getByLabel("Commentaire (facultatif)").fill("Copie de l'énoncé dans la page, sans conséquence.");
  await prof.page.getByRole("button", { name: "Enregistrer la décision" }).click();
  await expect(prof.page.getByText("Rien à examiner.")).toBeVisible();
  await prof.page.getByLabel("Afficher").selectOption("all");
  await expect(prof.page.getByRole("row").filter({ hasText: "Copie de texte" }).getByText("Écarté")).toBeVisible();
  await expectNoErrors(prof.errors);
});

test.describe("caméra", () => {
  // Fausse caméra de Chromium (mire animée, sans visage, voir playwright.config.ts) : MediaPipe doit tourner
  // dans la page et signaler l'absence de visage.
  test("caméra et micro démarrent ; sans visage, un signal « Visage absent » est remonté", async ({ browser, browserName }) => {
    test.skip(browserName !== "chromium", "caméra simulée propre à Chromium");
    test.setTimeout(120_000);
    const { prof, examTitle, examUrl } = await supervisedExam(browser, ["Caméra", "Micro"]);

    const context = await browser.newContext({ permissions: ["camera", "microphone"] });
    const page = await context.newPage();
    page.on("dialog", (d) => d.accept());
    const errors = trackConsoleErrors(page);
    await login(page, "etudiant.demo@example.com");
    const card = page.locator("li", { has: page.getByRole("heading", { name: examTitle }) });
    await expect(card.getByText("la caméra : présence d'un seul visage", { exact: false })).toBeVisible();
    await card.getByLabel("J'ai lu ces conditions et j'accepte la surveillance de cet examen.").check();
    await card.getByRole("button", { name: "Commencer l'examen" }).click();
    const panel = page.getByRole("region", { name: "Surveillance de l'examen" });
    await expect(panel.getByText("Caméra : actif")).toBeVisible({ timeout: 30_000 });
    await expect(panel.getByText("Micro : actif")).toBeVisible();
    // Au moins 5 s sans visage avant que le signal ne soit émis ; il part à la remise.
    await page.waitForTimeout(7_000);
    await page.getByRole("button", { name: "Remettre ma copie" }).click();
    await expect(page.getByText("Votre copie a été remise.")).toBeVisible();
    // MediaPipe tente d'envoyer des statistiques d'usage à Google : la CSP (connect-src 'self') doit l'empêcher.
    const telemetry = errors.filter((e) => e.includes("odml.pa.googleapis.com"));
    expect(telemetry.every((e) => /violates|Refused/.test(e))).toBe(true);
    await expectNoErrors(errors.filter((e) => !telemetry.includes(e) && !e.includes("TensorFlow Lite XNNPACK")));

    await prof.page.goto(`${examUrl}?tab=incidents`);
    await expect(prof.page.getByRole("row").filter({ hasText: "Visage absent" })).toBeVisible();
    await context.close();
  });
});
