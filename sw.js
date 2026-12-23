"use strict";
/* Service worker: cache dos arquivos do app para funcionar offline.
   Os dados financeiros ficam no localStorage, nunca aqui. */
const CACHE = "controle-financeiro-v3";
const ARQUIVOS = [
  ".",
  "index.html",
  "app.js",
  "estilo.css",
  "manifest.webmanifest",
  "icone.svg",
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ARQUIVOS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((chaves) => Promise.all(chaves.filter((c) => c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  if (evento.request.method !== "GET") return;
  evento.respondWith(
    caches.match(evento.request, { ignoreSearch: true }).then((emCache) => {
      const rede = fetch(evento.request)
        .then((resposta) => {
          if (resposta.ok && new URL(evento.request.url).origin === self.location.origin) {
            const copia = resposta.clone();
            caches.open(CACHE).then((cache) => cache.put(evento.request, copia));
          }
          return resposta;
        })
        .catch(() => emCache);
      return emCache || rede;
    })
  );
});
