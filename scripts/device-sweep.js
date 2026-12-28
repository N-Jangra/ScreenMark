#!/usr/bin/env node
"use strict";
// Opens routes in the installed app over Chrome DevTools (adb forward) and reports JS errors, new in-app log errors and error text on
// the page. Usage: node scripts/device-sweep.js [--routes "dashboard,library,settings"] [--wait 4000] [--offline] [--pkg <id>]   (default: every route below)
// Also counts the pictures loaded on each page and fails on a blank tile on screen, or on a saved-data page asking a server for a picture.
// --offline cuts the WebView's network for the run. Only WebView requests are seen: downloads made by native code are not.
// `__FIRST__` stands for the id of the first title in this device's library. Needs an adb device with the app running, and `npm i` (ws).
const { execSync } = require("child_process");
const http = require("http");
const WebSocket = require("ws");
const SAVED_ROUTES = ["series", "movies", "series-favorites", "movie-favorites", "series-watchlist", "movie-watchlist", "statistics", "profile", "achievements", "details?id=__FIRST__"];
const OFFLINE = process.argv.includes("--offline");
const APP = "screenmark";
const DEFAULT_ROUTES = ["series", "movies", "series-favorites", "movie-favorites", "series-watchlist", "movie-watchlist", "discover", "statistics", "help", "add", "profile", "profile-cover", "achievements", "setup", "sync", "settings/appearance", "settings/animations", "settings/tracking", "settings/backups", "settings/metadata", "settings/metadata-sync", "settings/memory", "settings/storage", "settings/info", "settings/device", "settings/device-benchmark", "settings/export", "settings/history", "settings/import", "settings/logcat", "settings/metadata-sources", "settings/nav-icons", "settings/splash-style", "settings/sync", "details?id=__FIRST__"];
const arg = (name, fallback) => { const index = process.argv.indexOf("--" + name); return index > 0 ? process.argv[index + 1] : fallback; };
const requested = arg("routes") ? arg("routes").split(",") : DEFAULT_ROUTES;
const WAIT = Number(arg("wait", 4000));
const PKG = arg("pkg", "com.cuemark.screenmark.test");
const sh = command => execSync(command, { encoding: "utf8" }).trim();
const pid = sh(`adb shell pidof ${PKG}`);
if (!pid) { console.error("App is not running: " + PKG); process.exit(2); }
sh("adb forward --remove-all");
sh(`adb forward tcp:9222 localabstract:webview_devtools_remote_${pid}`);
const connect = () => new Promise(resolve => http.get("http://127.0.0.1:9222/json", response => {
  let body = ""; response.on("data", chunk => body += chunk);
  response.on("end", () => { const page = JSON.parse(body).find(target => target.type === "page"); const ws = new WebSocket(page.webSocketDebuggerUrl); ws.on("open", () => resolve(ws)); });
}));
(async () => {
  const ws = await connect(); let id = 0; const pending = {};
  let remote = [];
  ws.on("message", message => {
    const data = JSON.parse(message);
    if (pending[data.id]) pending[data.id](data);
    // Pictures served by the app itself come from https://localhost.
    if (data.method === "Network.requestWillBeSent" && data.params.type === "Image" && /^https?:\/\/(?!localhost[:\/])/i.test(data.params.request.url)) remote.push(new URL(data.params.request.url).host);
  });
  const send = (method, params = {}) => new Promise(resolve => { const request = ++id; pending[request] = resolve; ws.send(JSON.stringify({ id: request, method, params })); });
  await send("Network.enable");
  const network = offline => send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  if (OFFLINE) await network(true);
  const ev = expression => new Promise(resolve => { const request = ++id; pending[request] = data => resolve(data.result?.result?.value ?? data.result?.exceptionDetails?.text); ws.send(JSON.stringify({ id: request, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); });
  await ev(`(()=>{if(window.__sweep)return;window.__sweep=1;window.__errs=[];const push=(kind,message)=>window.__errs.push(kind+': '+String(message).slice(0,200));addEventListener('error',event=>push('error',event.message+' @'+(event.filename||'').split('/').pop()+':'+event.lineno));addEventListener('unhandledrejection',event=>push('rejection',event.reason?.message||event.reason));const original=console.error;console.error=(...args)=>{push('console.error',args.map(String).join(' '));original.apply(console,args)};})()`);
  const firstId = requested.some(route => route.includes("__FIRST__"))
    ? await ev(`(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('screenmark_library');q.onsuccess=()=>r(q.result)});const rows=await new Promise(r=>{const q=db.transaction('items').objectStore('items').getAll();q.onsuccess=()=>r(q.result)});db.close();return rows[0]?.id||''})()`)
    : "";
  const routes = requested.map(route => route.replace("__FIRST__", firstId));
  const key = `splitapp_${APP}_v1_log`;
  let failed = 0;
  for (const route of routes) {
    remote = [];
    await ev(`window.__errs=[];(location.hash='#${route}','x')`);
    await new Promise(resolve => setTimeout(resolve, WAIT));
    const info = await ev(`(()=>{const text=document.body.innerText||'';const onScreen=[...document.images].filter(image=>{const box=image.getBoundingClientRect();return box.width>8&&box.height>8&&box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth&&image.checkVisibility()});return {len:text.length,imgs:document.images.length,loaded:[...document.images].filter(image=>image.complete&&image.naturalWidth>0).length,blank:onScreen.filter(image=>!image.complete||!image.naturalWidth).map(image=>(image.alt||image.getAttribute('src')||'no source').slice(0,60)),errs:window.__errs.slice(0,4),errText:/something went wrong|not defined|is not a function|TypeError|ReferenceError/i.test(text)}})()`);
    const log = await ev(`(()=>JSON.parse(localStorage.getItem('${key}')||'[]').filter(entry=>Date.now()-new Date(entry.at).getTime()<${WAIT + 3000}&&(entry.level==='error'||entry.level==='warning')).map(entry=>entry.level+': '+String(entry.message).slice(0,140)))()`) || [];
    const pictures = (info.blank || []).slice(0, 4).map(name => "blank picture: " + name);
    if (SAVED_ROUTES.includes(requested[routes.indexOf(route)]) && remote.length) pictures.push(`${remote.length} picture request(s) to ${[...new Set(remote)].slice(0, 3).join(", ")}`);
    const bad = (info.errs?.length || 0) + log.length + (info.errText ? 1 : 0) + pictures.length;
    if (bad) failed++;
    console.log((bad ? "FAIL " : "ok   ") + route.padEnd(34) + " len=" + info.len + " imgs=" + info.loaded + "/" + info.imgs + [...(info.errs || []), ...log, ...pictures].map(line => "\n     " + line).join(""));
  }
  if (OFFLINE) await network(false);
  console.log(failed ? `\n${failed} route(s) failed` : "\nAll routes opened cleanly");
  process.exit(failed ? 1 : 0);
})();
