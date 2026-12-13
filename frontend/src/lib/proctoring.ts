"use client";

/**
 * Surveillance pendant l'épreuve, exécutée sur le poste de l'étudiant.
 *
 * Principes (voir docs/08-surveillance.md) :
 * - aucune image, aucun son ne quitte le navigateur : seuls des signaux horodatés (type, début, fin, confiance,
 *   quelques mesures numériques) sont envoyés ;
 * - un signal n'est jamais une preuve : le serveur le regroupe en incident qu'un enseignant examine ;
 * - les signaux sont mis en file (y compris dans le stockage local) et renvoyés après une coupure ;
 *   le serveur les dédoublonne grâce à leur identifiant client.
 */

import { api, ApiError } from "./api";
import type { ProctoringInfo } from "./exams";

export type EventType =
  | "face_absent"
  | "multiple_faces"
  | "looking_away"
  | "speech_detected"
  | "tab_hidden"
  | "window_blur"
  | "fullscreen_exit"
  | "copy"
  | "paste"
  | "connection_lost"
  | "sensor_unavailable";

type ProctoringEvent = {
  client_id: string;
  type: EventType;
  started_at: string;
  ended_at: string;
  confidence: number;
  metrics: Record<string, number | boolean>;
};

export type SensorState = "off" | "starting" | "active" | "denied" | "unavailable";
export type ProctoringStatus = {
  camera: SensorState;
  microphone: SensorState;
  fullscreen: boolean;
  queued: number;
  exits: number | null; // sorties comptées par le serveur, si l'examen fixe une limite
  closed: boolean; // le serveur a remis la copie d'office (limite de sorties dépassée)
};
type EventsAccepted = { accepted: number; exits: number | null; max_exits: number | null; attempt_closed: boolean };
const EXIT_TYPES: EventType[] = ["tab_hidden", "fullscreen_exit"];

const FLUSH_EVERY = 5000;
const FACE_SCORE = 0.75;
const GRACE_MS = 2000; // interruption tolérée dans une condition (détection qui clignote)
const BATCH = 100;

/** Condition qui doit durer un minimum de temps pour devenir un signal (évite les faux positifs d'une image). */
class Span {
  private since: number | null = null;
  private lastTrue = 0;
  private peak = 0;
  private samples = 0;
  private sum = 0;

  constructor(
    private readonly type: EventType,
    private readonly minMs: number,
    private readonly graceMs: number,
    private readonly emit: (type: EventType, start: number, end: number, confidence: number, metrics: Record<string, number>) => void,
  ) {}

  update(active: boolean, at: number, confidence = 1) {
    if (active) {
      if (this.since === null) {
        this.since = at;
        this.peak = this.sum = this.samples = 0;
      }
      this.lastTrue = at;
      this.peak = Math.max(this.peak, confidence);
      this.sum += confidence;
      this.samples += 1;
    } else if (this.since !== null && at - this.lastTrue > this.graceMs) this.close();
  }

  /** Termine la condition en cours : signal émis si elle a duré assez longtemps (fin = dernière observation). */
  close() {
    if (this.since !== null && this.lastTrue - this.since >= this.minMs) {
      const mean = this.samples ? this.sum / this.samples : 1;
      this.emit(this.type, this.since, this.lastTrue, Math.min(1, mean), { samples: this.samples, peak: round(this.peak) });
    }
    this.since = null;
  }
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * À la première analyse, TensorFlow Lite écrit « INFO: Created TensorFlow Lite XNNPACK delegate for CPU. »
 * sur `console.error`. Ce n'est pas une erreur, mais l'outil de développement de Next.js l'affiche comme
 * telle. Le moteur WebAssembly capture `console.error` à son chargement : le filtre est donc posé pendant
 * le chargement (le moteur garde ce filtre) et pendant la première analyse. Seul ce message est écarté.
 */
function filterTFLiteInfo(): () => void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].startsWith("INFO: Created TensorFlow Lite")) return;
    original(...args);
  };
  return () => {
    console.error = original;
  };
}

