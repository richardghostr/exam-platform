import { expect, test, type Page } from "@playwright/test";
import { expectNoErrors, localInput, session, openPreparation } from "./helpers";

/**
 * Mode examen sécurisé de bout en bout : règlement et plein écran avant de commencer, restrictions
 * ciblées qui laissent la saisie intacte, sortie du plein écran comptée, sortie par code vérifiée par
 * le serveur, clôture définitive, nouvelle tentative accordée par l'enseignant.
 */

/** Envoie un événement annulable à un élément et dit si la page l'a bloqué. */
function blocked(page: Page, selector: string, make: string) {
  return page.evaluate(
    ([sel, kind]) => {
      const target = document.querySelector(sel)!;
      const events: Record<string, () => Event> = {
        contextmenu: () => new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        selectstart: () => new Event("selectstart", { bubbles: true, cancelable: true }),
        copy: () => new ClipboardEvent("copy", { bubbles: true, cancelable: true }),
        dragstart: () => new DragEvent("dragstart", { bubbles: true, cancelable: true }),
        "ctrl+a": () => new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }),
        "ctrl+c": () => new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true, cancelable: true }),
        "ctrl+v": () => new KeyboardEvent("keydown", { key: "v", ctrlKey: true, bubbles: true, cancelable: true }),
        "ctrl+p": () => new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true }),
        "ctrl+s": () => new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }),
        "ctrl+z": () => new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }),
        paste: () => {
          const data = new DataTransfer();
          data.setData("text/plain", "TEXTE COLLÉ");
          return new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
        },
      };
      const ev = events[kind]();
      target.dispatchEvent(ev);
      return ev.defaultPrevented;
    },
    [selector, make] as const,
  );
}

