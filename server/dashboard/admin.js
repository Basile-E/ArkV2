"use strict";
const $ = id => document.getElementById(id);
let token = "", catalog = [], timer, busy = false;
const labels = { available: "Disponible", onDemand: "À préparer", missing: "Absent", queued: "En attente", preparing: "Préparation", ready: "Prêt", failed: "Échec", cancelled: "Annulé", sending: "Envoi au client", sent: "Envoyé", interrupted: "Envoi interrompu" };
function size(bytes) { if (bytes == null) return "—"; if (bytes < 1024) return bytes + " o"; const i = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024))); return (bytes / 1024 ** i).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " " + ["o","Kio","Mio","Gio","Tio"][i]; }
async function request(path, method = "GET") {
  const response = await fetch(path, { method, headers: { Authorization: "Bearer " + token }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Erreur serveur");
  return result;
}
function cell(row, value) { const td = row.insertCell(); if (value instanceof Node) td.append(value); else td.textContent = value; return td; }
function badge(state) { const node = document.createElement("span"); node.className = "status " + state; node.textContent = labels[state] || state; return node; }
function empty(body, count, value) { const row = body.insertRow(), td = cell(row, value); td.colSpan = count; }
function renderGames() {
  const body = $("games"); body.replaceChildren();
  const search = $("filter").value.trim().toLocaleLowerCase();
  const visible = catalog.filter(g => (g.title + " " + g.fileName).toLocaleLowerCase().includes(search));
  for (const game of visible) {
    const row = body.insertRow(), first = cell(row, game.title), small = document.createElement("small");
    small.textContent = game.fileName; first.append(small);
    cell(row, size(game.bytes)); cell(row, game.steamAppId || "—"); cell(row, badge(game.state));
  }
  if (!visible.length) empty(body, 4, "Aucun jeu dans le catalogue.");
}
function renderJobs(jobs) {
  const body = $("jobs"); body.replaceChildren();
  for (const job of jobs) {
    const row = body.insertRow(); cell(row, job.title); cell(row, job.username); cell(row, badge(job.transferState || job.state));
    const progress = cell(row, job.total ? size(job.transferState ? job.transferredBytes : job.bytes) + " / " + size(job.total) : "—");
    if (job.error) { const small = document.createElement("small"); small.textContent = job.error; progress.append(small); }
    const action = cell(row, "");
    if (["queued","preparing"].includes(job.state)) {
      const button = document.createElement("button"); button.className = "secondary"; button.textContent = "Annuler";
      button.addEventListener("click", async () => { button.disabled = true; try { await request("/ark/v1/admin/jobs/" + job.id, "DELETE"); await refresh(); } catch (e) { $("error").textContent = e.message; button.disabled = false; } });
      action.append(button);
    }
  }
  if (!jobs.length) empty(body, 5, "Aucune demande client.");
}
async function refresh() {
  if (!token || busy) return;
  busy = true;
  const currentToken = token;
  try {
    const data = await request("/ark/v1/admin/catalog");
    if (token !== currentToken) return;
    catalog = data.games;
    $("available").textContent = data.games.filter(g => g.state === "available").length;
    $("ondemand").textContent = data.games.filter(g => g.state === "onDemand").length;
    $("active").textContent = data.jobs.filter(j => ["queued","preparing"].includes(j.state) || j.transferState === "sending").length;
    renderGames(); renderJobs(data.jobs); $("error").textContent = ""; $("connection").textContent = "Connecté";
    $("login").hidden = true; $("dashboard").hidden = false; $("token").value = "";
  } catch (e) {
    if (token !== currentToken) return;
    if ($("dashboard").hidden) { $("login-error").textContent = e.message; token = ""; }
    else { $("error").textContent = e.message; $("connection").textContent = "Connexion interrompue"; }
  } finally { busy = false; }
}
$("login-form").addEventListener("submit", async e => { e.preventDefault(); token = $("token").value; $("login-error").textContent = ""; await refresh(); if (token) { clearInterval(timer); timer = setInterval(refresh, 3000); } });
$("logout").addEventListener("click", () => { clearInterval(timer); token = ""; catalog = []; $("games").replaceChildren(); $("jobs").replaceChildren(); $("dashboard").hidden = true; $("login").hidden = false; $("connection").textContent = "Non connecté"; });
$("refresh").addEventListener("click", refresh);
$("filter").addEventListener("input", renderGames);
