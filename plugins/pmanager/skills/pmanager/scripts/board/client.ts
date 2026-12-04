import type { BoardSnapshot } from "../board";

async function start(): Promise<void> {
  const app = document.getElementById("app");
  const snap = (await (await fetch("/snapshot")).json()) as BoardSnapshot;
  if (app) app.textContent = `${snap.epics.length} epics`;
}

void start();
