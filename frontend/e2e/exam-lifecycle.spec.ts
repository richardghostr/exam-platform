import { expect, test } from "@playwright/test";
import { expectNoErrors, localInput, login, session, openPreparation, submitCopy } from "./helpers";

/**
 * Parcours métier complet dans le navigateur, avec les trois rôles :
 * l'administration crée une classe → l'enseignant rédige, compose et publie → l'étudiant compose et remet →
 * l'enseignant corrige, ferme et publie → l'étudiant consulte sa note.
 */

test("de la création de la classe à la consultation de la note", async ({ browser }) => {
  test.setTimeout(120_000);
  const tag = Date.now().toString(36);
  const className = `Classe ${tag}`;
  const examTitle = `Examen ${tag}`;
  const qcm = `Capitale du Cameroun ${tag} ?`;
  const essay = `Expliquez la photosynthèse ${tag}.`;

  // ---- administration : classe avec l'étudiant et l'enseignant de démonstration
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
  await expectNoErrors(admin.errors);

  // ---- enseignant : deux questions, un examen, attribution, publication
  const prof = await session(browser, "prof.demo@example.com");
  await prof.page.goto("/teacher/questions");
  await prof.page.getByRole("button", { name: "Nouvelle question" }).click();
  await prof.page.getByLabel("Énoncé").fill(qcm);
  await prof.page.getByLabel("Proposition 1", { exact: true }).fill("Yaoundé");
  await prof.page.getByLabel("Proposition 2", { exact: true }).fill("Douala");
  await prof.page.getByRole("button", { name: "Créer la question" }).click();
  await expect(prof.page.getByText("Question créée.")).toBeVisible();

  await prof.page.getByRole("button", { name: "Nouvelle question" }).click();
  await prof.page.getByLabel("Type").selectOption({ label: "Rédaction" });
  await prof.page.getByLabel("Énoncé").fill(essay);
  await prof.page.getByLabel("Points par défaut").fill("2");
  await prof.page.getByRole("button", { name: "Créer la question" }).click();
  await expect(prof.page.getByText("Question créée.")).toBeVisible();

  await prof.page.goto("/teacher/exams/new");
  await prof.page.getByLabel("Titre").fill(examTitle);
  await prof.page.getByLabel("Ouverture").fill(localInput(new Date(Date.now() - 5 * 60_000)));
  await prof.page.getByLabel("Fermeture").fill(localInput(new Date(Date.now() + 2 * 3600_000)));
  await prof.page.getByLabel("Durée (minutes)").fill("30");
  await prof.page.getByRole("button", { name: "Créer l'examen" }).click();
  await expect(prof.page.getByRole("heading", { level: 1, name: examTitle })).toBeVisible();
  const examUrl = prof.page.url().split("?")[0];

  await prof.page.getByLabel("Rechercher une question").fill(tag);
  for (const stem of [qcm, essay]) await prof.page.getByRole("button", { name: new RegExp(stem.replace(/[.?]/g, "\\$&")) }).click();
  await prof.page.getByRole("button", { name: "Enregistrer le contenu" }).click();
  await expect(prof.page.getByText("Total : 3 points, 2 questions.")).toBeVisible();
  await expect(prof.page.getByRole("button", { name: "Enregistrer le contenu" })).toBeDisabled();

  await prof.page.getByRole("tab", { name: "Attribution" }).click();
  await prof.page.getByLabel(new RegExp(`^${className}`)).check();
  await prof.page.getByRole("button", { name: "Enregistrer l'attribution" }).click();
  await expect(prof.page.getByText(/Attribution enregistrée : 1 étudiant/)).toBeVisible();
  await prof.page.getByRole("button", { name: "Publier", exact: true }).click();
  await expect(prof.page.getByText("Examen publié")).toBeVisible();

  // ---- étudiant : compose et remet
  const student = await session(browser, "etudiant.demo@example.com");
  const card = student.page.locator("li", { has: student.page.getByRole("heading", { name: examTitle }) });
  const prep = await openPreparation(student.page, examTitle);
  await expect(prep.getByText("ne s'arrête pas si vous quittez la page", { exact: false })).toBeVisible();
  await prep.getByRole("button", { name: "Commencer l'examen" }).click();
  await expect(student.page).toHaveURL(/\/student\/attempts\//);
  await expect(student.page.getByRole("timer")).toBeVisible();
  const saved = () =>
    student.page.waitForResponse((r) => r.url().includes("/answers/") && r.request().method() === "PUT" && r.status() === 200);
  await Promise.all([saved(), student.page.getByText("Yaoundé").click()]);
  await student.page.getByRole("button", { name: "Suivante" }).click();
  await Promise.all([saved(), student.page.getByLabel("Votre réponse").fill("La plante transforme l'énergie lumineuse en énergie chimique.")]);
  await expect(student.page.getByText("tout est enregistré")).toBeVisible();
  // Reprise : recharger la page ne perd rien.
  await student.page.reload();
  await expect(student.page.getByText("2/2 réponses")).toBeVisible();
  await submitCopy(student.page);
  await expect(student.page.getByText("Votre copie a été remise.")).toBeVisible();

  // ---- enseignant : correction de la rédaction, fermeture, publication
  await prof.page.goto(`${examUrl}?tab=attempts`);
  await expect(prof.page.getByText("À corriger").first()).toBeVisible();
  await prof.page.getByRole("table").getByRole("link").first().click();
  const essayCard = prof.page.getByRole("listitem").filter({ hasText: essay });
  await expect(essayCard.getByText("À corriger")).toBeVisible();
  await essayCard.getByLabel("Note / 2").fill("1,5");
  await essayCard.getByLabel("Commentaire pour l'étudiant").fill("Citez la chlorophylle.");
  await essayCard.getByRole("button", { name: "Valider la note" }).click();
  await expect(essayCard.getByText("Note enregistrée.")).toBeVisible();
  await expect(prof.page.getByText(/2,5\s*\/\s*3/).first()).toBeVisible();

  await prof.page.goto(examUrl);
  await prof.page.getByRole("button", { name: "Fermer l'examen" }).click();
  await prof.page.getByRole("dialog", { name: "Fermer l'examen maintenant ?" }).getByRole("button", { name: "Fermer l'examen" }).click();
  await expect(prof.page.getByText("Examen fermé")).toBeVisible();
  await prof.page.getByRole("button", { name: "Publier les résultats" }).click();
  await expect(prof.page.getByText("Résultats publiés : chaque étudiant a été notifié.")).toBeVisible();

  // ---- enseignant : statistiques et relevé de notes, sur cette unique copie
  await prof.page.getByRole("tab", { name: "Statistiques" }).click();
  const meanRow = prof.page.locator("div", { has: prof.page.getByText("moyenne", { exact: true }) }).last();
  await expect(meanRow).toContainText("2,5");
  await expect(prof.page.getByText(/atteignent le seuil de réussite/)).toBeVisible();
  await expect(prof.page.getByRole("listitem", { name: /80 à 90 % : 1 copie/ })).toBeAttached();
  const [download] = await Promise.all([
    prof.page.waitForEvent("download"),
    prof.page.getByRole("link", { name: "Télécharger (CSV)" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^releve-.*\.csv$/);
  const csv = (await (await download.createReadStream()).toArray()).join("");
  expect(csv).toContain("etudiant.demo@example.com;publiée;1;");
  expect(csv).toContain(";2,5;3;83,3;1;1,5");
  await expectNoErrors(prof.errors);

  // ---- étudiant : consulte sa note et le commentaire
  await student.page.goto("/student");
  await card.getByRole("link", { name: "Voir mon résultat" }).click();
  await expect(student.page.getByRole("heading", { level: 1, name: examTitle })).toBeVisible();
  await expect(student.page.getByText(/2,5\s*\/\s*3/).first()).toBeVisible();
  await expect(student.page.getByText("Citez la chlorophylle.")).toBeVisible();
  await expectNoErrors(student.errors);
});

test("un étudiant ne peut pas ouvrir les pages de correction", async ({ page }) => {
  await login(page, "etudiant.demo@example.com");
  await page.goto("/teacher/questions");
  await expect(page).toHaveURL(/\/student$/);
});