export class ProctoringSession {
  private queue: ProctoringEvent[] = [];
  private cleanups: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;
  private stopped = false;
  private status: ProctoringStatus = { camera: "off", microphone: "off", fullscreen: false, queued: 0, exits: null, closed: false };
  private readonly storageKey: string;
  readonly video: HTMLVideoElement | null = typeof document !== "undefined" ? document.createElement("video") : null;

  constructor(
    private readonly attemptId: string,
    private readonly policy: ProctoringInfo,
    private readonly onStatus: (s: ProctoringStatus) => void,
  ) {
    this.storageKey = `examsafe.proctoring.${attemptId}`;
    try {
      this.queue = JSON.parse(localStorage.getItem(this.storageKey) ?? "[]");
    } catch {
      this.queue = [];
    }
  }

  start() {
    if (!this.policy.enabled) return;
    if (this.policy.browser) this.watchBrowser();
    if (this.policy.fullscreen_required) this.watchFullscreen();
    this.watchNetwork();
    if (this.policy.microphone) void this.watchMicrophone();
    if (this.policy.camera) void this.watchCamera();
    this.timer = setInterval(() => void this.flush(), FLUSH_EVERY);
    this.publish({});
  }

  /** Arrête les capteurs (caméra et micro éteints) et envoie ce qui reste. */
  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.cleanups.splice(0).forEach((f) => f());
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  getStatus() {
    return this.status;
  }

  /** Affiche à l'étudiant ce que voit la caméra (image miroir, jamais transmise). */
  attachPreview(container: HTMLElement) {
    if (!this.video) return;
    this.video.className = "h-full w-full -scale-x-100 object-cover";
    this.video.setAttribute("aria-hidden", "true");
    container.replaceChildren(this.video);
  }

  private publish(patch: Partial<ProctoringStatus>) {
    this.status = { ...this.status, ...patch, queued: this.queue.length };
    this.onStatus(this.status);
  }

  private record(type: EventType, start: number, end: number, confidence = 1, metrics: Record<string, number | boolean> = {}) {
    this.queue.push({
      client_id: crypto.randomUUID(),
      type,
      started_at: new Date(start).toISOString(),
      ended_at: new Date(Math.max(start, end)).toISOString(),
      confidence: round(Math.max(0, Math.min(1, confidence))),
      metrics,
    });
    this.persist();
    this.publish({});
    // Une sortie est envoyée tout de suite : le serveur la compte et applique la règle de l'examen.
    if (EXIT_TYPES.includes(type)) void this.flush();
  }