test("mode sécurisé : restrictions, plein écran, sortie par code et clôture définitive", async ({ browser }) => {
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const className = `Classe sécurisée ${tag}`;
  const examTitle = `Examen sécurisé ${tag}`;
  const stem = `Décrivez le cycle de l'eau ${tag}.`;

  // ---- administration : une classe avec l'étudiant et l'enseignant de démonstration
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

  // ---- enseignant : examen en mode sécurisé, sortie par code, trois sorties tolérées
  const prof = await session(browser, "prof.demo@example.com");
  await prof.page.goto("/teacher/questions");
  await prof.page.getByRole("button", { name: "Nouvelle question" }).click();
  await prof.page.getByLabel("Type").selectOption({ label: "Rédaction" });
  await prof.page.getByLabel("Énoncé").fill(stem);
  await prof.page.getByRole("button", { name: "Créer la question" }).click();
  await expect(prof.page.getByText("Question créée.")).toBeVisible();

  await prof.page.goto("/teacher/exams/new");
  await prof.page.getByLabel("Titre").fill(examTitle);
  await prof.page.getByLabel("Ouverture").fill(localInput(new Date(Date.now() - 5 * 60_000)));
  await prof.page.getByLabel("Fermeture").fill(localInput(new Date(Date.now() + 2 * 3600_000)));
  for (const label of ["Plein écran obligatoire", "Interdire le copier-coller", "Interdire le clic droit", "Sortie par code uniquement"]) {
    await prof.page.getByLabel(new RegExp(`^${label}`)).check();
  }
  await prof.page.getByLabel("Surveiller cet examen").check();
  await prof.page.getByLabel(/^Sorties tolérées/).fill("3");
  await prof.page.getByRole("button", { name: "Créer l'examen" }).click();
  await expect(prof.page.getByRole("heading", { level: 1, name: examTitle })).toBeVisible();
  const examUrl = prof.page.url().split("?")[0];
  await prof.page.getByLabel("Rechercher une question").fill(tag);
  await prof.page.getByRole("button", { name: new RegExp(`Décrivez le cycle de l'eau ${tag}`) }).click();
  await prof.page.getByRole("button", { name: "Enregistrer le contenu" }).click();
  await prof.page.getByRole("tab", { name: "Attribution" }).click();
  await prof.page.getByLabel(new RegExp(`^${className}`)).check();
  await prof.page.getByRole("button", { name: "Enregistrer l'attribution" }).click();
  await expect(prof.page.getByText(/Attribution enregistrée : 1 étudiant/)).toBeVisible();
  await prof.page.getByRole("button", { name: "Publier", exact: true }).click();
  await expect(prof.page.getByText("Examen publié")).toBeVisible();

  // ---- étudiant : règlement, puis plein écran confirmé avant que la copie soit créée
  const student = await session(browser, "etudiant.demo@example.com");
  const page = student.page;
  const card = page.locator("li", { has: page.getByRole("heading", { name: examTitle }) });
  const prep = await openPreparation(page, examTitle);
  await expect(prep.getByText("Règlement de l'examen")).toBeVisible();
  await expect(prep.getByText(/Copier, couper, coller, imprimer/)).toBeVisible();
  await expect(prep.getByRole("button", { name: "Commencer l'examen" })).toBeDisabled();
  await prep.getByLabel(/J'ai lu ces conditions/).check();
  await prep.getByRole("button", { name: "Commencer l'examen" }).click();
  await expect(page).toHaveURL(/\/student\/attempts\//);
  const attemptUrl = page.url();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  // Mode concentration : aucun lien de navigation pour sortir de l'épreuve.
  await expect(page.getByRole("navigation", { name: "Navigation principale" })).toBeHidden();

  // Restrictions ciblées : hors des champs, et pour le presse-papiers partout.
  expect(await blocked(page, "#enonce", "contextmenu")).toBe(true);
  expect(await blocked(page, "#enonce", "selectstart")).toBe(true);
  expect(await blocked(page, "#enonce", "copy")).toBe(true);
  expect(await blocked(page, "#enonce", "dragstart")).toBe(true);
  expect(await blocked(page, "#enonce", "ctrl+a")).toBe(true);
  expect(await blocked(page, "#enonce", "ctrl+p")).toBe(true);
  expect(await blocked(page, "#enonce", "ctrl+s")).toBe(true);
  await page.locator("#enonce").click({ button: "right" });
  await expect(page.getByRole("status").filter({ hasText: "Le clic droit est désactivé" })).toBeVisible();

  // La saisie reste normale : lettres, effacement, flèches, Ctrl+A et Ctrl+Z dans le champ.
  const answer = page.getByLabel("Votre réponse");
  await answer.click();
  await page.keyboard.type("L'eau s'evapore");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("re");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(answer).toHaveValue("L'eau s'evaporre");
  expect(await blocked(page, "textarea", "ctrl+a")).toBe(false);
  expect(await blocked(page, "textarea", "ctrl+z")).toBe(false);
  expect(await blocked(page, "textarea", "selectstart")).toBe(false);
  await page.keyboard.press("Control+A");
  await page.keyboard.type("L'eau s'évapore puis se condense.");
  await expect(answer).toHaveValue("L'eau s'évapore puis se condense.");
  // Copier-coller bloqué aussi dans le champ (règlement de l'examen) : rien n'est collé.
  expect(await blocked(page, "textarea", "ctrl+c")).toBe(true);
  expect(await blocked(page, "textarea", "ctrl+v")).toBe(true);
  expect(await blocked(page, "textarea", "paste")).toBe(true);
  await expect(answer).toHaveValue("L'eau s'évapore puis se condense.");
  await expect(page.getByText("tout est enregistré")).toBeVisible();

  // Sortie du plein écran : questions masquées, retour possible, sortie comptée par le serveur.
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.getByRole("button", { name: "Passer en plein écran" })).toBeVisible();
  await page.getByRole("button", { name: "Passer en plein écran" }).click();
  await expect(page.getByRole("button", { name: "Passer en plein écran" })).toBeHidden();
  await expect(page.getByText(/Sortie de l'examen détectée \(1 sur 3 tolérées\)/)).toBeVisible();

  // Changement d'onglet. Chromium sans interface ne masque jamais un onglet passé en arrière-plan : on
  // reproduit donc ce que le navigateur signale réellement (document.hidden + visibilitychange), avec
  // la sortie du plein écran qui l'accompagne.
  await page.waitForTimeout(2500); // deux sorties à moins de 2 s d'intervalle ne comptent qu'une fois
  await page.evaluate(async () => {
    const set = (hidden: boolean) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    await document.exitFullscreen();
    set(true);
    await new Promise((r) => setTimeout(r, 1200));
    set(false);
  });
  await page.getByRole("button", { name: "Passer en plein écran" }).click();
  // Onglet masqué et plein écran quitté au même moment : une seule sortie pour le serveur.
  await expect(page.getByText(/Sortie de l'examen détectée \(2 sur 3 tolérées\)/)).toBeVisible();

  // Rechargement (fermeture accidentelle) : la copie reprend, la réponse est là.
  await page.reload();
  await expect(page.getByLabel("Votre réponse")).toHaveValue("L'eau s'évapore puis se condense.");
  await page.getByRole("button", { name: "Passer en plein écran" }).click();

  // ---- sortie par code : sans code, code faux, puis code donné par l'enseignant
  await page.getByRole("button", { name: "Quitter l'examen" }).click();
  const dialog = page.getByRole("dialog", { name: "Quitter l'examen" });
  await expect(dialog.getByText(/clôt définitivement votre copie/)).toBeVisible();
  await dialog.getByLabel("Code de sortie").fill("AAAA-BBBB");
  await dialog.getByRole("button", { name: "Quitter définitivement" }).click();
  await expect(dialog.getByText("Code incorrect.")).toBeVisible();

  await prof.page.goto(`${examUrl}?tab=attempts`);
  await prof.page.getByRole("button", { name: "Code de sortie" }).click();
  const code = (await prof.page.getByRole("status", { name: "Code de sortie" }).locator(".figure").textContent())!.trim();
  expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/);

  await dialog.getByLabel("Code de sortie").fill("CCCC-DDDD");
  await dialog.getByRole("button", { name: "Quitter définitivement" }).click();
  await expect(dialog.getByText(/Code incorrect\. Il reste 4 essais avec ce code\./)).toBeVisible();
  await dialog.getByLabel("Code de sortie").fill(code.toLowerCase());
  await dialog.getByRole("button", { name: "Quitter définitivement" }).click();
  await expect(page.getByText(/Vous avez quitté l'examen avec l'autorisation de votre enseignant/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);

  // Clôture définitive : rechargement, réutilisation du code, reprise : tout est refusé.
  await page.goto(attemptUrl);
  await expect(page.getByText(/Vous avez quitté l'examen/)).toBeVisible();
  const reuse = await page.evaluate(async ([url, c]) => {
    const csrf = decodeURIComponent(document.cookie.match(/examsafe_csrf=([^;]+)/)![1]);
    const r = await fetch(`/api/v1/student/attempts/${url.split("/").pop()}/exit`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify({ code: c }),
    });
    return r.status;
  }, [attemptUrl, code] as const);
  expect(reuse).toBe(409);
  await page.goto("/student");
  await expect(card.getByRole("button", { name: /Commencer|Nouvelle tentative/ })).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Reprendre l'examen" })).toHaveCount(0);

  // ---- enseignant : motif de remise, code erroné signalé, réponse conservée, nouvelle tentative accordée
  await prof.page.reload();
  const row = prof.page.getByRole("row").filter({ hasText: "sortie autorisée par code" });
  await expect(row).toBeVisible();
  await expect(row.getByText("1 code de sortie erroné")).toBeVisible();
  prof.page.removeAllListeners("dialog"); // la session accepte d'office, sans motif : on répond ici
  prof.page.once("dialog", (d) => d.accept("Malaise pendant l'épreuve"));
  await row.getByRole("button", { name: "Autoriser une nouvelle tentative" }).click();
  await expect(row.getByText("1 tentative supplémentaire accordée")).toBeVisible();
  await row.getByRole("link").first().click();
  await expect(prof.page.getByText("L'eau s'évapore puis se condense.")).toBeVisible();

  await page.reload();
  await expect(card.getByRole("button", { name: "Nouvelle tentative" })).toBeVisible();
  await expectNoErrors(student.errors.filter((e) => !e.includes("422") && !e.includes("409")));
  await expectNoErrors(prof.errors);
});