  private persist() {
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.queue));
    } catch {
      /* stockage plein ou interdit : la file reste en mémoire */
    }
  }

  async flush() {
    if (this.sending || this.queue.length === 0 || !navigator.onLine) return;
    this.sending = true;
    const batch = this.queue.slice(0, BATCH);
    try {
      const res = await api<EventsAccepted>(`/student/attempts/${this.attemptId}/events`, { method: "POST", body: { events: batch } });
      this.drop(batch);
      if (res.exits !== null) this.publish({ exits: res.exits });
      if (res.attempt_closed) this.publish({ closed: true });
    } catch (e) {
      // Copie remise ou surveillance non applicable : ces signaux ne seront jamais acceptés.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404 || e.status === 422)) this.drop(batch);
    } finally {
      this.sending = false;
      this.publish({});
    }
  }

  private drop(batch: ProctoringEvent[]) {
    const sent = new Set(batch.map((e) => e.client_id));
    this.queue = this.queue.filter((e) => !sent.has(e.client_id));
    if (this.queue.length) this.persist();
    else localStorage.removeItem(this.storageKey);
  }

  private listen<K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void): void;
  private listen<K extends keyof DocumentEventMap>(target: Document, type: K, fn: (e: DocumentEventMap[K]) => void): void;
  private listen(target: Window | Document, type: string, fn: (e: Event) => void) {
    target.addEventListener(type, fn);
    this.cleanups.push(() => target.removeEventListener(type, fn));
  }

  // ------------------------------------------------------------ navigateur

  private watchBrowser() {
    let hiddenAt: number | null = document.hidden ? Date.now() : null;
    let blurAt: number | null = null;
    this.listen(document, "visibilitychange", () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        blurAt = null; // l'onglet masqué couvre déjà la perte de focus
      } else if (hiddenAt !== null) {
        this.record("tab_hidden", hiddenAt, Date.now());
        hiddenAt = null;
      }
    });
    this.listen(window, "blur", () => {
      if (!document.hidden) blurAt = Date.now();
    });
    this.listen(window, "focus", () => {
      // Moins d'une seconde : boîte de dialogue du navigateur, notification… sans intérêt.
      if (blurAt !== null && Date.now() - blurAt >= 1000) this.record("window_blur", blurAt, Date.now(), 0.8);
      blurAt = null;
    });
    this.listen(document, "copy", () => this.record("copy", Date.now(), Date.now()));
    this.listen(document, "paste", (e) => {
      const length = e.clipboardData?.getData("text").length ?? 0;
      this.record("paste", Date.now(), Date.now(), 1, { characters: length });
    });
    this.cleanups.push(() => {
      if (hiddenAt !== null) this.record("tab_hidden", hiddenAt, Date.now());
    });

  }

  private watchFullscreen() {
    {
      // Le plein écran exige un geste de l'étudiant : seule une sortie après une entrée est un signal.
      // Hors plein écran, la page masque les questions (voir la page de passage).
      let exitedAt: number | null = null;
      this.listen(document, "fullscreenchange", () => {
        const full = document.fullscreenElement !== null;
        if (!full) exitedAt = Date.now();
        else if (exitedAt !== null) {
          this.record("fullscreen_exit", exitedAt, Date.now());
          exitedAt = null;
        }
        this.publish({ fullscreen: full });
      });
      this.publish({ fullscreen: document.fullscreenElement !== null });
      this.cleanups.push(() => {
        if (exitedAt !== null) this.record("fullscreen_exit", exitedAt, Date.now());
      });
    }
  }

  private watchNetwork() {
    let offlineAt: number | null = navigator.onLine ? null : Date.now();
    this.listen(window, "offline", () => {
      offlineAt = Date.now();
    });
    this.listen(window, "online", () => {
      if (offlineAt !== null && Date.now() - offlineAt >= 3000) this.record("connection_lost", offlineAt, Date.now());
      offlineAt = null;
      void this.flush();
    });
  }

  // ------------------------------------------------------------ microphone

  private async watchMicrophone() {
    this.publish({ microphone: "starting" });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    } catch (e) {
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      this.publish({ microphone: denied ? "denied" : "unavailable" });
      this.record("sensor_unavailable", Date.now(), Date.now(), 1, { microphone: true, denied });
      return;
    }
    if (this.stopped) return stream.getTracks().forEach((t) => t.stop());
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    // Bande de la voix (≈ 300–3400 Hz) : on ignore les bruits graves (ventilation) et aigus.
    const highpass = Object.assign(ctx.createBiquadFilter(), { type: "highpass" as BiquadFilterType });
    highpass.frequency.value = 300;
    const lowpass = Object.assign(ctx.createBiquadFilter(), { type: "lowpass" as BiquadFilterType });
    lowpass.frequency.value = 3400;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(highpass).connect(lowpass).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    // Le niveau de fond est appris pendant les premières secondes, puis suit lentement la pièce.
    let floor = 0;
    let calibrated = 0;
    const span = new Span("speech_detected", 2000, 1000, (t, s, e, c, m) => this.record(t, s, e, c, m));
    const tick = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      if (calibrated < 15) {
        floor = calibrated ? (floor * calibrated + rms) / (calibrated + 1) : rms;
        calibrated += 1;
        return;
      }
      const threshold = Math.max(floor * 4, 0.01);
      const loud = rms > threshold;
      if (!loud) floor = floor * 0.98 + rms * 0.02;
      span.update(loud, Date.now(), Math.min(1, rms / (threshold * 2)));
    }, 200);
    this.publish({ microphone: "active" });
    this.cleanups.push(() => {
      clearInterval(tick);
      span.close();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      this.publish({ microphone: "off" });
    });
  }

  // ------------------------------------------------------------ caméra

  private async watchCamera() {
    this.publish({ camera: "starting" });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: "user" }, audio: false });
    } catch (e) {
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      this.publish({ camera: denied ? "denied" : "unavailable" });
      this.record("sensor_unavailable", Date.now(), Date.now(), 1, { camera: true, denied });
      return;
    }
    if (this.stopped || !this.video) return stream.getTracks().forEach((t) => t.stop());
    const video = this.video;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play().catch(() => undefined);

    let detector: import("@mediapipe/tasks-vision").FaceDetector;
    const restoreConsole = filterTFLiteInfo();
    try {
      // Chargé à la demande : le moteur (≈ 10 Mo) n'est téléchargé que pour un examen avec caméra.
      const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const fileset = await FilesetResolver.forVisionTasks("/proctoring/wasm");
      detector = await FaceDetector.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: "/proctoring/blaze_face_short_range.tflite" },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.5,
      });
    } catch {
      // Moteur d'analyse impossible à charger (navigateur trop ancien…) : ce n'est pas du fait de l'étudiant.
      stream.getTracks().forEach((t) => t.stop());
      this.publish({ camera: "unavailable" });
      this.record("sensor_unavailable", Date.now(), Date.now(), 0.3, { camera: true, engine: true });
      return;
    } finally {
      restoreConsole();
    }
    if (this.stopped) {
      detector.close();
      return stream.getTracks().forEach((t) => t.stop());
    }

    const emit = (t: EventType, s: number, e: number, c: number, m: Record<string, number>) => this.record(t, s, e, c, m);
    const absent = new Span("face_absent", 5000, GRACE_MS, emit);
    const several = new Span("multiple_faces", 3000, GRACE_MS, emit);
    const away = new Span("looking_away", 5000, GRACE_MS, emit);
    let first = true;
    const tick = setInterval(() => {
      if (video.readyState < 2) return;
      const now = Date.now();
      // Seuil de présence plus strict que celui du détecteur : un vrai visage dépasse en général 0,85,
      // alors que des motifs (affiche, dessin) peuvent atteindre 0,7.
      const restore = first ? filterTFLiteInfo() : () => undefined;
      let result;
      try {
        result = detector.detectForVideo(video, performance.now());
      } finally {
        restore();
        first = false;
      }
      const faces = result.detections.filter((f) => (f.categories[0]?.score ?? 0) >= FACE_SCORE);
      absent.update(faces.length === 0, now);
      several.update(faces.length > 1, now, faces[1]?.categories[0]?.score ?? 0);
      const face = faces[0];
      // Points clés BlazeFace : 0 œil droit, 1 œil gauche, 2 nez. Le nez loin du milieu des yeux = tête tournée.
      const k = face?.keypoints;
      if (faces.length === 1 && k && k.length >= 3) {
        const eyes = Math.abs(k[1].x - k[0].x) || 1e-3;
        const yaw = (k[2].x - (k[0].x + k[1].x) / 2) / eyes;
        away.update(Math.abs(yaw) > 0.55, now, Math.min(1, Math.abs(yaw)));
      } else away.update(false, now);
    }, 1000);
    this.publish({ camera: "active" });
    this.cleanups.push(() => {
      clearInterval(tick);
      absent.close();
      several.close();
      away.close();
      detector.close();
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      this.publish({ camera: "off" });
    });
  }
}

/** Ce que l'étudiant lit avant de consentir : exactement ce qui est observé, rien de plus. */
export function describePolicy(p: ProctoringInfo): string[] {
  const out: string[] = [];
  if (p.browser) out.push("les sorties de l'onglet ou de la fenêtre de l'examen, et les copier-coller");
  if (p.fullscreen_required) out.push("les sorties du plein écran (l'examen se passe en plein écran)");
  if (p.camera) out.push("la caméra : présence d'un seul visage face à l'écran, analysée sur votre appareil");
  if (p.microphone) out.push("le micro : présence de parole prolongée, analysée sur votre appareil");
  out.push("les coupures de connexion");
  return out;
}
